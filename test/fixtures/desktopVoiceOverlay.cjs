// $env:ELECTRON_RUN_AS_NODE=$null; node_modules/.bin/electron.cmd test/fixtures/desktopVoiceOverlay.cjs
// Hidden, isolated render using synthetic control geometry. No speech or UIA.
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow } = require("electron");
const { createDesktopVoiceOverlay } = require("../../src/helpers/desktopVoiceOverlay");

const dir = fs.mkdtempSync(path.join(app.getPath("temp"), "desktop-voice-render-"));
app.setPath("userData", dir);
// A display change retires the last window before testing a fresh preload.
app.on("window-all-closed", () => {});
const screen = new EventEmitter();
const bounds = { x: 0, y: 0, width: 880, height: 420 };
screen.getAllDisplays = () => [{ id: 1, bounds, scaleFactor: 1 }];
screen.dipToScreenRect = () => bounds;
let win;
function HiddenWindow(options) {
  assert.equal(options.show, false);
  win = new BrowserWindow({ ...options, show: false });
  // Never expose this test window, even on the successful production path.
  Object.defineProperty(win, "showInactive", { value: () => {} });
  return win;
}

async function check() {
  const overlay = createDesktopVoiceOverlay({ BrowserWindow: HiddenWindow, screen });
  const controls = Array.from({ length: 12 }, (_, i) => ({
    id: "synthetic-" + i,
    label: "private",
    x: 46 + (i % 4) * 205,
    y: 116 + Math.floor(i / 4) * 101,
    width: 168,
    height: 56,
  }));
  async function capture(name) {
    const wc = win.webContents;
    await wc.executeJavaScript(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))"
    );
    assert.equal(win.isVisible(), false);
    const image = await wc.capturePage();
    assert.ok(!image.isEmpty());
    fs.writeFileSync(path.join(dir, name + ".png"), image.toPNG());
  }
  try {
    const start = performance.now();
    assert.ok(await overlay.show(controls));
    const first = performance.now() - start;
    const wc = win.webContents;
    assert.equal(await wc.executeJavaScript("typeof require"), "undefined");
    assert.equal(await wc.executeJavaScript("document.querySelectorAll('.number').length"), 12);
    assert.doesNotMatch(await wc.executeJavaScript("document.body.innerText"), /private|synthetic/);
    await capture("controls");
    assert.ok(await overlay.show(controls, controls[9].id, "point"));
    assert.deepEqual(
      await wc.executeJavaScript("[...document.querySelectorAll('.number')].map(n => n.innerText)"),
      ["10"]
    );
    assert.deepEqual(
      await wc.executeJavaScript(
        "Array.from(document.querySelectorAll('.target'), n => [n.offsetLeft,n.offsetTop,n.offsetWidth,n.offsetHeight])"
      ),
      [[251, 318, 168, 56]]
    );
    await capture("point");
    const toolbar = Array.from({ length: 32 }, (_, i) => ({
      id: String(i),
      x: 54 + i * 24,
      y: 112,
      width: 20,
      height: 20,
    }));
    assert.ok(await overlay.show(toolbar));
    const markers = await wc.executeJavaScript(
      "[...document.querySelectorAll('.number')].map(n => [n.offsetLeft+n.offsetWidth/2,n.offsetTop])"
    );
    for (const [i, control] of toolbar.entries()) {
      assert.equal(markers[i][0], control.x + control.width / 2);
      if (i) assert.notEqual(markers[i][1], markers[i - 1][1]);
    }
    await capture("toolbar");
    const times = [];
    for (let i = 0; i < 100; i++) {
      const begin = performance.now();
      assert.ok(await overlay.show(toolbar));
      times.push(performance.now() - begin);
    }
    times.sort((a, b) => a - b);
    screen.emit("display-metrics-changed");
    overlay.warm(controls);
    const warmed = win;
    await new Promise((resolve) => warmed.webContents.once("did-finish-load", resolve));
    assert.equal(warmed.isVisible(), false);
    assert.equal(overlay.hasNumber(1), false);
    const count = "document.querySelectorAll('.number').length";
    assert.equal(await warmed.webContents.executeJavaScript(count), 0);
    const confirmed = performance.now();
    assert.ok(await overlay.show(controls));
    const preloaded = performance.now() - confirmed;
    assert.equal(win, warmed);
    assert.equal(await warmed.webContents.executeJavaScript(count), 12);
    assert.ok(await overlay.show(controls, null, "controls", new Set([2, 4])));
    const kept = await warmed.webContents.executeJavaScript(
      "[...document.querySelectorAll('.number')].map(node => Number(node.innerText))"
    );
    assert.deepEqual(kept, [1, 3, 5, 6, 7, 8, 9, 10, 11, 12]);
    console.log("Hidden overlay DOM update (ms), excludes display presentation", {
      first12Controls: first.toFixed(2),
      preloaded12Controls: preloaded.toFixed(2),
      warm32ControlsMedian: ((times[49] + times[50]) / 2).toFixed(2),
      warm32ControlsP95: times[94].toFixed(2),
    });
    console.log("Hidden desktop voice overlay rendering passed", dir);
  } finally {
    overlay.destroy();
  }
}
setTimeout(() => app.exit(2), 15000).unref();
app
  .whenReady()
  .then(check)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error);
      app.exit(1);
    }
  );
