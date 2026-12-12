// Run with Electron. Two muted windows, real desktop preload and VS Code HTML,
// real loopback feed, synthetic spectrum. No user profile, clipboard or audio.
const { app, BrowserWindow, ipcMain } = require("electron");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const VisualizerLink = require("../../src/helpers/visualizerLink");
const Settings = require("../../src/helpers/visualizerSettings");
const Spectrum = require("../../src/helpers/spotifySpectrum");
const { wavHeader } = require("../helpers/harness/wavFixtures");
const ext = path.resolve("tools/vscode-voice-visualizer");
const manifest = require(path.join(ext, "api-manifest.json"));
const { FeedClient } = require(path.join(ext, "src/feedClient"));
const { FeedState } = require(path.join(ext, "src/feedState"));
const { BridgeHost } = require(path.join(ext, "src/bridgeHost"));
const { buildWebviewHtml } = require(path.join(ext, "src/webviewHtml"));
const dir = fs.mkdtempSync(path.join(app.getPath("temp"), "ow-pair-"));
app.setPath("userData", path.join(dir, "profile"));
const errors = [];
function view(preload) {
  const win = new BrowserWindow({
    width: 960,
    height: 760,
    show: false,
    webPreferences: { preload, sandbox: true, contextIsolation: true, backgroundThrottling: false },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.on("console-message", (e) => {
    if (e.level === "error") errors.push(e.message);
  });
  return win;
}

async function check() {
  const settings = new Settings(path.join(dir, "controls.json"));
  settings.update({
    motion: false,
    activityOpen: false,
    claudeActivityOpen: false,
    grokActivityOpen: false,
    antigravityActivityOpen: false,
  });
  const music = new Spectrum(app, console, () => null);
  music.configure(settings.snapshot());
  const idle = { sequence: 0, state: "idle" };
  const empty = { sequence: 0, entries: [], sessions: [] };
  const source = {
    spotify: music,
    settings,
    snapshot: () => idle,
    getMissionSummary: () => ({ working: 0, review: 0 }),
    saveSettings(patch) {
      const saved = settings.update(patch);
      music.configure(saved);
      return saved;
    },
  };
  const feeds = {};
  for (const channel of ["activity", "claude-activity", "antigravity-activity", "grok-activity"])
    feeds[channel] = Object.assign(new EventEmitter(), { snapshot: () => empty });
  const linkFile = path.join(dir, "link", "visualizer-link.json");
  const link = new VisualizerLink(source, { feeds, port: 0, linkFile, logger: console });
  await link.start();
  const client = new FeedClient({ linkFile, channels: Object.values(manifest.subscriptions) });
  const host = new BridgeHost({ client, state: new FeedState(), manifest });
  const desktop = view(path.resolve("src/helpers/readbackVisualizerPreload.js"));
  const desk = desktop.webContents;
  const handle = (suffix, fn) => ipcMain.handle("readback-visualizer-" + suffix, fn);
  handle("settings", () => settings.snapshot());
  handle("save-settings", (_, patch) => ({ success: true, settings: source.saveSettings(patch) }));
  handle("state", () => idle);
  for (const prefix of ["", "claude-", "grok-", "antigravity-"])
    handle(prefix + "activity-state", () => empty);
  music.on("changed", (p) => desk.send("readback-visualizer-spotify", p));

  // Only the editor's postMessage transport is emulated.
  const preload = path.join(dir, "editor.cjs");
  fs.writeFileSync(
    preload,
    `
    const {contextBridge,ipcRenderer} = require("electron");
    contextBridge.exposeInMainWorld("acquireVsCodeApi", () => ({
      postMessage: message => ipcRenderer.send("from-page",message)
    }));
    ipcRenderer.on("to-page", (_, message) => window.postMessage(message, "*"));
  `
  );
  const editor = view(preload),
    dock = editor.webContents;
  host.attach({
    postMessage: (message) => dock.send("to-page", message),
    onDidReceiveMessage: (fn) => ipcMain.on("from-page", (_, message) => fn(message)),
  });
  const page = path.join(dir, "editor.html");
  fs.writeFileSync(
    page,
    buildWebviewHtml({
      pageDir: path.join(ext, "media/page"),
      manifest,
      shimSource: fs.readFileSync(path.join(ext, "webview/shim.js"), "utf8"),
    })
  );
  void client.start();
  const frames = Array.from({ length: 32 }, (_, i) => 60 + i * 5);
  let running = false;
  const timer = setInterval(() => {
    if (running && music.enabled) music.publish(frames);
  }, 60);
  let checks = 0;
  async function both(d, e, why) {
    const until = Date.now() + 12000;
    let actual;
    do {
      actual = await Promise.all(
        [desk, dock].map((w) =>
          w.executeJavaScript("document.getElementById('view').dataset.music || 'blob'")
        )
      );
      if (actual[0] === d && actual[1] === e) {
        console.log(why, actual);
        checks++;
        return;
      }
      await delay(45);
    } while (Date.now() < until && !errors.length);
    assert.deepEqual(actual, [d, e], why + " " + errors.join("\n"));
  }
  const change = (wc, id, value) =>
    wc.executeJavaScript(`(()=>{
    const el=document.getElementById(${JSON.stringify(id)});
    if(el.type==="checkbox") el.click();
    else {el.value=${JSON.stringify(value)};el.dispatchEvent(new Event("change",{bubbles:true}));}
  })()`);
  try {
    await Promise.all([
      desktop.loadFile(path.resolve("src/public/readback-visualizer/index.html")),
      editor.loadFile(page),
    ]);
    await client.whenConnected(5000);
    await both("blob", "blob", "idle");
    running = true;
    await both("vesper", "vesper", "legacy defaults");
    await dock.executeJavaScript("document.getElementById('dashboardsTab').click()");
    await delay(500);
    await both("vesper", "vesper", "dashboard overlay");
    await change(desk, "spotifyTarget", "desktop");
    await both("vesper", "blob", "desktop only");
    await dock.executeJavaScript("document.getElementById('visualizerTab').click()");
    await change(dock, "spotifyTarget", "vscode");
    await both("blob", "vesper", "editor only");
    await change(dock, "spotifyTarget", "both");
    await both("vesper", "vesper", "both");
    await change(desk, "spotifyStyle", "orbit");
    await both("orbit", "orbit", "style");
    await editor.loadFile(page);
    await both("orbit", "orbit", "reopened editor");
    const audio = Buffer.concat([wavHeader({ dataSize: 96000 }), Buffer.alloc(96000)]);
    desk.send("readback-visualizer-playback", {
      state: "playing",
      sequence: 1,
      id: "silent",
      text: "Test",
      startedAt: Date.now(),
      audio,
    });
    await both("blob", "orbit", "speech takes priority");
    desk.send("readback-visualizer-playback", { state: "idle", sequence: 2 });
    await both("orbit", "orbit", "speech completed");
    await change(dock, "spotify", false);
    await both("blob", "blob", "disabled");
    assert.equal(await desk.executeJavaScript("document.getElementById('spotify').checked"), false);
    await change(desk, "spotify", true);
    await both("orbit", "orbit", "enabled");
    running = false;
    music.publish(null);
    await both("blob", "blob", "paused");
    running = true;
    await both("orbit", "orbit", "resumed");
    running = false;
    await delay(1000);
    await both("blob", "blob", "stale");
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({
        checks,
        editor: "production shim",
        desktop: "production preload",
        synthetic: true,
      })
    );
  } finally {
    clearInterval(timer);
    host.dispose();
    await client.stop();
    await link.stop();
  }
}
app
  .whenReady()
  .then(check)
  .then(
    () => app.exit(0),
    (err) => {
      console.error(err, errors);
      app.exit(1);
    }
  );
