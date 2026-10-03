const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { RelayDesktopTarget } = require("../../src/helpers/relayDesktopTarget");

const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
const callback = (
  source.match(/ipcMain\.handle\("paste-text", (async[\s\S]*?)\n {4}\}\);/)[1] + "\n}"
).replace("async (event, text, options) =>", "async function (event, text, options)");
const binding = {
  name: "Relay",
  pid: 123,
  hwnd: "a001",
  startedAt: "2026-10-03T00:00:00Z",
  documentId: "42,1",
  composerId: "42,2",
  sendId: "42,3",
};
function harness({ response, bindFails = false, sendEnabled = true } = {}) {
  const calls = [];
  const env = {
    OPENWHISPR_AUTO_SUBMIT_TARGET_MODE: "relay",
    OPENWHISPR_PRESS_ENTER_AFTER_TARGET_PASTE: String(sendEnabled),
  };
  const desktop = new RelayDesktopTarget({
    platform: "win32",
    run: async (request) => {
      calls.push(request);
      if (request.action === "bind")
        return bindFails ? { status: "blocked" } : { status: "bound", binding };
      return response || { status: "submitted", composerCleared: true, uiEchoObserved: true };
    },
  });
  const applied = [];
  const handler = vm.runInNewContext(`(${callback})`, {
    process: { platform: "win32", env },
    isHermesCliTarget: () => false,
    isOrchestratorTarget: () => false,
    isRelayTarget: () => env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE === "relay",
    resolveAutoSubmitCommand: (text) =>
      text === "command relay"
        ? { action: "target", target: { mode: "relay" } }
        : text === "command clear target"
          ? { action: "off" }
          : null,
    applyAutoSubmitCommand: (command) => {
      applied.push(command);
      env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = command.target?.mode || "";
      return { message: "Selected" };
    },
    debugLogger: { info() {}, warn() {}, debug() {} },
  });
  const context = {
    _relayDesktopTarget: desktop,
    _relayTarget: {
      disarmQuestions() {},
      submit: () => assert.fail("must not enqueue text or replay historical mailbox records"),
      answer: () => assert.fail("must not answer historical mailbox questions"),
      confirmQuestion: () => assert.fail("must not read a historical question body"),
    },
    clipboardManager: {
      clearWindowsCodexQuestionRoute() {},
      hasWindowsCodexQuestionRoute: () => false,
      pasteText: () => assert.fail("must not fall back to generic paste"),
      focusWindowsCodexQuestion: () => assert.fail("must not focus the working Codex session"),
    },
  };
  return {
    desktop,
    calls,
    applied,
    env,
    invoke: (text, options = {}) => handler.call(context, { sender: {} }, text, options),
  };
}

test("production Relay switch binds before changing target; unavailable UI leaves it unchanged", async () => {
  const h = harness({ bindFails: true });
  h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = "vscode-codex-chat";
  const result = await h.invoke("command relay", { spokenCommandOnly: true });
  assert.equal(result.success, false);
  assert.equal(result.blocked, true);
  assert.equal(h.applied.length, 0);
  assert.equal(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE, "vscode-codex-chat");
});

test("persisted Relay selection needs fresh UI binding after startup", async () => {
  const h = harness();
  const result = await h.invoke("Synthetic startup dictation", {
    autoSubmitRequestId: "ipc-startup-request",
  });
  assert.equal(result.success, false);
  assert.equal(result.blocked, true);
  assert.equal(h.calls.length, 0);
});

test("production command and dictation use verified UI with stable request ID", async () => {
  const h = harness();
  assert.equal((await h.invoke("command relay", { spokenCommandOnly: true })).success, true);
  const result = await h.invoke("Synthetic IPC connectivity", {
    autoSubmitRequestId: "ipc-connectivity-request",
  });
  assert.equal(result.deliveryState, "submitted");
  assert.equal(result.cloudReceipt, false);
  assert.equal(h.calls.at(-1).binding.name, "Relay");
  assert.equal(h.calls.at(-1).text, "Synthetic IPC connectivity");
  await h.invoke("Synthetic IPC connectivity", { autoSubmitRequestId: "ipc-connectivity-request" });
  assert.equal(h.calls.filter((x) => x.action === "deliver").length, 1);
});

for (const sendEnabled of [true, false]) {
  test(`production send settings preserve unsent drafts (environment send=${sendEnabled})`, async () => {
    const h = harness({ sendEnabled, response: { status: "draft", draftVerified: true } });
    await h.invoke("command relay", { spokenCommandOnly: true });
    const result = await h.invoke("Synthetic unsent draft", {
      autoSubmitRequestId: "ipc-draft-request",
      pressEnterAfterTargetPaste: false,
    });
    assert.equal(h.calls.at(-1).send, false);
    assert.equal(result.deliveryState, "draft");
    assert.equal(result.cloudReceipt, false);
  });
}

test("unexpected UI receipt remains uncertain without fallback or resend", async () => {
  const h = harness({
    response: { status: "submitted", composerCleared: false, uiEchoObserved: true },
  });
  await h.invoke("command relay", { spokenCommandOnly: true });
  const result = await h.invoke("Synthetic uncertain receipt", {
    autoSubmitRequestId: "ipc-uncertain-request",
  });
  assert.equal(result.success, false);
  assert.equal(result.uncertain, true);
  await h.invoke("Synthetic uncertain receipt", { autoSubmitRequestId: "ipc-uncertain-request" });
  assert.equal(h.calls.filter((x) => x.action === "deliver").length, 1);
});

test("explicit clear target drops the desktop binding", async () => {
  const h = harness();
  await h.invoke("command relay", { spokenCommandOnly: true });
  await h.invoke("command clear target", { spokenCommandOnly: true });
  assert.equal(h.desktop.binding, null);
});

test("question cue never reads or replays historical mailbox bodies", async () => {
  const h = harness();
  const result = await h.invoke("command answer question", { spokenCommandOnly: true });
  assert.match(result.message, /Reply directly by dictating/);
  assert.equal(h.calls.length, 0);
});

test("retained mailbox question advertises Replay and manual chat input without arming or sending it", async () => {
  const start = source.indexOf("    this._relayTarget = new RelayTarget({");
  const end = source.indexOf("    // webContents id ->", start);
  assert.ok(start >= 0 && end > start);
  let emitter;
  const announcements = [];
  vm.runInNewContext(source.slice(start, end), {
    RelayTarget: class {
      constructor(options) {
        emitter = options.emit;
      }
    },
    path,
    app: { getPath: () => "synthetic-user-data" },
    broadcastToWindows: (channel, payload) => announcements.push({ channel, payload }),
  });
  emitter("question", {
    text: "Which fixture?",
    requestId: "historical-request",
    messageId: "historical-question",
    recovered: true,
  });
  assert.equal(announcements.length, 1);
  const { channel, payload } = announcements[0];
  assert.equal(channel, "relay-response-ready");
  assert.match(payload.text, /^Relay mailbox asks: Which fixture\?/);
  assert.match(payload.text, /Replay/);
  assert.match(payload.text, /manually dictate/);
  assert.ok(!payload.text.includes("command answer the question"));
  assert.equal(payload.recovered, true);
  assert.equal(payload.responseType, "question");
  assert.equal(payload.sourceEventId, "relay:historical-question");
  const h = harness();
  await h.invoke("command answer the question", { spokenCommandOnly: true });
  assert.equal(h.calls.length, 0, "question guidance never sends historical text to the desktop");
});
