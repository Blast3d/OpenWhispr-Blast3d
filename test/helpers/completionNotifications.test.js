const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CompletionNotifications,
  availabilityReply,
  messageParts,
  GREETING,
} = require("../../src/helpers/completionNotifications");

const contact = {
  success: true,
  alias: "self",
  userId: "123456789012345678",
  channelId: "234567890123456789",
  displayName: "Self",
};
function fixture(options = {}) {
  let saved = options.saved || null;
  const calls = [];
  const speech = [];
  const messages = [];
  const state = { away: true, canSpeak: true, identity: contact };
  const service = new CompletionNotifications({
    load: () => saved,
    save: (value) => {
      saved = structuredClone(value);
      options.onSave?.(value);
    },
    resolveContact: () => state.identity,
    context: () => state,
    answerTimeoutMs: options.answerTimeoutMs ?? 1000,
    transport: {
      call: async (...args) => {
        calls.push(args);
        return options.call ? options.call(...args) : { status: "answered" };
      },
      send: async (...args) => {
        messages.push(args);
        return options.send ? options.send(...args) : { success: true };
      },
    },
    speak: async (...args) => {
      speech.push(args[0]);
      return options.speak ? options.speak(...args) : true;
    },
  });
  if (!options.saved) service.configure({ mode: options.mode || "call", contactAlias: "self" });
  return { service, calls, speech, messages, state, saved: () => saved };
}
const event = (id = "result-1", text = "The work is finished.") => ({
  id,
  text,
  project: "Test project",
});
async function until(predicate) {
  const deadline = Date.now() + 1000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Expected phase not reached");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

test("answered call greets first, waits, then reads; never invokes hangup", async () => {
  const f = fixture();
  f.service.submit(event());
  await until(() => f.service.reply);
  assert.deepEqual(f.speech, [GREETING]);
  assert.equal(f.messages.length, 0);
  assert.deepEqual(f.service.acceptTranscript("No, I’m not busy."), {
    consumed: true,
    understood: true,
  });
  await f.service.running;
  assert.deepEqual(f.speech, [GREETING, event().text]);
  assert.equal(f.service.records[0].status, "spoken");
  assert.equal(f.calls.length, 1);
});

for (const answer of ["Yes", "I'm busy", "Message me"]) {
  test(`busy answer ${answer} sends full original text and leaves call alone`, async () => {
    const f = fixture();
    const text = "**Finished**\n\n- Link: https://example.test/result\n```js\nconst n = 1;\n```";
    f.service.submit(event("busy", text));
    await until(() => f.service.reply);
    f.service.acceptTranscript(answer);
    await f.service.running;
    assert.deepEqual(f.speech, [GREETING]);
    assert.equal(f.messages[0][1], "Result - Test project\n" + text);
    assert.equal(f.service.records[0].status, "messaged");
  });
}

test("Busy mode and questions send without a call or speech", async () => {
  const f = fixture({ mode: "message" });
  f.service.submit(event());
  f.service.submit({ ...event("question", "Which branch?"), type: "question" });
  await f.service.running;
  assert.equal(f.calls.length, 0);
  assert.equal(f.speech.length, 0);
  assert.equal(f.messages.length, 2);
  assert.match(f.messages[1][1], /^Question/);
});

for (const status of ["unanswered", "declined", "unavailable"]) {
  test(`${status} call falls back to exactly one message without greeting`, async () => {
    const f = fixture({ call: async () => ({ status }) });
    f.service.submit(event());
    await f.service.running;
    assert.equal(f.calls.length, 1);
    assert.equal(f.speech.length, 0);
    assert.equal(f.messages.length, 1);
  });
}

test("status retains safe call diagnostics independently of message fallback", async () => {
  const f = fixture({
    call: async () => ({ status: "unavailable", reason: "remote_participant_unverified" }),
  });
  f.service.submit(event());
  await f.service.running;
  const delivery = f.service.status().deliveries[0];
  assert.equal(delivery.status, "messaged");
  assert.equal(delivery.callStatus, "unavailable");
  assert.equal(delivery.callReason, "remote_participant_unverified");
  const unsafe = fixture({
    call: async () => ({ status: "unexpected", reason: "private contact text" }),
  });
  unsafe.service.submit(event());
  await unsafe.service.running;
  assert.equal(unsafe.service.status().deliveries[0].callStatus, "unavailable");
  assert.equal(unsafe.service.status().deliveries[0].callReason, undefined);
});

test("call and speech exceptions still use message fallback", async () => {
  for (const option of ["call", "speak"]) {
    const f = fixture({
      [option]: async () => {
        throw new Error("offline");
      },
    });
    f.service.submit(event());
    await f.service.running;
    assert.equal(f.messages.length, 1);
    assert.equal(f.service.records[0].status, "messaged");
  }
});

test("unrecognized availability is consumed and times out to a message", async () => {
  const f = fixture({ answerTimeoutMs: 15 });
  f.service.submit(event());
  await until(() => f.service.reply);
  assert.deepEqual(f.service.acceptTranscript("Edit this dangerous command"), {
    consumed: true,
    understood: false,
  });
  await f.service.running;
  assert.equal(f.messages.length, 1);
  assert.deepEqual(f.speech, [GREETING]);
});

test("speech during greeting cannot reach the target; busy command cancels availability", async () => {
  let finishGreeting;
  const f = fixture({
    speak: () =>
      new Promise((resolve) => {
        finishGreeting = resolve;
      }),
  });
  f.service.submit(event());
  await until(() => finishGreeting);
  assert.equal(f.service.acceptTranscript("yes").consumed, true);
  assert.equal(f.service.acceptTranscript("command busy").understood, true);
  finishGreeting(false);
  await f.service.running;
  assert.equal(f.service.settings.mode, "message");
  assert.equal(f.messages.length, 1);
});

test("duplicate ID is durable and changed content/project is rejected", async () => {
  const f = fixture({ mode: "message" });
  f.service.submit(event());
  await f.service.running;
  assert.equal(f.service.submit(event()).duplicate, true);
  assert.throws(
    () => f.service.submit({ ...event(), project: "Another project" }),
    /different content/
  );
  const second = fixture({ saved: f.saved() });
  assert.equal(second.service.submit(event()).duplicate, true);
  assert.equal(second.messages.length, 0);
});

test("uncertain message is never automatically retried", async () => {
  const f = fixture({ mode: "message", send: async () => ({ success: false, uncertain: true }) });
  f.service.submit(event());
  await f.service.running;
  f.service.submit(event());
  assert.equal(f.service.records[0].status, "uncertain");
  assert.equal(f.messages.length, 1);
  const second = fixture({ saved: f.saved() });
  second.service.submit(event());
  assert.equal(second.messages.length, 0);
});

test("in-flight and pending records recover held with no historical call/send", () => {
  for (const status of [
    "pending",
    "calling",
    "greeting",
    "awaiting_availability",
    "sending",
    "sent_part",
  ]) {
    const f = fixture({
      saved: {
        version: 1,
        settings: { mode: "call", contactAlias: "self" },
        records: [{ ...event(), status, sentParts: 0 }],
      },
    });
    assert.equal(f.service.records[0].status, "held");
    assert.equal(f.service.records[0].reason, "restart_review_required");
    assert.equal(f.calls.length + f.messages.length, 0);
  }
});

test("recovered/helper events and Home/off mode have no external effects", async () => {
  const f = fixture();
  assert.equal(f.service.submit({ ...event(), recovered: true }).accepted, false);
  assert.equal(f.service.submit({ ...event(), speakerRole: "helper" }).accepted, false);
  f.state.away = false;
  assert.equal(f.service.submit(event()).accepted, false);
  f.state.away = true;
  f.service.configure({ mode: "off" });
  assert.equal(f.service.submit(event()).accepted, false);
  assert.equal(f.calls.length + f.messages.length, 0);
});

test("ledger failure prevents every external action", async () => {
  let fail = false;
  const f = fixture({
    mode: "message",
    onSave: () => {
      if (fail) throw new Error("disk full");
    },
  });
  fail = true;
  assert.throws(() => f.service.submit(event()), /disk full/);
  assert.equal(f.calls.length + f.messages.length, 0);
});

test("revoked identity cannot receive a notification", async () => {
  const f = fixture({ mode: "message" });
  f.service.submit(event());
  f.state.identity = { ...contact, channelId: "345678901234567890" };
  await f.service.running;
  assert.equal(f.messages.length, 0);
  assert.equal(f.service.records[0].status, "failed");
});

test("mid-delivery mode-off records partial progress and never sends remaining parts", async () => {
  const f = fixture({
    mode: "message",
    send: async () => {
      f.service.configure({ mode: "off" });
      return { success: true };
    },
  });
  f.service.submit(event("long", "x".repeat(4000)));
  await f.service.running;
  assert.equal(f.messages.length, 1);
  assert.equal(f.service.records[0].status, "partial");
  assert.equal(f.service.records[0].sentParts, 1);
});

test("failed send after first verified part exposes partial result", async () => {
  const f = fixture({ mode: "message", send: async () => ({ success: f.messages.length === 1 }) });
  f.service.submit(event("long", "x".repeat(4000)));
  await f.service.running;
  assert.equal(f.service.records[0].status, "partial");
  assert.equal(f.service.records[0].sentParts, 1);
});

test("submission between drain loop exit and finalizer runs without a third submission", async () => {
  let submitted = false;
  let f;
  f = fixture({
    mode: "message",
    onSave: (value) => {
      if (!submitted && value.records[0]?.status === "messaged") {
        submitted = true;
        // deliver resolves between these jobs, allowing the loop to finish before
        // the second submit, while the public running promise is still present.
        queueMicrotask(() => queueMicrotask(() => f.service.submit(event("second"))));
      }
    },
  });
  f.service.submit(event("first"));
  await until(() => f.service.records[1]?.status === "messaged");
  assert.equal(f.messages.length, 2);
  assert.deepEqual(
    f.service.records.map((record) => record.status),
    ["messaged", "messaged"]
  );
});

test("message chunking preserves full Unicode and rejects non-progressing sizes", () => {
  const e = event("unicode", "😀 end\n".repeat(1000));
  const parts = messageParts(e);
  assert.equal(parts.map((part) => part.slice(part.indexOf("\n") + 1)).join(""), e.text);
  assert.ok(
    parts.every((part, i) => part.startsWith(`Result - Test project (${i + 1}/${parts.length})\n`))
  );
  assert.ok(parts.every((part) => part.length <= 1800 && !/[\uD800-\uDBFF]$/.test(part)));
  assert.throws(() => messageParts(e, 1), /limit/);
  assert.equal(availabilityReply("I’m free."), "read");
  assert.equal(availabilityReply("not sure"), null);
});
