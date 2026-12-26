const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const windows = [];
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "electron") return { BrowserWindow: { getAllWindows: () => windows } };
  return originalLoad.call(this, request, parent, isMain);
};
const {
  registerCompletionNotifications,
  createStore,
} = require("../../src/helpers/completionNotificationRuntime");
const { broadcastToWindows } = require("../../src/helpers/windowBroadcast");
const { handsFreeSession } = require("../../src/helpers/handsFreeSession");
const { completionQuestion } = require("../../src/helpers/completionQuestion");
const { toSpokenText } = require("../../src/helpers/speechTextSanitizer");
const { spokenUpdate } = require("../../src/helpers/spokenUpdate");
const { canReadAwayReply } = require("../../src/helpers/awayReadback");
Module._load = originalLoad;

async function waitFor(predicate) {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Expected notification state was not reached");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

function fixture(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "completion-runtime-"));
  const contacts = path.join(directory, "contacts.json");
  fs.writeFileSync(
    contacts,
    JSON.stringify({
      contacts: [
        {
          alias: "self",
          discord: {
            displayName: "Self",
            userId: "123456789012345678",
            channelId: "234567890123456789",
          },
        },
      ],
    })
  );
  const previousContacts = process.env.OPENWHISPR_CONTACTS_PATH;
  process.env.OPENWHISPR_CONTACTS_PATH = contacts;
  const handlers = new Map();
  const listeners = new Map();
  const emitted = [];
  const messages = [];
  const calls = [];
  const webContents = {
    mainFrame: {},
    send: (channel, payload) => emitted.push({ channel, payload }),
  };
  const win = { isDestroyed: () => false, webContents };
  windows.splice(0, windows.length, win);
  handsFreeSession.items = [];
  handsFreeSession.conversations.clear();
  handsFreeSession.selectedConversation = "all";
  const frame = { sender: webContents, senderFrame: webContents.mainFrame };
  const runtime = registerCompletionNotifications({
    directory,
    speech: options.speech,
    windowManager: { mainWindow: win, controlPanelWindow: options.panel },
    ipcMain: {
      handle: (key, fn) => handlers.set(key, fn),
      on: (key, fn) => listeners.set(key, fn),
    },
    transport: {
      inspectAudio: options.inspectAudio,
      inspectSender: options.inspectSender,
      call: async (...args) => {
        calls.push("call");
        return options.call ? options.call(...args) : { status: "answered", token: "connection" };
      },
      verifyCall: async () =>
        options.verifyCall ? options.verifyCall() : { status: "answered", token: "connection" },
      send: async (_contact, text) => {
        messages.push(text);
        return { success: true, receiptVerified: true };
      },
    },
  });
  t.after(() => {
    runtime.stop();
    if (previousContacts === undefined) delete process.env.OPENWHISPR_CONTACTS_PATH;
    else process.env.OPENWHISPR_CONTACTS_PATH = previousContacts;
    windows.length = 0;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const invoke = (channel, value) => handlers.get(channel)(frame, value);
  invoke("completion-context", { away: true, canSpeak: true });
  return { directory, runtime, invoke, handlers, listeners, frame, emitted, messages, calls };
}

test("readiness accepts only trusted top frames and shares a private, read-only snapshot", async (t) => {
  const panel = { isDestroyed: () => false, webContents: { mainFrame: {} } };
  const panelEvent = { sender: panel.webContents, senderFrame: panel.webContents.mainFrame };
  let checks = 0;
  const f = fixture(t, {
    panel,
    speech: { available: () => true },
    inspectAudio: async () => { checks++; return "return_off"; },
    inspectSender: async (contact) => contact.success ? "verified" : "unverified",
  });
  f.runtime.configure({ mode: "call", trigger: "project", contactAlias: "self" });
  const before = f.runtime.status();
  const inspect = f.handlers.get("completion-readiness");
  for (const invalid of [{}, { ...panelEvent, senderFrame: {} }, { ...f.frame, senderFrame: {} }])
    assert.throws(() => inspect(invalid), /Unauthorized/);
  assert.equal(checks, 0);
  const a = inspect(panelEvent);
  assert.equal(a, inspect(f.frame));
  assert.deepEqual(await a, {
    mode: "call", trigger: "project", away: true, canSpeak: true, contact: true,
    voice: true, audio: "return_off", sender: "verified",
  });
  assert.equal(checks, 1);
  assert.deepEqual(f.runtime.status(), before);
  assert.equal(f.calls.length + f.messages.length + f.emitted.length, 0);
  const pending = inspect(f.frame);
  f.runtime.configure({ mode: "off" });
  await assert.rejects(pending, /settings changed/);
  assert.equal((await inspect(panelEvent)).mode, "off");
});

test("a known silent built-in route falls back to Discord while custom output stays independent", async (t) => {
  let checked = 0;
  const f = fixture(t, {
    speech: { available: () => true },
    inspectAudio: () => { checked++; return "return_muted"; },
    call: async () => ({ status: "unanswered" }),
  });
  f.runtime.configure({ mode: "call", trigger: "project", contactAlias: "self" });
  for (const device of ["Voicemeeter Input", "Custom"]) {
    f.invoke("completion-context", { away: true, canSpeak: true, piperOutputDevice: device });
    f.runtime.submit({ id: device, text: "Ready." });
    await waitFor(() => f.messages.length === (device === "Custom" ? 2 : 1));
    if (device !== "Custom")
      assert.equal(f.runtime.status().deliveries[0].callReason, "return_muted");
  }
  assert.equal(checked, 1);
  assert.equal(f.calls.length, 1);
});

for (const scenario of ["matching", "other_id", "other_text", "helper", "finished", "cancelled"]) {
  test(`greeting playback tracking: ${scenario}`, async (t) => {
    let emit;
    let unsubscribed = 0;
    const f = fixture(t, {
      speech: {
        onPlayback(listener) {
          emit = listener;
          return () => {
            unsubscribed++;
          };
        },
      },
    });
    f.runtime.configure({ mode: "call", contactAlias: "self" });
    f.runtime.submit({ id: `audio-${scenario}`, text: "The work is finished." });
    await waitFor(() =>
      f.emitted.some(
        (entry) => entry.channel === "completion-speech" && entry.payload.phase === "greeting"
      )
    );
    const greeting = f.emitted.find(
      (entry) => entry.channel === "completion-speech" && entry.payload.phase === "greeting"
    ).payload;
    const audioEntries = () =>
      f.runtime
        .status()
        .deliveries[0].callTimeline.filter((entry) => entry.phase === "greeting_audio");
    const ready = {
      type: "ready",
      id: 41,
      text:
        scenario === "other_text"
          ? "Unrelated speech"
          : `  ${greeting.text.replace(/ /g, " \n ")}  `,
      speakerRole: scenario === "helper" ? "helper" : "lead",
    };

    // A playing event without matching ready evidence is insufficient.
    emit({ type: "playing", id: 41 });
    assert.equal(audioEntries().length, 0);
    emit(ready);
    assert.equal(audioEntries().length, 0);

    if (scenario === "finished") {
      f.listeners.get("completion-speech-result")(f.frame, greeting.id, "read");
      // Exercise cleanup while the controller may still be in greeting.
      emit({ type: "playing", id: 41 });
      emit(ready);
    } else if (scenario === "cancelled") {
      f.invoke("completion-context", { away: false, canSpeak: false });
      emit({ type: "playing", id: 41 });
      emit(ready);
    }

    emit({ type: "playing", id: scenario === "other_id" ? 42 : 41 });
    assert.equal(audioEntries().length, scenario === "matching" ? 1 : 0);
    if (scenario === "matching") {
      const timeline = f.runtime.status().deliveries[0].callTimeline;
      assert.ok(
        timeline.findIndex((entry) => entry.phase === "greeting_audio") >
          timeline.findIndex((entry) => entry.phase === "greeting")
      );
      emit(ready);
      emit({ type: "playing", id: 41 });
      assert.equal(audioEntries().length, 1);
    }

    f.runtime.stop();
    assert.equal(unsubscribed, 1);
    // Even a stale reference to the listener cannot record after shutdown.
    emit(ready);
    emit({ type: "playing", id: 41 });
    assert.equal(audioEntries().length, scenario === "matching" ? 1 : 0);
    f.runtime.stop();
    assert.equal(unsubscribed, 1);
    await waitFor(() =>
      ["held", "messaged", "failed", "partial", "uncertain"].includes(
        f.runtime.status().deliveries[0].status
      )
    );
  });
}

test("real broadcast/inbox/notification composition sends the full original and suppresses automatic readback", async (t) => {
  const f = fixture(t);
  f.runtime.configure({ mode: "message", contactAlias: "self" });
  const text = "**Full original**\n" + "Long result. ".repeat(1800);
  broadcastToWindows("codex-response-ready", {
    text: "Speech excerpt",
    fullText: text,
    sessionId: "s",
    sourceEventId: "event-1",
    project: "Project",
  });
  await waitFor(() => f.runtime.status().deliveries[0]?.status === "messaged");
  assert.equal(f.messages.map((part) => part.slice(part.indexOf("\n") + 1)).join(""), text);
  assert.ok(f.messages.every((part) => part.startsWith("Result - Project (")));
  assert.equal(
    f.emitted.find((e) => e.channel === "codex-response-ready").payload.remoteDelivery,
    true
  );
  assert.equal(handsFreeSession.items[0].text, "Speech excerpt");
  broadcastToWindows("codex-response-ready", {
    text: "Speech excerpt",
    fullText: text,
    sessionId: "s",
    sourceEventId: "event-1",
    project: "Project",
  });
  assert.equal(f.runtime.status().deliveries.length, 1);
  assert.equal(f.calls.length, 0);
});

test("speech completion and spoken busy answer must come from the actual dictation frame", async (t) => {
  const f = fixture(t);
  f.runtime.configure({ mode: "call", contactAlias: "self" });
  f.runtime.submit({ id: "c", text: "Complete result" });
  await waitFor(() => f.emitted.some((e) => e.channel === "completion-speech"));
  const greeting = f.emitted.find((e) => e.channel === "completion-speech").payload;
  assert.equal(greeting.text, "Hey Jake, it's Clanker. Your answer is ready. Should I read it?");
  assert.equal(greeting.phase, "greeting");
  assert.equal(f.emitted.find((e) => e.channel === "completion-conversation").payload.active, true);
  assert.equal(await f.handlers.get("completion-can-speak")({}, greeting.id), false);
  assert.throws(() => f.handlers.get("completion-transcript")({}, "yes"), /Unauthorized/);
  f.listeners.get("completion-speech-result")({}, greeting.id, "read");
  assert.equal(f.runtime.status().awaitingAvailability, false);
  f.listeners.get("completion-speech-result")(f.frame, greeting.id, "read");
  await waitFor(() => f.runtime.status().awaitingAvailability);
  assert.equal(f.invoke("completion-transcript", "Yes, I'm busy").consumed, true);
  await waitFor(() => f.runtime.status().deliveries[0]?.status === "messaged");
  assert.equal(f.messages[0], "Result\nComplete result");
  assert.equal(
    f.emitted.filter((e) => e.channel === "completion-conversation").at(-1).payload.active,
    false
  );
});

test("calls prepare the exact greeting text and output device the renderer will request", async (t) => {
  const prepared = [];
  let discarded = 0;
  const f = fixture(t, {
    speech: {
      prepare: (text, options) => prepared.push({ text, options }),
      discard: () => discarded++,
    },
  });
  f.invoke("completion-context", {
    away: true,
    canSpeak: true,
    piperOutputDevice: "Voicemeeter Input",
  });
  f.runtime.configure({ mode: "call", contactAlias: "self" });
  f.runtime.submit({ id: "prepared", text: "Complete result" });
  await waitFor(() => f.emitted.some((e) => e.channel === "completion-speech"));
  const greeting = f.emitted.find((e) => e.channel === "completion-speech").payload;
  assert.deepEqual(prepared, [
    { text: greeting.text, options: { piperOutputDevice: "Voicemeeter Input" } },
  ]);
  assert.equal(discarded, 0, "the prepared greeting is kept until the call flow ends");
  f.listeners.get("completion-speech-result")(f.frame, greeting.id, "read");
  await waitFor(() => f.runtime.status().awaitingAvailability);
  f.invoke("completion-transcript", "message me");
  await waitFor(() => f.runtime.status().deliveries[0]?.status === "messaged");
  assert.equal(discarded, 1);
  f.runtime.stop();
  assert.equal(discarded, 2, "stopping the runtime also discards prepared speech");
});

test("an unsafe output device is never forwarded to prepared speech", async (t) => {
  const prepared = [];
  const f = fixture(t, { speech: { prepare: (_text, options) => prepared.push(options) } });
  f.invoke("completion-context", {
    away: true,
    canSpeak: true,
    piperOutputDevice: "Speakers\r\nInjected",
  });
  f.runtime.configure({ mode: "call", contactAlias: "self" });
  f.runtime.submit({ id: "unsafe-device", text: "Complete result" });
  await waitFor(() => prepared.length === 1);
  assert.deepEqual(prepared, [{ piperOutputDevice: "" }]);
});

test("mode change cancels pending speech by ID and falls back to DM", async (t) => {
  const f = fixture(t);
  f.runtime.configure({ mode: "call", contactAlias: "self" });
  f.runtime.submit({ id: "c", text: "Complete result" });
  await waitFor(() => f.emitted.some((e) => e.channel === "completion-speech"));
  const id = f.emitted.find((e) => e.channel === "completion-speech").payload.id;
  f.runtime.configure({ mode: "message" });
  await waitFor(() => f.runtime.status().deliveries[0]?.status === "messaged");
  assert.ok(f.emitted.some((e) => e.channel === "completion-speech-cancel" && e.payload.id === id));
  assert.equal(await f.invoke("completion-can-speak", id), false);
});

test("queued greeting is refused and cancelled if the same call has ended", async (t) => {
  let connected = true;
  const f = fixture(t, {
    verifyCall: async () =>
      connected
        ? { status: "answered", token: "connection" }
        : { status: "idle", reason: "no_local_call" },
  });
  f.runtime.configure({ mode: "call", contactAlias: "self" });
  f.runtime.submit({ id: "ended", text: "The complete result" });
  await waitFor(() => f.emitted.some((e) => e.channel === "completion-speech"));
  const id = f.emitted.find((e) => e.channel === "completion-speech").payload.id;
  connected = false;
  assert.equal(await f.invoke("completion-can-speak", id), false);
  await waitFor(() => f.runtime.status().deliveries[0]?.status === "messaged");
  assert.ok(f.emitted.some((e) => e.channel === "completion-speech-cancel" && e.payload.id === id));
  assert.deepEqual(f.messages, ["Result\nThe complete result"]);
  assert.equal(f.emitted.filter((e) => e.channel === "completion-speech").length, 1);
});

test("filtered and helper replies do not enter remote delivery", async (t) => {
  const f = fixture(t);
  f.runtime.configure({ mode: "message", contactAlias: "self" });
  handsFreeSession.selectedConversation = JSON.stringify(["codex", "chosen"]);
  broadcastToWindows("codex-response-ready", { text: "Other project", sessionId: "other" });
  broadcastToWindows("codex-response-ready", {
    text: "Helper",
    sessionId: "chosen",
    speakerRole: "helper",
    speakerName: "Helper",
    helperSessionId: "child",
  });
  assert.equal(f.runtime.status().deliveries.length, 0);
});

test("explicit questions stay silent at Home but route in Away Busy mode", async (t) => {
  const f = fixture(t);
  f.runtime.configure({ mode: "message", contactAlias: "self" });
  f.invoke("completion-context", { away: false, canSpeak: false });
  broadcastToWindows("codex-response-ready", {
    text: "Question one?",
    responseType: "question",
    notificationOnly: true,
    sourceEventId: "q1",
    sessionId: "s",
  });
  assert.equal(f.emitted.filter((e) => e.channel === "codex-response-ready").length, 0);
  f.invoke("completion-context", { away: true, canSpeak: true });
  broadcastToWindows("codex-response-ready", {
    text: "Question two?",
    responseType: "question",
    notificationOnly: true,
    sourceEventId: "q2",
    sessionId: "s",
  });
  await waitFor(() => f.runtime.status().deliveries[0]?.status === "messaged");
  assert.equal(f.messages[0], "Question\nQuestion two?");
  assert.equal(f.calls.length, 0);
});

test("atomic private store preserves valid old data when serialization fails", (t) => {
  const f = fixture(t);
  const store = createStore(path.join(f.directory, "store.json"));
  store.save({ version: 1, value: "original" });
  const circular = {};
  circular.self = circular;
  assert.throws(() => store.save(circular));
  assert.deepEqual(store.load(), { version: 1, value: "original" });
});

test("project Call mode speaks live conversational finals without dialing or sending", async (t) => {
  const f = fixture(t);
  f.runtime.configure({ mode: "call", contactAlias: "self", trigger: "project" });
  for (const kind of ["codex", "claude-code", "cursor", "antigravity"]) {
    const data = { text: "All set.", sessionId: "s", sourceEventId: "reply-" + kind };
    broadcastToWindows(kind + "-response-ready", data);
    const copy = f.emitted.at(-1).payload;
    assert.equal(copy.awayReadback, true, kind);
    assert.equal(copy.remoteDelivery, undefined);
    assert.equal(canReadAwayReply(copy), true);
    assert.equal(copy.text, data.text);
    const count = f.emitted.length;
    broadcastToWindows(kind + "-response-ready", data);
    assert.equal(f.emitted.length, count);
  }
  const queued = f.emitted.at(-1).payload;
  assert.equal(spokenUpdate("The first part is ready. The end is here."), "The first part is ready. The end is here.");
  f.invoke("completion-context", { away: false, canSpeak: true });
  assert.equal(canReadAwayReply(queued), false);
  assert.equal(spokenUpdate("The first part is ready. The end is here."), "The first part is ready.");
  f.invoke("completion-context", { away: true, canSpeak: false });
  assert.equal(canReadAwayReply(queued), false);
  f.invoke("completion-context", { away: true, canSpeak: true });
  f.runtime.configure({ mode: "message" });
  assert.equal(canReadAwayReply(queued), false);
  assert.equal(f.runtime.status().deliveries.length, 0);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.messages, []);
});

test("Away speaks all numbered questions and choices and delivers exactly one matching DM", async (t) => {
  const f = fixture(t);
  f.runtime.configure({ mode: "call", contactAlias: "self", trigger: "project" });
  const q = completionQuestion({
    type: "response_item",
    payload: {
      type: "function_call", name: "request_user_input_async", call_id: "one",
      arguments: { questions: [
        { title: "Which window?", options: ["Left", { label: "Right", description: "metadata" }] },
        { title: "When should it open?", options: ["Now", "After lunch"] },
        { title: "Anything else?" },
      ] },
    },
  });
  assert.equal(q.count, 3);
  assert.equal(q.prompt, "Which window?");
  assert.equal(q.text, [
    "Question 1 of 3. Which window?", "Choice 1. Left", "Choice 2. Right", "",
    "Question 2 of 3. When should it open?", "Choice 1. Now", "Choice 2. After lunch", "",
    "Question 3 of 3. Anything else?",
  ].join("\n"));
  const event = {
    text: toSpokenText(q.text), fullText: q.text, sessionId: "s", responseType: "question",
    questionPrompt: q.prompt, questionCount: q.count, sourceEventId: "codex-question:s:one",
  };
  broadcastToWindows("codex-response-ready", event);
  broadcastToWindows("codex-response-ready", event);
  await waitFor(() => f.runtime.status().deliveries[0]?.status === "messaged");
  const spoken = f.emitted.filter((e) => e.channel === "codex-response-ready");
  assert.equal(spoken.length, 1);
  const { payload } = spoken[0];
  assert.equal(payload.remoteDelivery, true);
  assert.equal(payload.awayReadback, true);
  assert.equal(payload.questionCount, 3);
  assert.match(payload.text, /Question 1 of 3.*Choice 2. Right.*Question 2 of 3.*After lunch.*Question 3 of 3. Anything else\?/);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.messages, ["Question\n" + q.text]);
  assert.equal(f.runtime.status().deliveries[0].receiptVerified, true);
  f.runtime.configure({ mode: "message" });
  broadcastToWindows("codex-response-ready", { ...event, sourceEventId: "codex-question:s:two" });
  await waitFor(() => f.messages.length === 2);
  assert.equal(f.emitted.at(-1).payload.awayReadback, undefined);
  assert.equal(f.emitted.at(-1).payload.remoteDelivery, true);
});

test("project trigger keeps turn finals in the inbox and admits one explicit report plus questions", async (t) => {
  const f = fixture(t);
  f.runtime.configure({ mode: "message", contactAlias: "self", trigger: "project" });
  broadcastToWindows("codex-response-ready", {
    text: "Intermediate final",
    sessionId: "s",
    sourceEventId: "turn-1",
  });
  assert.equal(f.runtime.status().deliveries.length, 0);
  assert.equal(handsFreeSession.items[0].text, "Intermediate final");
  assert.equal(
    f.emitted.find((e) => e.channel === "codex-response-ready").payload.remoteDelivery,
    true
  );
  f.runtime.submit({ id: "orchestrator:project:final", text: "Full verified result" });
  f.runtime.submit({ id: "orchestrator:project:final", text: "Full verified result" });
  broadcastToWindows("codex-response-ready", {
    text: "Which drawing?",
    responseType: "question",
    notificationOnly: true,
    sourceEventId: "question-1",
    sessionId: "s",
  });
  await waitFor(
    () =>
      f.runtime.status().deliveries.length === 2 &&
      f.runtime.status().deliveries.every((d) => d.status === "messaged")
  );
  assert.equal(f.messages.length, 2);
  assert.equal(f.calls.length, 0);
  f.runtime.configure({ mode: "call" });
  assert.equal(f.runtime.status().settings.trigger, "project");
  const stored = createStore(path.join(f.directory, "completion-notifications.json")).load();
  assert.equal(stored.settings.trigger, "project");
});

test("runtime exposes one explicit retry while retaining the already verified full DM", async (t) => {
  const f = fixture(t, {
    call: async () => ({
      status: "unanswered",
      attempt: {
        started: true,
        ringingObserved: true,
        answeredObserved: false,
        unknownObserved: false,
      },
    }),
  });
  f.runtime.configure({ mode: "call", contactAlias: "self", trigger: "project" });
  f.runtime.submit({ id: "project:retry:final", text: "Verified audit result" });
  await waitFor(() => f.runtime.status().deliveries[0]?.status === "messaged");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.runtime.retryCall({ id: "project:retry:final" }).accepted, true);
  await waitFor(() => f.runtime.status().deliveries[0]?.status === "messaged");
  assert.equal(f.calls.length, 2);
  assert.equal(f.messages.length, 1);
  assert.equal(
    createStore(path.join(f.directory, "completion-notifications.json")).load().records[0]
      .callRetryCount,
    1
  );
});
