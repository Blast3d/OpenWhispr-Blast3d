// Run with node test/fixtures/workerPreview.cjs after rebuilding the visualizer.
// A separate profile and no preload keep this independent of real dispatches.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = require("node:child_process").spawnSync(require("electron"), [__filename], {
    env,
    windowsHide: true,
    timeout: 30000,
    stdio: "inherit",
  });
  process.exitCode = child.status ?? 1;
} else {
  const { app, BrowserWindow } = require("electron");
  app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "worker-preview-")));
  app.commandLine.appendSwitch("mute-audio");
  async function main() {
    const win = new BrowserWindow({
      show: false,
      width: 1050,
      height: 740,
      useContentSize: true,
      webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true },
    });
    const errors = [];
    win.webContents.on("console-message", (event) => {
      if (event.level === "error") errors.push(event.message);
    });
    const js = (script) => win.webContents.executeJavaScript(script);
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    try {
      await win.loadFile(path.resolve(__dirname, "../../src/public/readback-visualizer/index.html"));
      await js(`
        window.previewFrames = 0;
        const canvas = document.getElementById('workerPreview');
        const get = canvas.getContext.bind(canvas);
        canvas.getContext = (...args) => {
          const gl = get(...args);
          if (gl && !gl.counted) {
            gl.counted = true;
            const draw = gl.drawArrays.bind(gl);
            gl.drawArrays = (...args) => { previewFrames++; return draw(...args); };
          }
          return gl;
        };
        window.toggle = () => document.getElementById('toggleControls').click();
        window.workerSizeInput = document.getElementById('workerSize');
        toggle();
      `);
      for (let i = 0; i < 80 && !(await js("previewFrames > 0")); i++) await wait(50);
      assert.ok(await js("previewFrames > 0"), "worker glyphs rendered");
      assert.ok(await js("!document.querySelector('#workerTargets button')"));
      assert.ok(await js("document.getElementById('workerList').hidden"));
      await js(`
        workerSizeInput.value = '72';
        workerSizeInput.dispatchEvent(new Event('input', {bubbles:true}));
      `);
      assert.equal(await js("document.getElementById('workerSizeOut').textContent"), "0.72×");
      for (const [width, height] of [[390, 740], [320, 600], [680, 385]]) {
        win.setContentSize(width, height);
        await wait(180);
        const fits = await js(`(() => {
          const rail = document.getElementById('controlsPanel');
          const button = document.getElementById('workerReset');
          const r = button.getBoundingClientRect();
          return rail.scrollWidth <= rail.clientWidth + 1 &&
            button === document.elementFromPoint(r.x + r.width/2, r.y + r.height/2);
        })()`);
        assert.ok(fits, "worker reset accessible at " + width);
      }
      await js("document.getElementById('workerReset').click()");
      assert.equal(await js("workerSizeInput.value"), "100");
      const stopped = await js("toggle(); previewFrames");
      await wait(200);
      assert.equal(await js("previewFrames"), stopped);
      await js("toggle()");
      await wait(350);
      assert.ok(await js("previewFrames") > stopped);
      assert.deepEqual(errors, []);
      console.log("PASS live worker preview, no activity, narrow controls, reset, pause and reopen");
    } finally {
      win.destroy();
    }
  }
  app.whenReady().then(main).then(() => app.exit(0), (error) => {
    console.error(error);
    app.exit(1);
  });
}
