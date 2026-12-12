const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { wavHeader } = require("./harness/wavFixtures");
const flush = () => new Promise((resolve) => setImmediate(resolve));

function harness({ savedWindowState = null, workAreas = [] } = {}) {
  const handlers = new Map(),
    windows = [],
    reads = [];
  const windowSaves = [];
  const timers = new Map();
  let nextTimer = 0;
  let listener,
    unsubscribed = false,
    dashboardOpens = 0;
  const workspaceOpens = [];
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.normalBounds = {
        x: options.x ?? 20,
        y: options.y ?? 30,
        width: options.width,
        height: options.height,
      };
      this.maximized = false;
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
    isMaximized() {
      return this.maximized;
    }
    getNormalBounds() {
      return { ...this.normalBounds };
    }
    maximize() {
      this.maximized = true;
      this.emit("maximize");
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
  const agentFeeds = Object.fromEntries(
    ["antigravity", "grok"].map((name) => {
      const feed = new EventEmitter();
      feed.snapshot = () => ({ sequence: 2, entries: [], selectedSessionId: null });
      feed.selectSession = (id) => {
        feed.selected = id;
      };
      feed.clear = () => {
        feed.cleared = true;
      };
      return [name, feed];
    })
  );
  const dashboard = new Window({});
  const mocks = {
    "node:path": path,
    "node:events": { EventEmitter },
    "node:fs/promises": {
      stat: async () => ({ size: 44 }),
      readFile: () => new Promise((resolve) => reads.push(resolve)),
    },
    electron: {
      app,
      BrowserWindow: Window,
      screen: { getAllDisplays: () => workAreas.map((workArea) => ({ workArea })) },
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
    "./spotifySpectrum": class extends EventEmitter {
      configure({ spotify, spotifyTarget }) {
        this.enabled = spotify !== false;
        this.target = spotifyTarget;
      }
      setEnabled(enabled) { this.enabled = enabled; }
      watch(view, active) { this.view = active ? view : null; }
    },
    "./visualizerSettings": class {
      snapshot() {
        return { ...settings };
      }
      update(patch) {
        Object.assign(settings, patch);
        return this.snapshot();
      }
    },
    "./visualizerWindowState": {
      fitBounds: require("../../src/helpers/visualizerWindowState").fitBounds,
      VisualizerWindowState: class {
        load() {
          return savedWindowState;
        }
        save(state) {
          savedWindowState = JSON.parse(JSON.stringify(state));
          windowSaves.push(savedWindowState);
          return true;
        }
      },
    },
    "./codexActivity": { codexActivity: activity },
    "./claudeActivity": { claudeActivity },
    "./antigravityActivity": { antigravityActivity: agentFeeds.antigravity },
    "./grokActivity": { grokActivity: agentFeeds.grok },
    "./workspaceDashboards": class {
      open(...args) {
        workspaceOpens.push(args);
        return Promise.resolve({ success: true });
      }
    },
    "./teamMixBridge": class {
      get(runId) {
        return Promise.resolve({ success: true, mix: { scope: runId ? "run" : "global" } });
      }
      runs() {
        return Promise.resolve({ success: true, runs: [] });
      }
      save() {
        return Promise.resolve({ success: true, mix: { scope: "global" } });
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
      setTimeout: (callback, delay) => {
        const id = ++nextTimer;
        timers.set(id, { callback, delay });
        return id;
      },
      clearTimeout: (id) => timers.delete(id),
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
    agentFeeds,
    settings,
    workspaceOpens,
    timers,
    windowSaves,
    runTimers: () => {
      for (const [id, { callback }] of [...timers]) {
        timers.delete(id);
        callback();
      }
    },
    event: (event) => listener(event),
    get unsubscribed() {
      return unsubscribed;
    },
    get dashboardOpens() {
      return dashboardOpens;
    },
  };
}

test("visualizer restores a saved secondary-display window and its maximized state", async () => {
  const h = harness({
    savedWindowState: { x: -1500, y: 200, width: 800, height: 600, maximized: true },
    workAreas: [{ x: -1920, y: 0, width: 1920, height: 1080 }],
  });
  assert.equal((await h.visualizer.open({ focus: false })).success, true);
  const window = h.visualizer.window;
  assert.equal(window.options.x, -1500);
  assert.equal(window.options.y, 200);
  assert.equal(window.options.width, 800);
  assert.equal(window.options.height, 600);
  assert.equal(window.maximized, true);
  h.runTimers();
  assert.deepEqual(h.windowSaves, [{ x: -1500, y: 200, width: 800, height: 600, maximized: true }]);
  h.visualizer.dispose();
});

test("visualizer recenters when its saved monitor is removed", async () => {
  const h = harness({
    savedWindowState: { x: -1500, y: 200, width: 800, height: 600, maximized: false },
    workAreas: [{ x: 0, y: 0, width: 1920, height: 1080 }],
  });
  await h.visualizer.open();
  assert.equal(h.visualizer.window.options.x, undefined);
  assert.equal(h.visualizer.window.options.y, undefined);
  assert.equal(h.visualizer.window.options.width, 800);
  h.visualizer.dispose();
});

test("visualizer debounces normal bounds, flushes on close and cancels destroyed-window timers", async () => {
  const h = harness();
  await h.visualizer.open();
  const window = h.visualizer.window;
  window.normalBounds = { x: 100, y: 80, width: 900, height: 700 };
  window.emit("move");
  window.emit("resize");
  window.maximize();
  assert.equal(h.timers.size, 1);
  assert.equal([...h.timers.values()][0].delay, 500);
  assert.equal(h.windowSaves.length, 0);
  h.runTimers();
  assert.deepEqual(h.windowSaves, [{ x: 100, y: 80, width: 900, height: 700, maximized: true }]);
  window.maximized = false;
  window.emit("unmaximize");
  window.emit("close");
  assert.equal(h.timers.size, 0);
  assert.equal(h.windowSaves.length, 2);
  assert.equal(h.windowSaves[1].maximized, false);
  window.destroy();
  assert.equal(h.visualizer.window, null);
  await h.visualizer.open();
  h.visualizer.window.emit("move");
  assert.equal(h.timers.size, 1);
  h.visualizer.window.destroy();
  assert.equal(h.timers.size, 0);
  h.visualizer.dispose();
});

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

test("mission details only reach the visualizer main frame and close with the visualizer", async () => {
  const h = harness();
  await h.visualizer.open();
  const win = h.visualizer.window;
  const own = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  const handler = h.handlers.get("readback-visualizer-mission");
  const calls = [];
  h.visualizer.getMissionSummary = (...args) => calls.push(args);
  for (const event of [{ sender: h.dashboard.webContents }, { ...own, senderFrame: {} }])
    assert.equal(await handler(event), null);
  const id = "a".repeat(32);
  await handler(own);
  await handler(own, id);
  assert.deepEqual(calls, [[], [id]]);
  h.app.emit("before-quit");
  assert.equal(h.handlers.has("readback-visualizer-mission"), false);
});

test("team mix IPC accepts only the visualizer main frame with exact argument counts", async () => {
  const h = harness();
  await h.visualizer.open();
  const win = h.visualizer.window;
  const own = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  const get = h.handlers.get("readback-visualizer-team-mix");
  const runs = h.handlers.get("readback-visualizer-team-mix-runs");
  const save = h.handlers.get("readback-visualizer-team-mix-save");
  for (const event of [{ sender: h.dashboard.webContents }, { ...own, senderFrame: {} }]) {
    assert.equal((await get(event)).success, false);
    assert.equal((await runs(event)).success, false);
    assert.equal((await save(event, { preset: "code" })).success, false);
  }
  assert.equal((await get(own, "run", "extra")).success, false);
  assert.equal((await runs(own, "extra")).success, false);
  assert.equal((await save(own)).success, false);
  assert.deepEqual(await get(own), { success: true, mix: { scope: "global" } });
  assert.deepEqual(await get(own, "run-1"), { success: true, mix: { scope: "run" } });
  assert.equal((await runs(own)).success, true);
  assert.equal((await save(own, { preset: "code" })).success, true);
  h.app.emit("before-quit");
  for (const channel of [
    "readback-visualizer-team-mix",
    "readback-visualizer-team-mix-runs",
    "readback-visualizer-team-mix-save",
  ]) {
    assert.equal(h.handlers.has(channel), false);
  }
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

for (const name of ["antigravity", "grok"]) {
  test(`${name} activity rejects foreign IPC and releases its own subscription`, async () => {
    const h = harness();
    await h.visualizer.open();
    const win = h.visualizer.window,
      own = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
    for (const action of ["state", "select", "clear"]) {
      const handler = h.handlers.get(`readback-visualizer-${name}-activity-${action}`);
      assert.equal(handler({ ...own, senderFrame: {} }, "foreign"), null);
      assert.equal(handler({ sender: h.dashboard.webContents }, "foreign"), null);
    }
    h.handlers.get(`readback-visualizer-${name}-activity-select`)(own, "selected");
    assert.equal(h.agentFeeds[name].selected, "selected");
    h.agentFeeds[name].emit("changed", h.agentFeeds[name].snapshot());
    assert.equal(win.sent.at(-1).channel, `readback-visualizer-${name}-activity`);
    assert.equal(h.activity.selected, undefined);
    h.visualizer.dispose();
    assert.equal(h.agentFeeds[name].listenerCount("changed"), 0);
  });
}

test("only dictation can request the command list, with no transcript or contact data", async () => {
  const { visualizer, handlers } = harness();
  const sender = { mainFrame: {} };
  visualizer.windowManager.mainWindow = { webContents: sender, isDestroyed: () => false };
  const event = { sender, senderFrame: sender.mainFrame };
  const request = handlers.get("readback-visualizer-commands");
  assert.equal(await request({ ...event, senderFrame: {} }, { show: true }), false);
  assert.equal(await request(event, { show: "yes" }), false);
  assert.equal(await request(event, { show: false }), true);
  assert.ok(!visualizer.window);
  assert.equal(await request(event, { show: true, readback: true, text: "private" }), true);
  const { channel, data } = visualizer.window.sent.at(-1);
  assert.equal(channel, "readback-visualizer-commands");
  assert.equal(data, visualizer.commands.packet);
  assert.equal(data.sequence, 2);
  assert.equal(data.show, true);
  assert.equal(data.readback, true);
  assert.equal(data.text, undefined);
  visualizer.dispose();
});

test("only an open visualizer receives Spotify levels and its setting stops the meter", async () => {
  const { visualizer, handlers } = harness();
  await visualizer.open();
  const view = visualizer.window;
  const music = visualizer.spotify;
  assert.equal(music.view, view);
  assert.equal(music.enabled, true);
  const packet = { sequence: 1, bands: Array(32).fill(74) };
  music.emit("changed", packet);
  assert.equal(view.sent.at(-1).channel, "readback-visualizer-spotify");
  assert.equal(view.sent.at(-1).data, packet);
  const save = handlers.get("readback-visualizer-save-settings");
  save({ sender: view.webContents, senderFrame: {} }, { spotify:false });
  assert.equal(music.enabled, true);
  save({ sender: view.webContents, senderFrame: view.webContents.mainFrame }, { spotify:false, spotifyTarget:"vscode" });
  assert.equal(music.enabled, false);
  assert.equal(music.target, "vscode");
  view.destroy();
  assert.equal(music.view, null);
  visualizer.dispose();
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
    type: "ready",
    id: 1,
    wavPath: "one.wav",
    durationMs: 1000,
    text: "First report",
    speakerRole: "helper",
    speakerId: `helper:${"a".repeat(64)}`,
    speakerName: "Echo",
    speakerKind: "codex",
    helperSessionId: "private-session-id",
  };
  h.event(first);
  first.speakerId = `helper:${"b".repeat(64)}`;
  first.speakerName = "Changed outside";
  await flush();
  h.reads[0](wavHeader());
  await flush();
  h.event({ type: "playing", id: 1, startedAt: 1000 });
  const packet = h.visualizer.snapshot();
  assert.equal(packet.speakerId, `helper:${"a".repeat(64)}`);
  assert.equal(packet.speakerName, "Echo");
  assert.equal(packet.speakerKind, "codex");
  assert.equal(Object.hasOwn(packet, "helperSessionId"), false);

  h.event({ ...first, id: 2, speakerRole: "main", speakerName: "Spoofed helper" });
  await flush();
  h.reads[1](wavHeader());
  await flush();
  h.event({ type: "playing", id: 2, startedAt: 2000 });
  for (const key of ["speakerId", "speakerName", "speakerKind"])
    assert.equal(Object.hasOwn(h.visualizer.snapshot(), key), false, key);

  h.event({
    ...first,
    id: 3,
    speakerId: "arbitrary",
    speakerName: "x".repeat(81),
    speakerKind: "unsafe kind",
  });
  await flush();
  h.reads[2](wavHeader());
  await flush();
  h.event({ type: "playing", id: 3, startedAt: 3000 });
  const invalid = h.visualizer.snapshot();
  assert.equal(invalid.speakerId, "helper:unknown");
  assert.equal(invalid.speakerName, undefined);
  assert.equal(invalid.speakerKind, undefined);
  const dispatchedId = `orchestrator:${"f".repeat(32)}`;
  h.event({ ...first, id: 4, speakerId: dispatchedId, speakerKind: "antigravity" });
  await flush();
  h.reads[3](wavHeader());
  await flush();
  h.event({ type: "playing", id: 4, startedAt: 4000 });
  assert.equal(h.visualizer.snapshot().speakerId, dispatchedId);
  h.visualizer.dispose();
});
