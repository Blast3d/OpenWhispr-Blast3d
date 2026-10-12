const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const { RelayTarget } = require("../../src/helpers/relayTarget");
const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
const { HandsFreeSession, handsFreeSession } = require("../../src/helpers/handsFreeSession");
const windows = [];
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "electron") return { BrowserWindow: { getAllWindows: () => windows } };
  return originalLoad.call(this, request, parent, isMain);
};
const { registerCompletionNotifications } = require("../../src/helpers/completionNotificationRuntime");
const { broadcastToWindows } = require("../../src/helpers/windowBroadcast");
Module._load = originalLoad;

function section(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `Missing production seam: ${startMarker}`);
  return source.slice(start, end);
}

async function waitFor(predicate) {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "Expected delivery did not settle");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

function fixture(t, { recovered = false, away = true, mode = "message", trigger = "turn" } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "relay-readback-integration-"));
  const contacts = path.join(directory, "contacts.json");
  fs.writeFileSync(contacts, JSON.stringify({ contacts: [{ alias: "self", discord: {
    displayName: "Self", userId: "123456789012345678", channelId: "234567890123456789",
  } }] }));
  const previousContacts = process.env.OPENWHISPR_CONTACTS_PATH;
  const previousArchive = handsFreeSession.archive;
  process.env.OPENWHISPR_CONTACTS_PATH = contacts;
  const archive = new ReadbackArchive(path.join(directory, "archive"));
  handsFreeSession.archive = archive;
  handsFreeSession.items = [];
  handsFreeSession.conversations.clear();
  handsFreeSession.selectedConversation = "all";
  const callbacks = {};
  const spoken = [];
  const emitted = [];
  const messages = [];
  const calls = [];
  const ipcHandlers = new Map();
  const webContents = { mainFrame: {}, send(channel, payload) {
    emitted.push({ channel, payload });
    callbacks[channel]?.(structuredClone(payload));
  } };
  const win = { isDestroyed: () => false, webContents };
  windows.splice(0, windows.length, win);
  const hook = fs.readFileSync(path.join(__dirname, "../../src/hooks/useAudioRecording.js"), "utf8");
  vm.runInNewContext(section(hook, "    const disposeRelayReadback =", "    const disposeOrchestratorFailure =") +
    section(hook, "    const disposeInboxReplay =", "    const disposeInboxCancel ="), {
    appServicesShuttingDownRef: { current: false }, handsFreePausedRef: { current: false },
    getSettings: () => ({ handsFreeSpokenCommands: true, spokenFeedbackEnabled: true, responseReadbackEnabled: true }),
    speakPushedTargetResponse: (text, kind, entry) => spoken.push({ text, kind, entry }),
    window: { electronAPI: {
      onRelayResponseReady: (callback) => { callbacks["relay-response-ready"] = callback; },
      onHandsFreeReadbackReady: (callback) => { callbacks["hands-free-readback-ready"] = callback; },
    } },
  });
  const runtime = registerCompletionNotifications({ directory, windowManager: { mainWindow: win },
    ipcMain: { handle: (key, fn) => ipcHandlers.set(key, fn), on() {} },
    transport: { call: async () => { calls.push("call"); return { status: "answered" }; },
      send: async (_contact, text) => { messages.push(text); return { success: true, receiptVerified: true }; } },
  });
  runtime.configure({ mode, trigger, contactAlias: "self" });
  ipcHandlers.get("completion-context")({ sender: webContents, senderFrame: webContents.mainFrame }, { away, canSpeak: true });
  const requestId = "voice-relay-integration";
  const mailbox = [];
  const request = { seq: 1, id: "user000001", from: "user", to: "relay", subject: "Synthetic request",
    body: "Synthetic request", client_ref: requestId };
  const reply = { seq: 2, id: "relay000002", from: "relay", to: "user", subject: "Synthetic reply",
    body: "Full synthetic Relay result", kind: "reply", reply_to: request.id };
  if (recovered) {
    mailbox.push(request, reply);
    fs.writeFileSync(path.join(directory, "relay-requests.json"), JSON.stringify({
      [requestId]: { messageIds: [request.id], after: 1, question: null },
    }));
  }
  let target;
  const ipc = fs.readFileSync(path.join(__dirname, "../../src/helpers/ipcHandlers.js"), "utf8");
  vm.runInNewContext(section(ipc, "    this._relayTarget = new RelayTarget({", "    // webContents id ->"), {
    path, app: { getPath: () => directory }, broadcastToWindows,
    RelayTarget: class extends RelayTarget { constructor(options) {
      super({ ...options, read: () => mailbox, send: async () => { mailbox.push(request); return request; } });
      target = this;
    } },
  });
  const replay = (entry) => broadcastToWindows("hands-free-readback-ready", entry);
  handsFreeSession.on("dispatch", replay);
  t.after(() => {
    clearInterval(target.timer);
    runtime.stop();
    handsFreeSession.off("dispatch", replay);
    handsFreeSession.archive = previousArchive;
    windows.length = 0;
    if (previousContacts === undefined) delete process.env.OPENWHISPR_CONTACTS_PATH;
    else process.env.OPENWHISPR_CONTACTS_PATH = previousContacts;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { directory, archive, runtime, target, spoken, emitted, messages, calls,
    async deliver(type = "final") {
      reply.kind = type === "question" ? "question" : "reply";
      if (!recovered) { await target.submit("Synthetic request", requestId); mailbox.push(reply); }
      await target.poll();
    },
  };
}

for (const type of ["final", "question"]) {
  test(`Relay ${type} has one Away Busy delivery owner and remains replayable`, async (t) => {
    const f = fixture(t);
    await f.deliver(type);
    await waitFor(() => f.runtime.status().deliveries[0]?.status === "messaged");
    assert.equal(f.messages.length, 1);
    assert.ok(f.messages[0].includes("Full synthetic Relay result"));
    assert.equal(f.calls.length, 0);
    assert.equal(f.spoken.length, 0, "remoteDelivery must suppress the actual renderer callback");
    assert.equal(f.emitted.find((event) => event.channel === "relay-response-ready").payload.remoteDelivery, true);
    assert.equal(handsFreeSession.items[0].responseType, type);
    assert.equal(f.archive.count, 1);
    await f.target.poll();
    assert.equal(f.messages.length, 1);
    assert.equal(handsFreeSession.items.length, 1);
    handsFreeSession.replay(handsFreeSession.items[0].id);
    assert.equal(f.spoken.length, 1);
    assert.equal(f.messages.length, 1, "explicit replay is not a new remote notification");
  });

  test(`recovered Relay ${type} is silent, durable and explicitly replayable after reload`, async (t) => {
    const f = fixture(t, { recovered: true });
    await f.deliver(type);
    assert.equal(f.spoken.length, 0);
    assert.equal(f.messages.length, 0);
    assert.equal(f.runtime.status().deliveries.length, 0);
    const item = handsFreeSession.items[0];
    assert.equal(item.recovered, true);
    assert.equal(item.responseType, type);
    assert.equal(f.archive.count, 1);
    const restored = new HandsFreeSession({ archive: new ReadbackArchive(f.archive.directory) });
    restored.loadSaved();
    assert.equal(restored.items[0].recovered, true);
    assert.equal(restored.items[0].responseType, type);
    assert.equal(restored.items[0].sourceEventId, "relay:relay000002");
    restored.on("dispatch", (entry) => broadcastToWindows("hands-free-readback-ready", entry));
    restored.replay(restored.items[0].id);
    assert.equal(f.spoken.length, 1);
    assert.equal(f.messages.length, 0);
  });
}

for (const settings of [{ away: false }, { mode: "off" }]) {
  test(`Home/Off preserves ordinary Relay readback (${JSON.stringify(settings)})`, async (t) => {
    const f = fixture(t, settings);
    await f.deliver();
    assert.equal(f.spoken.length, 1);
    assert.equal(f.messages.length, 0);
    assert.equal(f.calls.length, 0);
    assert.equal(f.archive.count, 1);
  });
}

test("Relay project mode defers turn finals while admitting explicit project reports and questions", async (t) => {
  const f = fixture(t, { trigger: "project" });
  await f.deliver();
  assert.equal(f.messages.length, 0);
  assert.equal(f.spoken.length, 0);
  assert.equal(f.archive.count, 1);
  const report = { id: "orchestrator:project:final", text: "Full verified project result" };
  f.runtime.submit(report);
  f.runtime.submit(report);
  broadcastToWindows("relay-response-ready", { text: "Relay asks: Which drawing?", responseType: "question",
    sourceEventId: "relay:question0003", sessionId: "question-session" });
  await waitFor(() => f.runtime.status().deliveries.length === 2 && f.runtime.status().deliveries.every((item) => item.status === "messaged"));
  assert.equal(f.messages.length, 2);
  assert.equal(f.spoken.length, 0);
  assert.equal(f.calls.length, 0);
  assert.equal(f.archive.count, 2);
});
