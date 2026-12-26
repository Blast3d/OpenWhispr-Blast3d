const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { randomUUID } = require("node:crypto");
const { createDesktopVoiceCapture } = require("../../src/helpers/desktopVoiceCapture");
const { registerHandsFreeIpc } = require("../../src/helpers/handsFreeIpc");
const { handsFreeSession } = require("../../src/helpers/handsFreeSession");
const { voiceCommandSections } = require("../../src/helpers/voiceCommandCatalog");
const { createDesktopVoice } = require("../../src/helpers/desktopVoice");

function harness(t) {
  const effects = [];
  const handlers = new Map();
  function createWindow() {
    const sender = new EventEmitter();
    sender.mainFrame = {};
    return { webContents: sender, isDestroyed: () => false };
  }
  const main = createWindow();
  const panel = createWindow();
  let event;
  const select = (win, sub = false) => {
    event = { sender: win.webContents, senderFrame: sub ? {} : win.webContents.mainFrame };
  };
  const controls = ["Options", "General", "Search"].map((label, i) => ({ label, id: String(i) }));
  const desktopVoice = createDesktopVoice({
    worker: {
      async start() {},
      stop() {},
      async request(op) {
        if (op.kind === "inspect") return { ok: true, window: "A", controls };
        effects.push([op.verb, op.id, op.text]);
        return { ok: true };
      },
    },
    overlay: {
      async show(_controls, id, status) {
        if (status !== "preview") effects.push([status, id]);
        return true;
      },
      hide() {},
      destroy() {},
    },
  });
  registerHandsFreeIpc({
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), on() {} },
    windowManager: { mainWindow: main, controlPanelWindow: panel },
    desktopVoice,
    broadcast() {},
    stopSpeech() {},
  });
  t.after(() => {
    desktopVoice.destroy();
    handsFreeSession.removeAllListeners();
  });
  const world = {};
  vm.runInNewContext(fs.readFileSync(require.resolve("../../preload"), "utf8"), {
    require(id) {
      assert.equal(id, "electron");
      return {
        contextBridge: {
          exposeInMainWorld: (key, value) => {
            world[key] = value;
          },
        },
        ipcRenderer: {
          on() {},
          async invoke(name, ...args) {
            return handlers.get(name)(event, ...args);
          },
        },
      };
    },
  });
  const api = world.electronAPI;
  const capture = createDesktopVoiceCapture({
    commandsEnabled: () => true,
    allowed: () => true,
    send: api.desktopVoice,
  });
  return { capture, api, main, panel, select, effects };
}

test("the control panel can opt in, only the main dictation frame can act, reload disarms", async (t) => {
  const { api, main, panel, select, effects } = harness(t);
  const issue = () =>
    api.desktopVoice({ kind: "execute", body: "click General", captureId: randomUUID() });
  select(main);
  assert.equal((await issue()).error, "disabled");
  await assert.rejects(api.setDesktopVoiceEnabled(true));
  select(panel, true);
  await assert.rejects(api.setDesktopVoiceEnabled(true));
  select(panel);
  await assert.rejects(api.setDesktopVoiceEnabled("yes"));
  await api.setDesktopVoiceEnabled(true);
  assert.equal((await api.getHandsFreeState()).desktopVoice.enabled, true);
  await assert.rejects(issue());
  select(main, true);
  await assert.rejects(issue());
  select(main);
  assert.equal((await issue()).ok, true);
  main.webContents.emit("did-start-loading");
  assert.equal((await issue()).error, "disabled");
  assert.deepEqual(effects, [["click", "1", ""]]);
});

test("estimated speech timing includes endpointing, resets between captures and cannot affect the action", async (t) => {
  const { capture, api, main, panel, select, effects } = harness(t);
  select(panel);
  await api.setDesktopVoiceEnabled(true);
  select(main);
  const rawText = "Clanker desktop click Options";
  for (const timed of [true, false]) {
    capture.begin(randomUUID());
    if (timed) capture.markSpeechEnd(performance.now() - 800);
    assert.ok((await capture.finish({ success: true, rawText })).ok);
    const { desktopVoice } = await api.getHandsFreeState();
    assert.ok(desktopVoice.elapsedMs >= 0);
    if (timed) assert.ok(desktopVoice.speechToResultMs >= 800 + desktopVoice.elapsedMs);
    else assert.equal(desktopVoice.speechToResultMs, undefined);
  }
  assert.equal(effects.length, 2);
});

test("the live Clicker mishearing may display badges but cannot activate one", async (t) => {
  const { capture, api, main, panel, select, effects } = harness(t);
  select(panel);
  await api.setDesktopVoiceEnabled(true);
  select(main);
  const rawText = "Clicker desktop, show controls.";
  capture.begin(randomUUID());
  capture.preview("Clicker desktop");
  capture.preview(rawText);
  assert.deepEqual(effects, []);
  assert.ok((await capture.finish({ rawText, success: true })).ok);
  assert.deepEqual(effects, [["controls", null]]);
  capture.begin(randomUUID());
  const result = await capture.finish({
    rawText: "Clicker desktop click number one.",
    text: "Clanker desktop click number one.",
    success: true,
  });
  assert.equal(result.ok, false);
  assert.deepEqual(effects, [["controls", null]]);
});

test("every desktop example reaches its intended effect through the real capture, preload and main handlers", async (t) => {
  const { capture, api, main, panel, select, effects } = harness(t);
  select(panel);
  await api.setDesktopVoiceEnabled(true);
  select(main);
  const expected = [
    [["controls", null]],
    [["click", "1", ""]],
    [["point", "0"]],
    [["focus", "2", ""]],
    [["type", "2", "hello"]],
    [["scrollDown", "", ""]],
    [],
    [],
  ];
  const examples = voiceCommandSections(null).find(([name]) => name === "Desktop control")[2];
  assert.equal(examples.length, expected.length);
  for (const [index, [rawText]] of examples.entries()) {
    capture.begin(randomUUID());
    capture.preview(rawText);
    assert.deepEqual(effects, []);
    const result = await capture.finish({ rawText, text: rawText, success: true });
    assert.equal(result.ok, true, rawText + " " + result.message);
    assert.deepEqual(effects.splice(0), expected[index], rawText);
  }
});
