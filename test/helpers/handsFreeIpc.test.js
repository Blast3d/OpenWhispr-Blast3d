const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const {
  registerHandsFreeIpc,
  reconcileDiscordReadback,
} = require("../../src/helpers/handsFreeIpc");
const { handsFreeSession: session } = require("../../src/helpers/handsFreeSession");
const { resolveApprovedContact } = require("../../src/helpers/approvedContacts");

test("IPC scopes playback to dictation, enforces the current contact, and keeps reads independent of sends", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-hands-free-ipc-"));
  const file = path.join(dir, "contacts.local.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      contacts: [
        {
          alias: "friend",
          aliases: ["buddy"],
          discord: { userId: "123456789012345678", displayName: "Friend" },
        },
      ],
    })
  );
  const env = {
    OPENWHISPR_CONTACTS_PATH: file,
    OPENWHISPR_AUTO_SUBMIT_VSCODE: "true",
    OPENWHISPR_AUTO_SUBMIT_TARGET_EXES: "Discord.exe",
    OPENWHISPR_AUTO_SUBMIT_TARGET_MODE: "",
    OPENWHISPR_DISCORD_CONTACT_ALIAS: "friend",
  };
  const old = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    session.removeAllListeners();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const handlers = new Map();
  const listeners = new Map();
  const events = [];
  const sender = new EventEmitter();
  sender.mainFrame = {};
  const senderEvent = { sender, senderFrame: sender.mainFrame };
  const windowManager = { mainWindow: null };
  registerHandsFreeIpc({
    ipcMain: {
      handle: (name, fn) => handlers.set(name, fn),
      on: (name, fn) => listeners.set(name, fn),
    },
    windowManager,
    broadcast: (channel, payload) => events.push({ channel, payload }),
    stopSpeech() {},
  });
  // Real startup installs IPC before creating the dictation window.
  windowManager.mainWindow = { isDestroyed: () => false, webContents: sender };
  listeners.get("hands-free-pipeline")(senderEvent, { stage: "idle" });
  const call = (name, ...args) => handlers.get(name)(senderEvent, ...args);
  const initial = call("hands-free-state");
  assert.equal(
    call("hands-free-state", { version: initial.version, targetKey: initial.targetKey }),
    null
  );
  process.env.OPENWHISPR_DISCORD_CONTACT_ALIAS = "changed";
  assert.notEqual(
    call("hands-free-state", { version: initial.version, targetKey: initial.targetKey }),
    null
  );
  process.env.OPENWHISPR_DISCORD_CONTACT_ALIAS = "friend";
  const one = session.receive("codex", { sessionId: "one", text: "One" });
  const two = session.receive("codex", { sessionId: "two", text: "Two" });
  for (const event of [
    { sender: {}, senderFrame: sender.mainFrame },
    { sender, senderFrame: {} },
    { sender, senderFrame: null },
  ]) {
    assert.throws(() => handlers.get("hands-free-state")(event), /Unauthorized/);
    assert.throws(
      () => handlers.get("hands-free-action")(event, { type: "skip", id: one.id }),
      /Unauthorized/
    );
    assert.throws(() => handlers.get("approved-contacts-read")(event), /Unauthorized/);
    assert.throws(
      () => handlers.get("approved-contacts-save")(event, { contacts: [] }),
      /Unauthorized/
    );
    assert.equal(handlers.get("hands-free-can-read")(event, one), false);
    listeners.get("hands-free-readback-state")(event, one, "read");
    listeners.get("hands-free-pipeline")(event, { stage: "sending" });
    assert.equal(session.find(one).status, "pending");
    assert.equal(session.snapshot().pipeline.stage, "idle");
  }
  const panelSender = new EventEmitter();
  panelSender.mainFrame = {};
  windowManager.controlPanelWindow = { isDestroyed: () => false, webContents: panelSender };
  const panelEvent = { sender: panelSender, senderFrame: panelSender.mainFrame };
  assert.ok(handlers.get("hands-free-state")(panelEvent));
  assert.equal(handlers.get("approved-contacts-read")(panelEvent).contacts.length, 1);
  assert.equal(handlers.get("hands-free-can-read")(panelEvent, one), false);
  call("hands-free-action", { type: "select", id: one.conversationId });
  assert.equal(call("hands-free-can-read", one), true);
  assert.equal(call("hands-free-can-read", two), false);
  const voice = { away: true, canSpeak: true, mode: "call", trigger: "project" };
  const release = require("../../src/helpers/awayReadback").bindReadbackContext(() => voice);
  t.after(release);
  const queued = { ...one, awayReadback: true };
  assert.equal(call("hands-free-can-read", queued), true);
  voice.away = false;
  assert.equal(call("hands-free-can-read", queued), false, "the profile changed before playback");
  assert.equal(call("hands-free-can-read", one), true, "ordinary inbox playback stays available");
  voice.away = true;
  voice.mode = "message";
  assert.equal(call("hands-free-can-read", queued), false, "Busy cancels queued Away speech");
  release();
  assert.equal(call("hands-free-can-read", queued), false, "a disposed context cannot speak");
  assert.equal(process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES, "Discord.exe");
  assert.equal(handlers.get("hands-free-can-read")({ sender: {} }, one), false);
  listeners.get("hands-free-pipeline")({ sender: {} }, { stage: "sending" });
  assert.equal(session.snapshot().pipeline.stage, "idle");
  const dm = session.receive("discord", {
    text: "Hello",
    contactAlias: "friend",
    contactUserId: "123456789012345678",
  });
  assert.equal(call("hands-free-can-read", dm), true);
  const reusedAlias = session.receive("discord", {
    text: "Old identity",
    contactAlias: "friend",
    contactUserId: "999999999999999999",
  });
  assert.equal(call("hands-free-can-read", reusedAlias), false);
  const stranger = session.receive("discord", { text: "Wrong person", contactAlias: "stranger" });
  assert.equal(call("hands-free-can-read", stranger), false);
  assert.equal(resolveApprovedContact("buddy", "discord").alias, "friend");
  const doc = call("approved-contacts-read");
  doc.contacts[0].readbackEnabled = false;
  call("approved-contacts-save", doc);
  assert.equal(call("hands-free-can-read", dm), false);
  assert.ok(
    events.some(
      (event) => event.channel === "hands-free-readback-cancel" && event.payload.id === dm.id
    )
  );
  doc.revision = call("approved-contacts-read").revision;
  doc.contacts[0].readbackEnabled = true;
  call("approved-contacts-save", doc);
  const newDm = session.receive("discord", {
    text: "New hello",
    contactAlias: "friend",
    contactUserId: "123456789012345678",
  });
  process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES = "Code.exe";
  reconcileDiscordReadback();
  assert.equal(session.canRead(newDm), false);
  sender.emit("did-start-loading");
  assert.equal(session.canRead(one), false);
});

test("helper toggle is app-scoped, gates actual stored roles, and cancels helpers independently", async (t) => {
  session.removeAllListeners();
  session.items = [];
  session.conversations.clear();
  session.selectedConversation = "all";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-helper-ipc-"));
  const env = {
    OPENWHISPR_HELPER_READBACK_ENABLED: "false",
    OPENWHISPR_PIPER_PATH: path.join(dir, "piper.exe"),
    OPENWHISPR_PIPER_VOICE: path.join(dir, "main.onnx"),
    OPENWHISPR_HELPER_PIPER_VOICE: path.join(dir, "helper.onnx"),
  };
  const old = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  for (const file of [env.OPENWHISPR_PIPER_PATH, env.OPENWHISPR_HELPER_PIPER_VOICE, `${env.OPENWHISPR_HELPER_PIPER_VOICE}.json`]) fs.writeFileSync(file, "fixture");
  t.after(() => {
    session.removeAllListeners();
    session.items = [];
    session.conversations.clear();
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const sender = new EventEmitter();
  sender.mainFrame = {};
  const event = { sender, senderFrame: sender.mainFrame };
  const handlers = new Map();
  const emitted = [];
  const persisted = [];
  registerHandsFreeIpc({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), on() {} },
    windowManager: { mainWindow: { isDestroyed: () => false, webContents: sender } },
    broadcast: (channel, payload) => emitted.push({ channel, payload }),
    stopSpeech() {},
    persistHelperReadbackEnabled: async (enabled) => {
      persisted.push(enabled);
      process.env.OPENWHISPR_HELPER_READBACK_ENABLED = String(enabled);
    },
  });
  const call = (name, ...args) => handlers.get(name)(event, ...args);
  const helper = session.receive("codex", { text: "Echo: Checks passed.", sessionId: "parent", speakerRole: "helper", speakerName: "Echo", helperSessionId: "child" });
  const main = session.receive("codex", { text: "Main response.", sessionId: "parent" });
  assert.ok(helper);
  assert.equal(call("hands-free-can-read", { ...helper, speakerRole: undefined }), false, "role comes from the stored item, not the caller");
  assert.equal(call("hands-free-can-read", { ...main, speakerRole: "helper" }), true);
  await assert.rejects(handlers.get("helper-readback-set-enabled")({ sender: {}, senderFrame: {} }, true), /Unauthorized/);
  assert.deepEqual(persisted, []);
  assert.equal((await call("helper-readback-set-enabled", true)).enabled, true);
  assert.equal(call("hands-free-can-read", helper), true);
  session.ack(helper, "reading");
  session.ack(main, "queued");
  await call("helper-readback-set-enabled", false);
  assert.equal(session.find(helper).status, "skipped");
  assert.equal(session.find(main).status, "queued");
  assert.equal(call("hands-free-can-read", main), true);
  assert.equal(emitted.filter((e) => e.channel === "hands-free-readback-cancel").length, 1);
  assert.deepEqual(persisted, [true, false]);
  const replay = session.replay(helper.id);
  assert.equal(call("hands-free-can-read", replay), false, "explicit replay also respects helper-off");
});
