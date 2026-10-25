const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { wavHeader } = require("./harness/wavFixtures");
const flush = () => new Promise((resolve) => setImmediate(resolve));

function harness() {
  const handlers = new Map(),
    windows = [],
    reads = [];
  let listener,
    unsubscribed = false,
    dashboardOpens = 0;
  const workspaceOpens = [];
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.destroyed = false;
      this.sent = [];
      this.webContents = new EventEmitter();
      this.webContents.mainFrame = {};
      this.webContents.send = (channel, data) => this.sent.push({ channel, data });
      this.webContents.setWindowOpenHandler = (callback) => {
        this.openHandler = callback;
      };
      windows.push(this);
    }
    isDestroyed() {
      return this.destroyed;
    }
    isMinimized() {
      return false;
    }
    show() {
      this.shown = true;
    }
    showInactive() {
      this.shown = true;
    }
    focus() {}
    destroy() {
      this.destroyed = true;
      this.emit("closed");
    }
    async loadFile(file) {
      this.file = file;
    }
  }
  const app = new EventEmitter();
  app.isPackaged = false;
  app.getPath = () => "test-profile";
  const activity = new EventEmitter();
  activity.snapshot = () => ({ sequence: 1, entries: [], selectedSessionId: null });
  activity.selectSession = (id) => {
    activity.selected = id;
  };
  activity.clear = () => {
    activity.cleared = true;
  };
  const claudeActivity = new EventEmitter();
  claudeActivity.snapshot = () => ({
    sequence: 9000,
    entries: [{ text: "Claude progress" }],
    selectedSessionId: "claude-one",
  });
  claudeActivity.selectSession = (id) => {
    claudeActivity.selected = id;
  };
  claudeActivity.clear = () => {
    claudeActivity.cleared = true;
  };
  const settings = { palette: "nyx" };
  const dashboard = new Window({});
  const mocks = {
    "node:path": path,
    "node:fs/promises": {
      stat: async () => ({ size: 44 }),
      readFile: () => new Promise((resolve) => reads.push(resolve)),
    },
    electron: {
      app,
      BrowserWindow: Window,
      ipcMain: {
        handle: (channel, callback) => handlers.set(channel, callback),
        removeHandler: (channel) => handlers.delete(channel),
      },
    },
    "./speechFeedback": {
      onSpeechPlayback: (callback) => {
        listener = callback;
        return () => {
          unsubscribed = true;
        };
      },
    },
    "./debugLogger": { debug() {}, warn() {} },
    "./visualizerSettings": class {
      snapshot() {
        return { ...settings };
      }
      update(patch) {
        Object.assign(settings, patch);
        return this.snapshot();
      }
    },
    "./codexActivity": { codexActivity: activity },
    "./claudeActivity": { claudeActivity },
    "./workspaceDashboards": class {
      open(...args) {
        workspaceOpens.push(args);
        return Promise.resolve({ success: true });
      }
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../../src/helpers/readbackVisualizer.js"), "utf8"),
    {
      module,
      __dirname: path.resolve(__dirname, "../../src/helpers"),
      Buffer,
      require: (id) => {
        assert.ok(mocks[id], id);
        return mocks[id];
      },
    }
  );
  const visualizer = new module.exports({
    controlPanelWindow: dashboard,
    createControlPanelWindow: async () => {
      dashboardOpens++;
    },
  });
  return {
    visualizer,
    handlers,
    windows,
    reads,
    dashboard,
    app,
    activity,
    claudeActivity,
    settings,
    workspaceOpens,
    event: (event) => listener(event),
    get unsubscribed() {
      return unsubscribed;
    },
    get dashboardOpens() {
      return dashboardOpens;
    },
  };
}

test("the visualizer opens one local sandboxed window and rejects foreign IPC and subframes", async () => {
  const h = harness();
  const event = { sender: h.dashboard.webContents, senderFrame: h.dashboard.webContents.mainFrame };
  assert.equal((await h.handlers.get("readback-visualizer-open")({ sender: {} })).success, false);
  assert.equal(
    (await h.handlers.get("readback-visualizer-open")({ ...event, senderFrame: {} })).success,
    false
  );
  await h.handlers.get("readback-visualizer-open")(event);
  await h.visualizer.open();
  assert.equal(h.windows.length, 2);
  const window = h.visualizer.window;
  assert.equal(window.options.webPreferences.sandbox, true);
  assert.equal(window.options.webPreferences.nodeIntegration, false);
  assert.match(window.file, /public[\\/]readback-visualizer[\\/]index.html$/);
  assert.equal(window.openHandler().action, "deny");
  assert.equal(h.handlers.get("readback-visualizer-state")(event), null);
  const own = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  assert.equal(h.handlers.get("readback-visualizer-state")(own).state, "idle");
  await h.handlers.get("readback-visualizer-dashboard")(own);
  assert.equal(h.dashboardOpens, 1);
  window.destroy();
  await h.visualizer.open();
  assert.equal(h.windows.length, 3);
  h.app.emit("before-quit");
  assert.equal(h.unsubscribed, true);
  assert.equal(h.handlers.size, 0);
});

test("workspace dashboard shortcuts accept only the visualizer main frame and exactly one named selector", async () => {
  const h = harness();
  await h.visualizer.open();
  const win = h.visualizer.window;
  const own = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  const handler = h.handlers.get("readback-visualizer-workspace-dashboard");
  assert.equal(typeof handler, "function");
  for (const event of [{ sender: h.dashboard.webContents }, { ...own, senderFrame: {} }]) {
    assert.equal((await handler(event, "brain")).success, false);
  }
  assert.equal((await handler(own)).success, false);
  assert.equal((await handler(own, "brain", "https://example.com")).success, false);
  assert.deepEqual(h.workspaceOpens, []);
  assert.equal((await handler(own, "brain")).success, true);
  assert.deepEqual(
    h.workspaceOpens.map((args) => Array.from(args)),
    [["brain"]]
  );
  h.app.emit("before-quit");
  assert.equal(h.handlers.has("readback-visualizer-workspace-dashboard"), false);
});

test("Claude activity has its own guarded IPC, sequence and lifetime without touching Codex or playback", async () => {
  const h = harness();
  await h.visualizer.open();
  const win = h.visualizer.window;
  const own = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  for (const event of [{ sender: h.dashboard.webContents }, { ...own, senderFrame: {} }]) {
    for (const action of ["state", "select", "clear"])
      assert.equal(
        h.handlers.get(`readback-visualizer-claude-activity-${action}`)(event, "foreign"),
        null
      );
  }
  assert.equal(h.handlers.get("readback-visualizer-claude-activity-state")(own).sequence, 9000);
  h.handlers.get("readback-visualizer-claude-activity-select")(own, "claude-two");
  h.handlers.get("readback-visualizer-claude-activity-clear")(own);
  assert.equal(h.claudeActivity.selected, "claude-two");
  assert.equal(h.claudeActivity.cleared, true);
  assert.equal(h.activity.selected, undefined);
  assert.equal(h.activity.cleared, undefined);
  h.claudeActivity.emit("changed", h.claudeActivity.snapshot());
  assert.equal(win.sent.at(-1).channel, "readback-visualizer-claude-activity");
  h.activity.emit("changed", h.activity.snapshot());
  assert.equal(win.sent.at(-1).channel, "readback-visualizer-activity");
  assert.equal(h.visualizer.snapshot().state, "idle");
  win.webContents.send = () => {
    throw new Error("webContents destroyed");
  };
  assert.doesNotThrow(() => h.claudeActivity.emit("changed", h.claudeActivity.snapshot()));
  h.visualizer.dispose();
  assert.equal(h.claudeActivity.listenerCount("changed"), 0);
  assert.equal(h.activity.listenerCount("changed"), 0);
  assert.equal(h.handlers.size, 0);
});

test("settings and silent activity IPC accept only the visualizer main frame and clean up subscriptions", async () => {
  const h = harness();
  await h.visualizer.open();
  const window = h.visualizer.window;
  const own = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  const foreign = {
    sender: h.dashboard.webContents,
    senderFrame: h.dashboard.webContents.mainFrame,
  };
  for (const event of [foreign, { ...own, senderFrame: {} }]) {
    assert.equal(h.handlers.get("readback-visualizer-settings")(event), null);
    assert.equal(
      h.handlers.get("readback-visualizer-save-settings")(event, { palette: "aurelia" }).success,
      false
    );
    assert.equal(h.handlers.get("readback-visualizer-activity-state")(event), null);
    assert.equal(h.handlers.get("readback-visualizer-activity-select")(event, "wrong"), null);
    assert.equal(h.handlers.get("readback-visualizer-activity-clear")(event), null);
  }
  assert.equal(h.settings.palette, "nyx");
  assert.equal(h.activity.selected, undefined);
  assert.equal(h.activity.cleared, undefined);
  assert.equal(
    h.handlers.get("readback-visualizer-save-settings")(own, { palette: "aurelia" }).success,
    true
  );
  assert.equal(h.handlers.get("readback-visualizer-settings")(own).palette, "aurelia");
  h.handlers.get("readback-visualizer-activity-select")(own, "session-one");
  assert.equal(h.activity.selected, "session-one");
  h.activity.emit("changed", { sequence: 2, entries: [{ text: "Public progress" }] });
  assert.equal(window.sent.at(-1).channel, "readback-visualizer-activity");
  assert.equal(h.visualizer.snapshot().state, "idle");
  window.webContents.send = () => {
    throw new Error("webContents destroyed");
  };
  assert.doesNotThrow(() => h.activity.emit("changed", { sequence: 3, entries: [] }));
  h.visualizer.dispose();
  assert.equal(h.activity.listenerCount("changed"), 0);
  assert.equal(h.handlers.size, 0);
});

test("a late WAV read cannot revive cancelled speech or replace a newer clip", async () => {
  const h = harness();
  h.event({ type: "ready", id: 1, wavPath: "one.wav", durationMs: 1000, text: "One" });
  h.event({ type: "playing", id: 1, startedAt: 1000 });
  await flush();
  h.event({ type: "reset" });
  h.reads[0](wavHeader());
  await flush();
  assert.equal(h.visualizer.snapshot().state, "idle");
  h.event({ type: "ready", id: 2, wavPath: "two.wav", durationMs: 1000, text: "Two" });
  h.event({ type: "playing", id: 2, startedAt: 2000 });
  await flush();
  h.event({ type: "ready", id: 3, wavPath: "three.wav", durationMs: 1000, text: "Three" });
  h.event({ type: "playing", id: 3, startedAt: 3000 });
  await flush();
  h.reads[2](wavHeader());
  await flush();
  h.reads[1](wavHeader());
  h.event({ type: "ended", id: 2 });
  await flush();
  assert.equal(h.visualizer.snapshot().id, 3);
  assert.equal(h.visualizer.snapshot().startedAt, 3000);
  h.event({ type: "ended", id: 3 });
  assert.equal(h.visualizer.snapshot().state, "idle");
  h.visualizer.dispose();
});

test("reopening during helper playback retains its role, audio, and original start time", async () => {
  const h = harness();
  await h.visualizer.open();
  const originalWindow = h.visualizer.window;
  const ready = {
    type: "ready",
    id: 7,
    wavPath: "seven.wav",
    durationMs: 6000,
    text: "Seven",
    speakerRole: "helper",
  };
  h.event(ready);
  ready.speakerRole = "main";
  await flush();
  h.reads[0](wavHeader());
  await flush();
  assert.equal(h.visualizer.snapshot().state, "idle");
  h.event({ type: "playing", id: 7, startedAt: 5000 });
  assert.equal(originalWindow.sent.at(-1).data.speakerRole, "helper");
  originalWindow.destroy();
  await h.visualizer.open();
  const window = h.visualizer.window;
  assert.notEqual(window, originalWindow);
  const packet = h.handlers.get("readback-visualizer-state")({
    sender: window.webContents,
    senderFrame: window.webContents.mainFrame,
  });
  assert.equal(packet.state, "playing");
  assert.equal(packet.speakerRole, "helper");
  assert.equal(packet.startedAt, 5000);
  assert.equal(packet.audio.toString("ascii", 0, 4), "RIFF");
  h.visualizer.dispose();
});

test("visualizer playback defaults absent or invalid speaker roles to main", async () => {
  for (const speakerRole of [undefined, null, "unknown", 1, { role: "helper" }]) {
    const h = harness();
    h.event({
      type: "ready",
      id: 1,
      wavPath: "main.wav",
      durationMs: 1000,
      text: "Main",
      speakerRole,
    });
    await flush();
    h.reads[0](wavHeader());
    await flush();
    h.event({ type: "playing", id: 1, startedAt: 1000, speakerRole: "helper" });
    assert.equal(h.visualizer.snapshot().speakerRole, "main");
    h.visualizer.dispose();
  }
});

test("helper visualizer snapshots retain stable identities while main and unsafe fields remain isolated", async () => {
  const h = harness();
  const first = {
    type: "ready", id: 1, wavPath: "one.wav", durationMs: 1000, text: "First report",
    speakerRole: "helper", speakerId: `helper:${"a".repeat(64)}`, speakerName: "Echo", speakerKind: "codex", helperSessionId: "private-session-id",
  };
  h.event(first);
  first.speakerId = `helper:${"b".repeat(64)}`;
  first.speakerName = "Changed outside";
  await flush(); h.reads[0](wavHeader()); await flush();
  h.event({ type: "playing", id: 1, startedAt: 1000 });
  const packet = h.visualizer.snapshot();
  assert.equal(packet.speakerId, `helper:${"a".repeat(64)}`);
  assert.equal(packet.speakerName, "Echo");
  assert.equal(packet.speakerKind, "codex");
  assert.equal(Object.hasOwn(packet, "helperSessionId"), false);

  h.event({ ...first, id: 2, speakerRole: "main", speakerName: "Spoofed helper" });
  await flush(); h.reads[1](wavHeader()); await flush();
  h.event({ type: "playing", id: 2, startedAt: 2000 });
  for (const key of ["speakerId", "speakerName", "speakerKind"])
    assert.equal(Object.hasOwn(h.visualizer.snapshot(), key), false, key);

  h.event({ ...first, id: 3, speakerId: "arbitrary", speakerName: "x".repeat(81), speakerKind: "unsafe kind" });
  await flush(); h.reads[2](wavHeader()); await flush();
  h.event({ type: "playing", id: 3, startedAt: 3000 });
  const invalid = h.visualizer.snapshot();
  assert.equal(invalid.speakerId, "helper:unknown");
  assert.equal(invalid.speakerName, undefined);
  assert.equal(invalid.speakerKind, undefined);
  h.visualizer.dispose();
});
