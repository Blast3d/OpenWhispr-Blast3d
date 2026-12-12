const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const handlersModulePath = require.resolve("../../src/helpers/ipcHandlers");
const originalLoad = Module._load;
const handlers = new Map();
let userDataPath = os.tmpdir();

const electronStub = {
  app: {
    getPath: () => userDataPath,
    getName: () => "test",
    getVersion: () => "0.0.0",
    isPackaged: false,
    on: () => {},
  },
  ipcMain: {
    handle: (channel, fn) => handlers.set(channel, fn),
    on: () => {},
    removeHandler: () => {},
  },
  BrowserWindow: class BrowserWindow {
    static getAllWindows() {
      return [];
    }
    static fromWebContents() {
      return null;
    }
  },
  shell: {},
  dialog: {},
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 0, height: 0 } }) },
  systemPreferences: { getMediaAccessStatus: () => "granted" },
  session: { fromPartition: () => ({}) },
  clipboard: {},
  nativeImage: {},
  globalShortcut: {},
  utilityProcess: {},
  MessageChannelMain: class {},
};

Module._load = function loadWithElectronStub(request, parent, isMain) {
  if (request === "electron") return electronStub;
  if (request === "./windowBroadcast" && parent?.filename === handlersModulePath) {
    return { broadcastToWindows: () => {} };
  }
  return originalLoad.call(this, request, parent, isMain);
};

function anything() {
  return new Proxy(function () {}, {
    get: (target, property) => {
      if (property === Symbol.toPrimitive || property === "toString") return () => "";
      if (property === "then") return undefined;
      return anything();
    },
    apply: () => anything(),
  });
}

function loadPasteHandler(clipboardManager) {
  handlers.clear();
  delete require.cache[handlersModulePath];
  const IPCHandlers = require(handlersModulePath);
  const Ctor = IPCHandlers.default || IPCHandlers;
  const context = new Proxy(
    {
      sessionId: "test-session",
      clipboardManager,
      windowManager: { mainWindow: null, isOnboardingDemoActive: () => false },
      selectionManager: { getWinTargetHwnd: async () => "A1" },
      textEditMonitor: { lastTargetPid: null },
      _outboundSubmissionGuard:
        new (require("../../src/helpers/outboundSubmissionGuard").OutboundSubmissionGuard)(),
    },
    { get: (target, property) => (property in target ? target[property] : anything()) }
  );
  Ctor.prototype.setupHandlers.call(context);
  const handler = handlers.get("paste-text");
  assert.ok(handler, "paste-text handler must be registered");
  return handler;
}

function saveEnv() {
  const keys = [
    "OPENWHISPR_CONTACTS_PATH",
    "OPENWHISPR_AUTO_SUBMIT_VSCODE",
    "OPENWHISPR_AUTO_SUBMIT_TARGET_EXES",
    "OPENWHISPR_AUTO_SUBMIT_TARGET_MODE",
    "OPENWHISPR_AUTO_SUBMIT_TARGET_LAUNCH",
    "OPENWHISPR_DISCORD_CONTACT_ALIAS",
    "OPENWHISPR_DISCORD_CONTACT_NAME",
  ];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

function usePlatform(t, platform) {
  const descriptor = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...descriptor, value: platform });
  t.after(() => Object.defineProperty(process, "platform", descriptor));
}

function useApprovedContact(t, alias = "dax") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-pinned-discord-"));
  const restoreEnv = saveEnv();
  t.after(() => {
    restoreEnv();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  userDataPath = dir;
  const contactsPath = path.join(dir, "contacts.local.json");
  fs.writeFileSync(
    contactsPath,
    JSON.stringify({
      contacts: [
        {
          alias,
          discord: {
            userId: "123456789012345678",
            channelId: "234567890123456789",
            displayName: "Dax",
          },
        },
      ],
    })
  );
  process.env.OPENWHISPR_CONTACTS_PATH = contactsPath;
}

test("Clanker switch to Preacher opens only the approved Windows Discord DM", async (t) => {
  usePlatform(t, "win32");
  useApprovedContact(t, "preacher");
  const opened = [];
  const pasteHandler = loadPasteHandler({
    openWindowsDiscordContact: async contact => {
      opened.push([contact.alias, contact.channelId]);
      return { success: true, method: "protocol-channel" };
    },
    pasteText: () => assert.fail("selection must never type or send"),
  });
  const { resolveSpokenTranscriptCommand } = await import("../../src/helpers/spokenCommands.js");
  const parsed = resolveSpokenTranscriptCommand("Clanker, switch to Preacher.");
  assert.equal(parsed.commandText, "switch to preacher");
  assert.equal(parsed.body, "");
  const selected = await pasteHandler({ sender: {} }, "Clanker " + parsed.commandText, {
    spokenCommandOnly: true,
  });
  assert.equal(selected.contactSelected, true);
  assert.equal(process.env.OPENWHISPR_DISCORD_CONTACT_ALIAS, "preacher");
  assert.deepEqual(opened, [["preacher", "234567890123456789"]]);
});

test("approved Windows contact pins Discord, routes each message to that DM, and rejects duplicate delivery", async (t) => {
  usePlatform(t, "win32");
  useApprovedContact(t);

  const calls = { opened: [], pasted: [] };
  const pasteHandler = loadPasteHandler({
    openWindowsDiscordContact: async (contact) => {
      calls.opened.push(contact.alias);
      return { success: true, method: "protocol-channel" };
    },
    resolveWindowsConfiguredAutoSubmitTargetWindow: async () => "D1",
    pasteText: async (text, options) => {
      calls.pasted.push({ text, options });
      return { restoreComplete: Promise.resolve() };
    },
  });

  const selected = await pasteHandler({ sender: {} }, "Clanker message dax", {
    spokenCommandOnly: true,
  });
  assert.equal(selected.success, true);
  assert.equal(selected.contactSelected, true);
  assert.equal(process.env.OPENWHISPR_DISCORD_CONTACT_ALIAS, "dax");
  assert.equal(calls.opened.length, 1);
  assert.equal(calls.pasted.length, 0, "selection-only command must not send a message");

  const sent = await pasteHandler({ sender: {} }, "Are you free tonight?", {
    autoSubmitRequestId: "dictation-1",
  });
  assert.equal(sent.success, true);
  assert.equal(calls.opened.length, 2, "each message reopens the pinned approved DM");
  assert.equal(calls.pasted.length, 1);
  assert.match(calls.pasted[0].text, /^Are you free tonight/);

  const duplicate = await pasteHandler({ sender: {} }, "Are you free tonight?", {
    autoSubmitRequestId: "dictation-1",
  });
  assert.equal(duplicate.success, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(calls.opened.length, 2);
  assert.equal(calls.pasted.length, 1, "duplicate output must not reach Discord");
});

test("approved Discord contact selection is blocked on Linux without opening or pasting", async (t) => {
  usePlatform(t, "linux");
  useApprovedContact(t);
  delete process.env.OPENWHISPR_DISCORD_CONTACT_ALIAS;
  delete process.env.OPENWHISPR_DISCORD_CONTACT_NAME;
  const calls = { opened: 0, pasted: 0 };
  const pasteHandler = loadPasteHandler({
    openWindowsDiscordContact: async () => {
      calls.opened++;
      return { success: true };
    },
    pasteText: async () => {
      calls.pasted++;
      return { restoreComplete: Promise.resolve() };
    },
  });

  const selected = await pasteHandler({ sender: {} }, "Clanker message dax", {
    spokenCommandOnly: true,
  });
  assert.equal(selected.blocked, true);
  assert.equal(selected.autoSubmitCommand, false);
  assert.equal(selected.contactSelected, undefined);
  assert.equal(selected.message, "Couldn't open dax in Discord.");
  assert.equal(process.env.OPENWHISPR_DISCORD_CONTACT_ALIAS, undefined);
  assert.equal(process.env.OPENWHISPR_DISCORD_CONTACT_NAME, undefined);
  assert.deepEqual(calls, { opened: 0, pasted: 0 });
});

test.after(() => {
  Module._load = originalLoad;
  delete require.cache[handlersModulePath];
});
