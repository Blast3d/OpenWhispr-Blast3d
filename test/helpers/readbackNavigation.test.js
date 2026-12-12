const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const { HandsFreeSession, handsFreeSession } = require("../../src/helpers/handsFreeSession");
const { ReadbackBookmark } = require("../../src/helpers/readbackNavigation");
const { registerHandsFreeIpc } = require("../../src/helpers/handsFreeIpc");

const text = "One. Two. Three. Four. Five.";
const reply = { text, sessionId: "project", speakerModel: "gpt-6.3-astra" };

test("a stopped wave resumes its estimated sentence and can step back two", () => {
  const mark = new ReadbackBookmark(text);
  mark.progress({ offset: 5, length: 16, startedAt: 1000, durationMs: 1600 });
  mark.pause(false, 2300);
  assert.equal(mark.navigate("continue").text, "Four. Five.");
  assert.equal(mark.navigate("back").text, "Two. Three. Four. Five.");
  const short = mark.navigate("short");
  assert.equal(short.text, "One. Two.");
  short.pause(true);
  assert.equal(short.navigate("continue").text, "Four. Five.");
  mark.pause(true);
  assert.throws(() => mark.navigate("continue"), /finished/);
  assert.equal(mark.navigate("back").text, "Four. Five.");
});

test("the short version is bounded and code omission happens before speech cleanup", () => {
  const long = new ReadbackBookmark("Word ".repeat(90));
  assert.equal(long.navigate("short").text.split(/\s+/).length, 60);
  const marked = [
    "Start.", "```js", "const hidden = 1;", "```", "Review `npm` now.", "~~~", "unclosed",
  ].join("\n");
  const prose = new ReadbackBookmark(marked).navigate("skip-code");
  assert.equal(prose.text, "Start. Review now.");
  assert.throws(() => new ReadbackBookmark("```\nonly code\n```").navigate("skip-code"), /no prose/);
});

test("navigation binds transformed playback to one attempt and keeps Replay complete", () => {
  const session = new HandsFreeSession();
  const initial = session.receive("codex", reply);
  session.ack(initial, "reading");
  assert.throws(() => session.navigate("continue"), /Interrupt/);
  const progress = session.progressListener(session.readingRef);
  progress({ offset: 10 });
  session.ack(initial, "skipped");
  const source = session.snapshot().navigation;
  assert.equal(source.resume, true);
  const next = session.navigate("continue", source);
  assert.equal(next.text, "Three. Four. Five.");
  assert.equal(session.snapshot().items[0].text, text);
  assert.equal(session.find(initial), undefined);
  assert.throws(() => session.navigate("back", source), /Interrupt/);
  session.ack(next, "reading");
  progress({ offset: 0 });
  assert.equal(session.readingSpeaker(text), null);
  assert.equal(session.readingSpeaker(next.text).speakerModel, reply.speakerModel);
  session.ack(next, "skipped");
  const continued = session.navigate("continue");
  assert.equal(continued.text, next.text);
  const replay = session.replay(next.id);
  assert.equal(replay.text, text);
  session.ack(replay, "reading");
  assert.equal(session.readingSpeaker(next.text), null);
  assert.equal(session.readingSpeaker(text).speakerModel, reply.speakerModel);
});

test("questions, remote deliveries, unverified sessions and stale conversations cannot be navigated", () => {
  const session = new HandsFreeSession();
  for (const [kind, patch] of [
    ["codex", { responseType: "question" }],
    ["claude-code", { responseType: "question" }],
    ["codex", { responseType: "acknowledgment" }],
    ["codex", { sessionId: "" }],
    ["codex", { recovered: true }],
    ["codex", { remoteDelivery: true }],
    ["discord", {}],
  ]) {
    const entry = session.receive(kind, { ...reply, ...patch });
    session.ack(entry, "reading");
    session.ack(entry, "read");
    assert.equal(session.snapshot().navigation, undefined);
    assert.throws(() => session.navigate("short"));
  }
  const a = session.receive("codex", reply);
  const b = session.receive("codex", { ...reply, sessionId: "elsewhere" });
  session.ack(a, "reading");
  session.ack(a, "read");
  const source = session.snapshot().navigation;
  session.selectConversation(b.conversationId);
  assert.throws(() => session.navigate("short", source));
  session.ack(b, "reading");
  session.ack(b, "read");
  assert.throws(() => session.navigate("short", source));
  assert.throws(() => session.navigate("other"), /Unknown/);
  session.stop({ preserveSaved: true });
  assert.throws(() => session.navigate("short"));
});

test("the panel must name its source, while voice follows the last permitted speaker", (t) => {
  const session = handsFreeSession;
  const handlers = new Map();
  const makeWindow = () => ({
    webContents: Object.assign(new EventEmitter(), { mainFrame: {} }),
    isDestroyed: () => false,
  });
  const mainWindow = makeWindow(), controlPanelWindow = makeWindow();
  const event = ({ webContents }) => ({ sender: webContents, senderFrame: webContents.mainFrame });
  const previous = process.env.OPENWHISPR_HELPER_READBACK_ENABLED;
  t.after(() => {
    session.removeAllListeners();
    if (previous === undefined) delete process.env.OPENWHISPR_HELPER_READBACK_ENABLED;
    else process.env.OPENWHISPR_HELPER_READBACK_ENABLED = previous;
  });
  const dispatched = [];
  registerHandsFreeIpc({
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), on() {} },
    windowManager: { mainWindow, controlPanelWindow },
    broadcast(name, payload) {
      if (name === "hands-free-readback-ready") dispatched.push(payload);
    },
    stopSpeech() {},
  });
  const invoke = (win, action) => handlers.get("hands-free-action")(event(win), action);
  const helper = session.receive("codex", {
    ...reply, speakerRole: "helper", helperSessionId: "child", speakerName: "Robin",
  });
  session.ack(helper, "reading");
  session.ack(helper, "read");
  const action = { type: "navigate", id: "short" };
  process.env.OPENWHISPR_HELPER_READBACK_ENABLED = "false";
  assert.throws(() => invoke(mainWindow, action), /Enable helper/);
  process.env.OPENWHISPR_HELPER_READBACK_ENABLED = "true";
  assert.throws(() => invoke(controlPanelWindow, action), /No current/);
  assert.equal(dispatched.length, 0);
  invoke(controlPanelWindow, { ...action, source: session.snapshot().navigation });
  const next = dispatched[0];
  assert.equal(next.text, "One. Two.");
  session.ack(next, "reading");
  assert.deepEqual(session.readingSpeaker(next.text), { kind: "codex", speakerRole: "helper" });
  session.ack(next, "read");
  invoke(mainWindow, { type: "navigate", id: "back" });
  assert.equal(dispatched[1].text, "Four. Five.");
});
