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
  listeners.get("hands-free-pipeline")({ sender }, { stage: "idle" });
  const call = (name, ...args) => handlers.get(name)({ sender }, ...args);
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
  call("hands-free-action", { type: "select", id: one.conversationId });
  assert.equal(call("hands-free-can-read", one), true);
  assert.equal(call("hands-free-can-read", two), false);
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
