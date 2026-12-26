const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CompletionNotifications,
  availabilityReply,
  messageParts,
  GREETING,
  PROJECT_GREETING,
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
    callPollMs: options.callPollMs ?? 50,
    callCheckTimeoutMs: options.callCheckTimeoutMs ?? 100,
    prepareGreeting: options.prepareGreeting,
    onConversation: options.onConversation,
    checkAudio: options.checkAudio,
    discardGreeting: options.discardGreeting,
    transport: {
      endCall: options.endCall,
      call: async (...args) => {
        calls.push(args);
        return options.call ? options.call(...args) : { status: "answered", token: "connection" };
      },
      verifyCall: async (...args) =>
        options.verifyCall
          ? options.verifyCall(...args)
          : { status: "answered", token: "connection" },
      send: async (...args) => {
        messages.push(args);
        return options.send ? options.send(...args) : { success: true, receiptVerified: true };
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

test("greeting audio is persisted once per greeting and exposed by status", () => {
  const f = fixture();
  const record = { id: "audio-timing", status: "calling" };
  f.service.records.push(record);
  f.service.activeRecord = record;
  f.service.now = () => 12345;

  assert.equal(f.service.noteGreetingAudio(), false);
  f.service.setState(record, "greeting");
  assert.equal(f.service.noteGreetingAudio(), true);
  assert.equal(f.service.noteGreetingAudio(), false);
  assert.deepEqual(record.callTimeline, [
    { at: 12345, phase: "greeting" },
    { at: 12345, phase: "greeting_audio" },
  ]);
  assert.equal(
    f.saved().records[0].callTimeline.filter((entry) => entry.phase === "greeting_audio").length,
    1
  );
  assert.equal(
    f.service.status().deliveries[0].callTimeline.find((entry) => entry.phase === "greeting_audio")
      .at,
    12345
  );

  f.service.setState(record, "awaiting_availability");
  assert.equal(f.service.noteGreetingAudio(), false);
  f.service.setState(record, "calling");
  f.service.setState(record, "greeting");
  assert.equal(f.service.noteGreetingAudio(), true);
  assert.equal(record.callTimeline.filter((entry) => entry.phase === "greeting_audio").length, 2);
  f.service.activeRecord = null;
  assert.equal(f.service.noteGreetingAudio(), false);
});

test("greeting audio remains bounded and persistence failure does not throw", () => {
  let fail = false;
  const f = fixture({
    onSave: () => {
      if (fail) throw new Error("save failed");
    },
  });
  const record = { id: "audio-save", status: "calling" };
  f.service.records.push(record);
  f.service.activeRecord = record;
  f.service.setState(record, "greeting");
  record.callTimeline = Array.from({ length: 32 }, (_, at) => ({
    at,
    phase: "monitor",
  }));
  const previous = record.callTimeline;
  fail = true;
  assert.doesNotThrow(() => assert.equal(f.service.noteGreetingAudio(), false));
  assert.equal(record.callTimeline, previous);

  fail = false;
  assert.equal(f.service.noteGreetingAudio(), true);
  assert.equal(record.callTimeline.length, 32);
  assert.equal(record.callTimeline.at(-1).phase, "greeting_audio");
  assert.equal(f.service.noteGreetingAudio(), false);
});

test("an unowned call greets first, waits, then reads and never invokes hangup", async () => {
  const f = fixture();
  f.service.submit(event());
  await until(() => f.service.reply);
  assert.deepEqual(f.speech, [GREETING]);
  assert.equal(f.messages.length, 0);
  assert.deepEqual(f.service.acceptTranscript("Yes, please."), {
    consumed: true,
    understood: true,
  });
  await f.service.running;
  assert.deepEqual(f.speech, [GREETING, event().text]);
  assert.equal(f.service.records[0].status, "spoken");
  assert.equal(f.calls.length, 1);
});

test("the greeting is prepared before dialing and released after the conversation", async () => {
  const order = [];
  const f = fixture({
    prepareGreeting: (text) => order.push(`prepare:${text}`),
    discardGreeting: () => order.push("discard"),
    endCall: () => order.push("endCall"),
    call: async () => {
      order.push("call");
      return { status: "answered", token: "connection" };
    },
    speak: async (text) => {
      order.push(`speak:${text}`);
      return true;
    },
  });
  f.service.submit(event());
  await until(() => f.service.reply);
  assert.deepEqual(order, [`prepare:${GREETING}`, "call", `speak:${GREETING}`]);
  f.service.acceptTranscript("go ahead");
  await f.service.running;
  assert.deepEqual(order.slice(3), [`speak:${event().text}`, "discard", "endCall"]);
  assert.equal(f.service.records[0].status, "spoken");
});

test("unanswered and failed calls still release the prepared greeting and observer", async () => {
  for (const call of [
    async () => ({ status: "unanswered", attempt: { started: true, ringingObserved: true } }),
    async () => {
      throw new Error("desktop unavailable");
    },
  ]) {
    const released = [];
    const f = fixture({
      call,
      discardGreeting: () => released.push("discard"),
      endCall: () => released.push("endCall"),
    });
    f.service.submit(event());
    await f.service.running;
    assert.deepEqual(released, ["discard", "endCall"]);
    assert.equal(f.speech.length, 0);
    assert.equal(f.messages.length, 1, "the full result is still sent");
  }
});

test("prepare and release failures never change delivery", async () => {
  const fail = () => {
    throw new Error("speech helper unavailable");
  };
  const f = fixture({ prepareGreeting: fail, discardGreeting: fail, endCall: fail });
  f.service.submit(event());
  await until(() => f.service.reply);
  f.service.acceptTranscript("read it");
  await f.service.running;
  assert.equal(f.service.records[0].status, "spoken");
  assert.deepEqual(f.speech, [GREETING, event().text]);
});

test("Busy mode and questions never prepare call speech", async () => {
  const prepared = [];
  const busy = fixture({ mode: "message", prepareGreeting: (text) => prepared.push(text) });
  busy.service.submit(event());
  await busy.service.running;
  const question = fixture({ prepareGreeting: (text) => prepared.push(text) });
  question.service.submit({ ...event("question-1", "Which file?"), type: "question" });
  await question.service.running;
  assert.deepEqual(prepared, []);
});

test("a stale answered snapshot cannot start the greeting", async () => {
  const f = fixture({ verifyCall: async () => ({ status: "idle", reason: "no_local_call" }) });
  f.service.submit(event());
  await f.service.running;
  assert.deepEqual(f.speech, []);
  assert.equal(f.messages.length, 1);
  assert.equal(f.service.records[0].callReason, "no_local_call");
});

test("disconnect during greeting aborts speech and sends full text", async () => {
  let checks = 0;
  let cancelled = false;
  const f = fixture({
    callPollMs: 5,
    verifyCall: async () =>
      ++checks === 1
        ? { status: "answered", token: "connection" }
        : { status: "idle", reason: "no_local_call" },
    speak: (_text, { signal }) =>
      new Promise((resolve) =>
        signal.addEventListener(
          "abort",
          () => {
            cancelled = true;
            resolve(false);
          },
          { once: true }
        )
      ),
  });
  f.service.submit(event());
  await f.service.running;
  assert.equal(cancelled, true);
  assert.deepEqual(f.speech, [GREETING]);
  assert.equal(f.messages[0][1], "Result - Test project\n" + event().text);
});

test("a call replaced after the availability reply cannot receive the result", async () => {
  let token = "connection";
  const f = fixture({ verifyCall: async () => ({ status: "answered", token }) });
  f.service.submit(event());
  await until(() => f.service.reply);
  token = "replacement";
  f.service.acceptTranscript("read it");
  await f.service.running;
  assert.deepEqual(f.speech, [GREETING]);
  assert.equal(f.messages.length, 1);
});

test("disconnect while awaiting availability releases the reply wait without a user answer", async () => {
  let connected = true;
  const f = fixture({
    callPollMs: 5,
    verifyCall: async () =>
      connected
        ? { status: "answered", token: "connection" }
        : { status: "idle", reason: "no_local_call" },
  });
  f.service.submit(event());
  await until(() => f.service.reply);
  connected = false;
  await f.service.running;
  assert.equal(f.service.reply, null);
  assert.deepEqual(f.speech, [GREETING]);
  assert.equal(f.messages.length, 1);
  assert.equal(await f.service.canSpeakInCall(), false);
});

test("disconnect during result speech cannot be recorded as spoken", async () => {
  let connected = true;
  const f = fixture({
    callPollMs: 5,
    verifyCall: async () =>
      connected
        ? { status: "answered", token: "connection" }
        : { status: "idle", reason: "no_local_call" },
    speak: async (_text, { phase, signal }) => {
      if (phase === "greeting") return true;
      connected = false;
      return new Promise((resolve) =>
        signal.addEventListener("abort", () => resolve(true), { once: true })
      );
    },
  });
  f.service.submit(event());
  await until(() => f.service.reply);
  f.service.acceptTranscript("read it");
  await f.service.running;
  assert.equal(f.service.records[0].status, "messaged");
  assert.equal(f.messages.length, 1);
});

test("missing call verification and a hung observation both fail closed", async () => {
  for (const mode of ["missing", "hung"]) {
    const f = fixture({ callCheckTimeoutMs: 15, verifyCall: () => new Promise(() => {}) });
    if (mode === "missing") delete f.service.transport.verifyCall;
    f.service.submit(event(mode));
    await f.service.running;
    assert.deepEqual(f.speech, []);
    assert.equal(f.messages.length, 1);
  }
});

for (const answer of ["No", "I'm busy", "Message me", "Not now", "No, thanks"]) {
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

test("only a project completion announces a finished project, without reading its name", async () => {
  for (const automatic of [false, true]) {
    const prepared = [];
    const f = fixture({ prepareGreeting: (text) => prepared.push(text) });
    f.service.configure({ mode: "call", trigger: "project" });
    f.service.submit(event(), { automatic });
    await until(() => f.service.reply);
    const intro = automatic ? GREETING : PROJECT_GREETING;
    assert.deepEqual(prepared, [intro]);
    assert.deepEqual(f.speech, [intro]);
    assert.equal(/project/i.test(intro), !automatic);
    assert.match(intro, /Should I read (it|the update)\?$/);
    assert.doesNotMatch(intro, /Test project|The work is finished|busy/i);
    f.service.acceptTranscript("no");
    await f.service.running;
    assert.equal(f.messages.length, 1);
    assert.deepEqual(f.speech, [intro]);
  }
});

test("the positive question takes a whole, unambiguous reply", () => {
  const cases = new Map([
    ["read", ["yes", "Yes, please!", "Yep", "sure", "yeah, read it", "Go ahead.", "I’m free",
      "I'm not busy", "I am available", "read it", "Please read the update", "read the result"]],
    ["message", ["no", "No, thank you", "Nope", "not now", "I’m busy", "Yes, I'm busy",
      "Just message me", "text me", "send it", "send me a message", "No, text me instead."]],
    [null, ["hello?", "y.e.s", "no read it", "no go ahead", "yes...no", "yes?", "Yes, but later",
      "yesterday", "Don't read it", "I'm not not busy", "read it later", "he said yes", "not sure",
      "Could you read this?", "yes, delete that", "no I'm not busy", "yes please thanks",
      "Hey Jake, should I read the update?", {}, null, "a".repeat(100000)]],
  ]);
  for (const [expected, inputs] of cases) {
    for (const input of inputs) assert.equal(availabilityReply(input), expected, String(input).slice(0, 64));
  }
});

for (const outcome of ["read", "refuse", "lost", "reject", "abort", "replaced"]) {
  test(`fast answer during the post-greeting check: ${outcome}`, async () => {
    const greeting = Promise.withResolvers();
    const checking = Promise.withResolvers();
    const verification = Promise.withResolvers();
    const connected = { status: "answered", token: "connection" };
    let checks = 0;
    const f = fixture({
      callPollMs: 60000,
      callCheckTimeoutMs: 2000,
      speak: (_text, { phase }) => phase === "greeting" ? greeting.promise : true,
      verifyCall: () => {
        if (++checks !== 2) return connected;
        checking.resolve();
        return verification.promise;
      },
    });
    f.service.submit(event());
    await until(() => f.speech.length);
    assert.deepEqual(f.service.acceptTranscript("yes"), { consumed: true, understood: false });
    greeting.resolve(true);
    await checking.promise;
    const first = f.service.acceptTranscript(outcome === "refuse" ? "message me" : "read it");
    const second = f.service.acceptTranscript(outcome === "refuse" ? "yes" : "no");
    assert.deepEqual(f.speech, [GREETING]);
    assert.equal(checks, 2);
    if (outcome === "abort") f.service.configure({ mode: "message" });
    if (outcome === "reject") verification.reject(new Error("lost"));
    else verification.resolve(outcome === "lost" ? {status: "idle"} :
      outcome === "replaced" ? {...connected, token: "other"} : connected);
    await f.service.running;
    assert.deepEqual(first, { consumed: true, understood: true });
    assert.deepEqual(second, { consumed: true, understood: false });
    assert.equal(f.service.reply, null);
    assert.equal(f.messages.length, outcome === "read" ? 0 : 1);
    assert.deepEqual(f.speech, outcome === "read" ? [GREETING, event().text] : [GREETING]);
    assert.equal(f.calls.length, 1);
    if (outcome === "read") assert.equal(checks, 4, "confirm, availability, result and complete");
  });
}

for (const reason of ["return_off", "input_muted", "return_muted", "mixer_stopped", "voice_missing"]) {
  test(`a confirmed silent route (${reason}) skips dialing and uses one verified message`, async () => {
    const f = fixture({ checkAudio: async () => reason, answerTimeoutMs: 10 });
    f.service.submit(event());
    await f.service.running;
    const record = f.service.status().deliveries[0];
    assert.equal(f.calls.length, 0);
    assert.equal(f.speech.length, 0);
    assert.equal(f.messages.length, 1);
    assert.equal(record.callStatus, "unavailable");
    assert.equal(record.callReason, reason);
    assert.equal(record.receiptVerified, true);
    assert.equal(record.status, "messaged");
    assert.equal(f.service.retryCall({ id: event().id }).accepted, false);
  });
}

test("a settings change during audio inspection cannot start a call or send", async () => {
  const started = Promise.withResolvers();
  const audio = Promise.withResolvers();
  const f = fixture({ checkAudio: () => { started.resolve(); return audio.promise; } });
  f.service.submit(event());
  await started.promise;
  f.service.configure({ mode: "off" });
  audio.resolve("ready");
  await f.service.running;
  assert.equal(f.calls.length, 0);
  assert.equal(f.messages.length, 0);
  assert.equal(f.service.records[0].status, "held");
});

test("a missing optional mixer check cannot falsely diagnose a disabled return", async () => {
  const f = fixture({ checkAudio: async () => "unknown" });
  f.service.submit(event());
  await until(() => f.service.reply);
  f.service.acceptTranscript("read it");
  await f.service.running;
  assert.equal(f.calls.length, 1);
  assert.equal(f.service.records[0].status, "spoken");
});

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

test("a missed project call releases the mic and sends one verified Discord update even on replay", async () => {
  const activity = [];
  const project = event("project:missed:final", "The complete final update.");
  const f = fixture({
    onConversation: (state) => activity.push(state),
    call: async (_contact, { onObservation }) => {
      onObservation({ status: "idle", started: true });
      assert.equal(activity.length, 1);
      onObservation({ status: "ringing" });
      onObservation({ status: "ringing" });
      onObservation({ status: "idle" });
      return { status: "unanswered", attempt: { started: true, ringingObserved: true } };
    },
    send: async (destination, text) => {
      assert.equal(activity.at(-1).active, false);
      assert.equal(destination.channelId, contact.channelId);
      assert.ok(text.endsWith(project.text));
      return { success: true, receiptVerified: true };
    },
  });
  f.service.configure({ mode: "call", trigger: "project", contactAlias: "self" });
  f.service.submit(project);
  await f.service.running;
  assert.deepEqual(activity, [
    { id: project.id, active: true, ringing: true },
    { id: project.id, active: false },
  ]);
  assert.equal(f.service.submit(project).duplicate, true);
  const restored = fixture({ saved: f.saved() });
  assert.equal(restored.service.submit(project).duplicate, true);
  assert.equal(f.calls.length, 1);
  assert.equal(f.messages.length, 1);
  assert.equal(f.speech.length, 0);
  assert.equal(restored.messages.length + restored.calls.length, 0);
  const delivery = restored.service.status().deliveries[0];
  assert.equal(delivery.callStatus, "unanswered");
  assert.equal(delivery.messageStatus, "verified");
  assert.equal(delivery.status, "messaged");
});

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

test("missed call delivers every original part with confirmed receipts", async () => {
  const text = "Full report with links https://example.test/report\n".repeat(100);
  const f = fixture({
    call: async () => ({ status: "unanswered" }),
    send: async () => ({ success: true, receiptVerified: true, messageStage: "verify_receipt" }),
  });
  f.service.submit(event("missed-full", text));
  await f.service.running;
  const delivery = f.service.status().deliveries[0];
  assert.equal(delivery.status, "messaged");
  assert.equal(delivery.receiptVerified, true);
  assert.equal(delivery.messageStatus, "verified");
  assert.equal(delivery.messageStage, "verify_receipt");
  assert.equal(delivery.sentParts, f.messages.length);
  assert.equal(f.messages.map(([, part]) => part.slice(part.indexOf("\n") + 1)).join(""), text);
  assert.equal(f.speech.length, 0);
});

const missedCall = () => ({
  status: "unanswered",
  attempt: {
    started: true,
    ringingObserved: true,
    answeredObserved: false,
    unknownObserved: false,
  },
});

test("explicit same-ID retry consumes one extra call before dialing and preserves confirmed DM", async () => {
  let f;
  f = fixture({
    call: async (_contact, options) => {
      if (f.calls.length === 2) {
        assert.equal(options.requireIdle, true);
        assert.equal(f.saved().records[0].callRetryCount, 1);
      }
      return missedCall();
    },
  });
  f.service.submit(event("retry"));
  await f.service.running;
  assert.equal(f.messages.length, 1);
  assert.equal(f.service.retryCall({ id: "retry" }).accepted, true);
  await f.service.running;
  assert.equal(f.calls.length, 2);
  assert.equal(f.messages.length, 1);
  assert.equal(f.service.status().deliveries[0].callRetryCount, 1);
  assert.equal(f.service.retryCall({ id: "retry" }).accepted, false);
});

test("retry refuses missing proof, prior answer/unknown, unsafe message states and stale records", async () => {
  for (const change of [
    (r) => {
      r.callAttempt = undefined;
    },
    (r) => {
      r.callAttempt.started = false;
    },
    (r) => {
      r.callAttempt.ringingObserved = false;
    },
    (r) => {
      r.callAttempt.answeredObserved = true;
    },
    (r) => {
      r.callAttempt.unknownObserved = true;
    },
    (r) => {
      r.callStatus = "answered";
    },
    (r) => {
      r.status = "uncertain";
    },
    (r) => {
      r.status = "partial";
    },
    (r) => {
      r.receiptVerified = false;
    },
    (r) => {
      r.callCompletedAt = Date.now() - 11 * 60 * 1000;
    },
  ]) {
    const f = fixture({ call: async () => missedCall() });
    f.service.submit(event());
    await f.service.running;
    change(f.service.records[0]);
    assert.equal(f.service.retryCall({ id: event().id }).accepted, false);
    assert.equal(f.calls.length, 1);
  }
});

test("retry refuses Busy, Off, Home, unavailable speech, identity drift and active work", async () => {
  for (const change of [
    (f) => f.service.configure({ mode: "message" }),
    (f) => f.service.configure({ mode: "off" }),
    (f) => {
      f.state.away = false;
    },
    (f) => {
      f.state.canSpeak = false;
    },
    (f) => {
      f.state.identity = { ...contact, channelId: "345678901234567890" };
    },
    (f) => {
      f.service.running = Promise.resolve();
    },
  ]) {
    const f = fixture({ call: async () => missedCall() });
    f.service.submit(event());
    await f.service.running;
    change(f);
    assert.equal(f.service.retryCall({ id: event().id }).accepted, false);
    assert.equal(f.calls.length, 1);
  }
});

test("restart refuses historical retry and holds an admitted interrupted retry", async () => {
  const f = fixture({ call: async () => missedCall() });
  f.service.submit(event());
  await f.service.running;
  const historical = fixture({ saved: f.saved() });
  assert.equal(historical.service.retryCall({ id: event().id }).accepted, false);
  f.service.drain = () => {};
  assert.equal(f.service.retryCall({ id: event().id }).accepted, true);
  const interrupted = fixture({ saved: f.saved() });
  assert.equal(interrupted.service.records[0].status, "held");
  assert.equal(interrupted.service.records[0].callRetryCount, 1);
  assert.equal(interrupted.service.retryCall({ id: event().id }).accepted, false);
  assert.equal(interrupted.calls.length, 0);
});

test("retry admission is durable and a mode change before execution cancels dialing", async () => {
  const f = fixture({ call: async () => missedCall() });
  f.service.submit(event());
  await f.service.running;
  assert.equal(f.service.retryCall({ id: event().id }).accepted, true);
  f.service.configure({ mode: "off" });
  await f.service.running;
  assert.equal(f.calls.length, 1);
  assert.equal(f.messages.length, 1);
  assert.equal(f.service.records[0].callRetryCount, 1);
  assert.equal(f.service.records[0].status, "held");
});

test("retry persistence failure consumes no retry and cannot cause a desktop effect", async () => {
  let fail = false;
  const f = fixture({
    call: async () => missedCall(),
    onSave: (value) => {
      if (fail && value.records[0].callRetryCount) throw new Error("disk full");
    },
  });
  f.service.submit(event());
  await f.service.running;
  fail = true;
  assert.throws(() => f.service.retryCall({ id: event().id }), /disk full/);
  assert.equal(f.service.records[0].callRetryCount, undefined);
  assert.equal(f.service.records[0].status, "messaged");
  assert.equal(f.calls.length, 1);
  assert.equal(f.messages.length, 1);
});

test("success without a verified receipt remains uncertain and never retries", async () => {
  const f = fixture({ mode: "message", send: async () => ({ success: true }) });
  f.service.submit(event());
  await f.service.running;
  assert.equal(f.service.records[0].status, "uncertain");
  assert.equal(f.service.records[0].sentParts, 0);
  f.service.submit(event());
  assert.equal(f.messages.length, 1);
});

test("draft blockage and receipt timeouts surface without leaking desktop content", async () => {
  for (const [result, expected] of [
    [{ success: false, messageStatus: "draft_blocked", messageStage: "check_draft" }, "failed"],
    [
      {
        success: false,
        uncertain: true,
        messageStatus: "receipt_unverified",
        messageStage: "verify_receipt",
      },
      "uncertain",
    ],
    [
      { success: false, messageStatus: "private desktop text", messageStage: "Message @private" },
      "failed",
    ],
  ]) {
    const f = fixture({ mode: "message", send: async () => result });
    f.service.submit(event());
    await f.service.running;
    const delivery = f.service.status().deliveries[0];
    assert.equal(delivery.status, expected);
    assert.equal(delivery.receiptVerified, false);
    assert.equal(
      delivery.messageStatus,
      result.messageStatus.startsWith("private") ? "unavailable" : result.messageStatus
    );
    assert.equal(
      delivery.messageStage,
      result.messageStage.startsWith("Message") ? undefined : result.messageStage
    );
    f.service.submit(event());
    assert.equal(f.messages.length, 1);
  }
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
  assert.equal(f.service.acceptTranscript("Clanker busy").understood, true);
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
      return { success: true, receiptVerified: true };
    },
  });
  f.service.submit(event("long", "x".repeat(4000)));
  await f.service.running;
  assert.equal(f.messages.length, 1);
  assert.equal(f.service.records[0].status, "partial");
  assert.equal(f.service.records[0].sentParts, 1);
});

test("failed send after first verified part exposes partial result", async () => {
  const f = fixture({
    mode: "message",
    send: async () => ({
      success: f.messages.length === 1,
      receiptVerified: f.messages.length === 1,
    }),
  });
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

test("long Discord question lists break between groups and preserve every option", () => {
  const items = ["First", "Second", "Third"].map((s) =>
    s + " prompt?\nChoice 1. Red\nChoice 2. Green\nChoice 3. Blue"
  );
  const text = items.join("\n\n");
  const parts = messageParts({ type: "question", text }, 114);
  assert.equal(parts.length, 3);
  const bodies = parts.map((part) => part.slice(part.indexOf("\n") + 1));
  assert.deepEqual(bodies.map((part) => part.trim()), items);
  assert.equal(bodies.join(""), text);
  const long = "Question 1 of 1. Where?\nChoice 1. " + "🧭".repeat(2200) + "\nChoice 2. Home";
  const split = messageParts({ type: "question", text: long });
  assert.ok(split.every((part) => part.length <= 1800 && !/[\uD800-\uDBFF]$/.test(part)));
  assert.equal(split.map((part) => part.slice(part.indexOf("\n") + 1)).join(""), long);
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
