const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const {
  CompletionNotifications,
  pickupHello,
  PROJECT_GREETING,
} = require("../../src/helpers/completionNotifications");
const {
  createDiscordNotificationTransport,
  desktopHelperPath,
} = require("../../src/helpers/discordNotificationTransport");

const contact = {
  success: true,
  alias: "self",
  displayName: "Self",
  channelId: "234567890123456789",
  userId: "123456789012345678",
};
const tile = { status: "present", token: "12.34.56", canLeave: true };
const idle = { status: "idle", reason: "no_local_call" };

test("only a greeting can confirm pickup, without also approving speech", () => {
  for (const word of [
    "Hello?",
    "hello.",
    "HELLO!",
    "Hello, hello!",
    "Hello. Can you hear me?",
    "Hello, Clanker.",
  ])
    assert.equal(pickupHello(word), true, word);
  for (const word of [
    "",
    "he'll owe",
    "say hello",
    "yes",
    "read it",
    "no",
    "hello yes read it",
    "the word hello",
    null,
  ])
    assert.equal(pickupHello(word), false, String(word));
});

function fixture(options = {}) {
  const log = [],
    spoken = [],
    activity = [],
    observations = [];
  let clock = 0,
    service,
    saved,
    pending = false;
  const transport = createDiscordNotificationTransport({
    openExternal: async () => {},
    serialize: (fn) => fn(),
    senderDisplayName: "test caller",
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
      if (pending) options.input?.(service, clock, spoken);
    },
    ringTimeoutMs: 15000,
    ringPollMs: 250,
    desktop: async (request, grants) => {
      log.push(request.action);
      if (request.action === "call") return options.dial ?? { ...idle, started: true };
      if (request.action === "status") return options.status?.(clock) ?? { ...tile };
      if (request.action === "send") {
        assert.equal(grants.authorize("submit_message"), true);
        return {
          success: true,
          receipt: "chat-messages-" + contact.channelId + "-345678901234567890",
        };
      }
      assert.equal(request.action, "finish");
      assert.equal(request.token, tile.token);
      assert.equal(grants.authorize("finish_call"), true);
      return options.leave ? options.leave() : { status: "disconnected" };
    },
  });
  service = new CompletionNotifications({
    transport,
    now: () => clock,
    load: () => null,
    save: (data) => {
      saved = structuredClone(data);
    },
    resolveContact: () => contact,
    context: () => ({ away: true, canSpeak: true }),
    onConversation: (ev) => {
      activity.push(ev);
      pending = !!ev.listeningForHello;
    },
    speak: async (text, { phase }) => {
      spoken.push({ text, at: clock });
      log.push(phase);
      if (phase === "greeting" && options.answer)
        setImmediate(() => service.acceptTranscript(options.answer));
      return true;
    },
    answerTimeoutMs: 85,
    callCheckTimeoutMs: 500,
    callPollMs: 1000,
  });
  const note = service.noteCallObservation.bind(service);
  service.noteCallObservation = (record, phase, state) => {
    observations.push({ phase, status: state.status, reason: state.reason, clock });
    return note(record, phase, state);
  };
  service.configure({ mode: "call", contactAlias: "self", trigger: "project" });
  const payload = { id: "project:one", text: "Only after the second yes." };
  return {
    service,
    transport,
    log,
    spoken,
    activity,
    observations,
    payload,
    run: async () => {
      service.submit(payload);
      await service.running;
      assert.doesNotMatch(JSON.stringify(saved), /12\.34\.56|hello\?/i);
      return service.status().deliveries[0];
    },
  };
}

test("eight seconds of visible peer tiles are silent until hello, then yes reads and auto-ends once", async () => {
  let helloAt,
    premature = false;
  const f = fixture({
    input(service, time, spoken) {
      if (!helloAt && spoken.length) premature = true;
      if (time < 9000) service.acceptTranscript("Yes, read it.");
      else if (!helloAt) {
        helloAt = time;
        service.acceptTranscript("Hello?");
      }
    },
    answer: "yes, read it",
  });
  assert.equal(f.service.acceptTranscript("Hello").consumed, false);
  const d = await f.run();
  assert.equal(premature, false);
  assert.ok(helloAt >= 9000 && f.spoken[0].at >= helloAt);
  assert.deepEqual(
    f.spoken.map((s) => s.text),
    [PROJECT_GREETING, f.payload.text]
  );
  assert.equal(d.callStatus, "answered");
  assert.equal(d.callReason, "hello_confirmed");
  assert.equal(d.status, "spoken");
  assert.equal(d.callEndStatus, "disconnected");
  assert.equal(f.activity.filter((a) => a.listeningForHello).length, 1);
  assert.equal(f.activity.at(-1).active, false);
  assert.deepEqual(
    f.log.filter((x) => x !== "status"),
    ["call", "greeting", "result", "finish"]
  );
  assert.equal(f.service.submit(f.payload).duplicate, true);
});

test("an old helper reporting answered while ringing still cannot start speech", async () => {
  const f = fixture({ status: () => ({ ...tile, status: "answered" }) });
  const d = await f.run();
  assert.equal(d.callStatus, "unanswered");
  assert.deepEqual(
    f.log.filter((x) => x !== "status"),
    ["call", "send", "finish"]
  );
});

test("no hello sends the full DM once and releases the caller without speaking", async () => {
  const f = fixture({ input: (s) => s.acceptTranscript("Yes") });
  const d = await f.run();
  assert.deepEqual(
    f.log.filter((x) => x !== "status"),
    ["call", "send", "finish"]
  );
  assert.equal(d.callStatus, "unanswered");
  assert.equal(d.receiptVerified, true);
  assert.equal(d.callEndStatus, "disconnected");
});

for (const answer of [null, "no", "Hello?"]) {
  test("hello is not read consent, delivery precedes close for " + answer, async () => {
    const f = fixture({ input: (s) => s.acceptTranscript("hello"), answer });
    const d = await f.run();
    assert.equal(d.status, "messaged");
    assert.equal(d.callEndStatus, "disconnected");
    assert.deepEqual(
      f.log.filter((x) => x !== "status"),
      ["call", "greeting", "send", "finish"]
    );
  });
}

test("the approval and the disconnect right are lost on a new connection", async () => {
  const f = fixture({
    input: (s) => s.acceptTranscript("Hello"),
    status: (time) => (time >= 1400 ? { ...tile, token: "replacement" } : { ...tile }),
  });
  const d = await f.run();
  assert.equal(d.status, "messaged");
  assert.equal(d.callEndStatus, "blocked");
  assert.deepEqual(
    f.log.filter((x) => x !== "status"),
    ["call", "send"]
  );
});

test("a call present before the notification is never closed", async () => {
  const f = fixture({ dial: { status: "unavailable", reason: "existing_or_unknown_call" } });
  const d = await f.run();
  assert.equal(d.callEndStatus, undefined);
  assert.deepEqual(f.log, ["call", "send"]);
});

test("an uncertain hang-up never repeats a message or a click", async () => {
  const f = fixture({
    leave: () => {
      throw Error("unknown");
    },
  });
  const d = await f.run();
  assert.equal(d.callEndStatus, "unverified");
  assert.equal(d.status, "messaged");
  assert.equal(d.receiptVerified, true);
  assert.deepEqual(
    f.log.filter((x) => x !== "status"),
    ["call", "send", "finish"]
  );
});

test("disconnect requires current ownership and authorization, single use even during an outstanding attempt", async () => {
  const f = fixture({ dial: { ...tile, started: true } });
  const ownership = {};
  await f.transport.call(contact, { ownership, authorize: () => true, heardHello: () => true });
  const finish = (overrides) =>
    f.transport.finishCall(contact, { ownership, authorize: () => true, ...overrides });
  assert.equal(await finish({ ownership: {} }), "blocked");
  const first = finish({});
  assert.equal(await finish({}), "blocked");
  assert.equal(await first, "disconnected");
  assert.equal(f.log.filter((x) => x === "finish").length, 1);
  const denied = fixture({ dial: { ...tile, started: true } });
  await denied.transport.call(contact, {
    ownership,
    authorize: () => true,
    heardHello: () => true,
  });
  assert.equal(
    await denied.transport.finishCall(contact, { ownership, authorize: () => false }),
    "blocked"
  );
  assert.ok(!denied.log.includes("finish"));
});

test(
  "the production Windows finish action selects the verified account control and confirms idle",
  {
    skip: process.platform !== "win32",
  },
  () => {
    const r = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        path.join(__dirname, "../fixtures/away-finish.ps1"),
        desktopHelperPath(),
      ],
      { windowsHide: true, timeout: 15000, encoding: "utf8" }
    );
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stdout, /finish checks passed/);
  }
);
