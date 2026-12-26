// Run with node test/fixtures/workerCodeFlights.cjs [optional screenshot.png].
// Exercise the real page with synthetic jobs and a muted test tone. No provider connection.
if (process.type === "renderer") {
  const { contextBridge, ipcRenderer } = require("electron");
  contextBridge.exposeInMainWorld("openWhisprVisualizer", {
    getSettings: async () => ({
      activityOpen: false,
      claudeActivityOpen: false,
      antigravityActivityOpen: false,
      grokActivityOpen: false,
    }),
    getPlayback: async () => ({ sequence: 1, state: "idle" }),
    onPlayback(callback) { ipcRenderer.on("fixture-tone", (_, packet) => callback(packet)); },
    onActivity(callback) { ipcRenderer.on("fixture-activity", (_, packet) => callback(packet)); },
  });
} else if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require("node:child_process").spawnSync(
    require("electron"), [__filename, ...process.argv.slice(2)],
    { env, windowsHide: true, timeout: 25000, stdio: "inherit" }
  );
  process.exitCode = child.status ?? 1;
} else {
  const assert = require("node:assert/strict");
  const fs = require("node:fs");
  const path = require("node:path");
  const os = require("node:os");
  const { app, BrowserWindow } = require("electron");
  app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "worker-letters-")));
  app.commandLine.appendSwitch("mute-audio");
  async function run() {
    const win = new BrowserWindow({
      width: 1280, height: 800, useContentSize: true, show: false,
      webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true,
        autoplayPolicy: "no-user-gesture-required", preload: __filename },
    });
    const wc = win.webContents;
    const js = (source) => wc.executeJavaScript(source);
    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const errors = [];
    wc.on("console-message", (event) => { if (event.level === "error") errors.push(event.message); });
    wc.on("preload-error", (_, file, e) => errors.push(file + ": " + e.message));
    try {
      await win.loadFile(path.resolve(__dirname, "../../src/public/readback-visualizer/index.html"));
      await js(`
        const ctx = document.getElementById('subtitleFlights').getContext('2d');
        const clear = ctx.clearRect.bind(ctx), draw = ctx.fillText.bind(ctx);
        window.stats = { clears:0, draws:0, max:0, letters:0, fonts:[] };
        ctx.clearRect = (...args) => { stats.clears++; stats.letters=0; return clear(...args); };
        ctx.fillText = (...args) => {
          stats.draws++; stats.letters++; stats.fonts.push(ctx.font);
          stats.max = Math.max(stats.max, parseFloat(ctx.font.split(' ')[1]));
          return draw(...args);
        };
        true;
      `);
      function send(sequence, status) {
        const sessions = ["a", "b"].map((ch) => ({
          id: ch, label: ch,
          worker: { id: ch.repeat(32), provider: "codex", status, updatedAt: new Date().toISOString() },
        }));
        wc.send("fixture-activity", { sequence, sessions, entries: [] });
      }
      send(1, "in_progress");
      for (let i=0; i<240; i++) {
        if (await js("stats.letters >= 7 && stats.max >= 31.99")) break;
        if (errors.length) break;
        await delay(35);
      }
      assert.deepEqual(errors, []);
      if (process.argv[2]) fs.writeFileSync(process.argv[2], (await wc.capturePage()).toPNG());
      const stats = await js("window.stats");
      assert.ok(stats.draws > 0, "worker letters draw before any voice starts");
      assert.ok(stats.fonts.every((font) => font.startsWith("500 ") && font.includes("JetBrains Mono")));
      assert.equal(stats.max, await js("parseFloat(getComputedStyle(document.querySelector('#caption')).fontSize)"));
      assert.equal(await js("document.querySelector('#caption').textContent"), "");
      await js("document.querySelector('#caption').style.fontSize='24px'; window.dispatchEvent(new Event('resize')); stats.max=0");
      for (let i=0; i<70 && !(await js("stats.max >= 24")); i++) await delay(35);
      assert.equal(await js("stats.max"), 24, "uses the updated caption size before playback");
      // Simultaneous synthetic speech channel and code must use separate clocks.
      const audio = Buffer.alloc(32044);
      audio.write("RIFF"); audio.writeUInt32LE(audio.length-8,4); audio.write("WAVEfmt ",8);
      audio.writeUInt32LE(16,16); audio.writeUInt16LE(1,20); audio.writeUInt16LE(1,22);
      audio.writeUInt32LE(8000,24); audio.writeUInt32LE(16000,28); audio.writeUInt16LE(2,32);
      audio.writeUInt16LE(16,34); audio.write("data",36); audio.writeUInt32LE(audio.length-44,40);
      for (let i=44; i<audio.length; i+=2) audio.writeInt16LE(Math.sin(i*.1)*512,i);
      wc.send("fixture-tone", { sequence:2, state:"playing", audio:new Uint8Array(audio),
        startedAt:Date.now(), id:2, text:"Voice caption", speakerRole:"main" });
      await delay(900);
      assert.match(await js("document.querySelector('#caption').textContent"), /^Voi/);
      wc.send("fixture-tone", { sequence:3, state:"idle" });
      send(2, "finished");
      await delay(250);
      assert.equal(await js("stats.letters"), 0);
      const stopped = await js("[stats.draws,stats.clears]");
      await delay(250);
      assert.deepEqual(await js("[stats.draws,stats.clears]"), stopped);
      assert.deepEqual(errors, []);
      console.log("PASS unvoiced exchange, landing size", stats.max, "px, resize, concurrent captions, stopped overlay draws and clears");
    } finally {
      win.destroy();
    }
  }
  app.whenReady().then(run).then(() => app.exit(0), (err) => { console.error(err); app.exit(1); });
}
