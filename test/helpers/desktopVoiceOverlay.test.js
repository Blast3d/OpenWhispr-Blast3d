const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { existsSync } = require("node:fs");
const test = require("node:test");
const { createDesktopVoiceOverlay } = require("../../src/helpers/desktopVoiceOverlay");

const displays = [
  { id: 1, bounds: { x: -1280, y: -100, width: 1280, height: 720 }, scaleFactor: 1.5 },
  { id: 2, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
];
const controls = [
  { id: "private-id", x: 12, y: 70, width: 80, height: 20, label: "private label" },
  { id: "second", x: -1890, y: -120, width: 240, height: 45, role: "private role" },
  { id: "seam", x: -12, y: 28, width: 112, height: 36 },
];

function setup(t, { load, paint, excluded } = {}) {
  const windows = [];
  const screen = new EventEmitter();
  screen.getAllDisplays = () => displays;
  screen.dipToScreenRect = (window, bounds) => {
    assert.equal(window, null);
    return bounds.x < 0 ? { x: -1920, y: -150, width: 1920, height: 1080 } : bounds;
  };
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.shows = 0;
      this.frames = [];
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = (handler) => (this.open = handler);
      this.webContents.executeJavaScript = (code) => {
        assert.match(code, /^window\.drawTargets\(.*\)$/);
        assert.doesNotMatch(code, /private/);
        const frame = JSON.parse(code.slice("window.drawTargets(".length, -1));
        this.frames.push(frame);
        return paint || frame.targets.map(({ number }) => number).filter((n) => n !== excluded);
      };
      windows.push(this);
    }
    setIgnoreMouseEvents(value) {
      this.ignoresMouse = value;
    }
    loadFile(file) {
      assert.ok(existsSync(file));
      return load;
    }
    isVisible() {
      return this.visible;
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
      this.emit("closed");
    }
    showInactive() {
      this.shows++;
      this.visible = true;
    }
    hide() {
      this.visible = false;
    }
  }
  const overlay = createDesktopVoiceOverlay({ screen, BrowserWindow: Window });
  t.after(() => overlay.destroy());
  return { overlay, windows, screen };
}

test("warming prepares only the necessary hidden windows and never paints early", async (t) => {
  const { overlay, windows } = setup(t);
  overlay.warm([controls[0]]);
  overlay.warm([controls[0]]);
  assert.equal(windows.length, 1);
  assert.equal(windows[0].shows, 0);
  assert.deepEqual(windows[0].frames, []);
  assert.equal(overlay.hasNumber(1), false);
  assert.equal(await overlay.show([controls[0]]), true);
  assert.equal(windows.length, 1);
  assert.equal(windows[0].shows, 1);
  assert.equal(overlay.hasNumber(1), true);
});

test("DIP projection preserves global numbers and sends only geometry and a vetted mode", async (t) => {
  const { overlay, windows } = setup(t);
  assert.equal(await overlay.show(controls, null, "private status"), true);
  assert.equal(windows.length, 2);
  const [left, right] = windows;
  assert.equal(left.options.x, -1280);
  assert.equal(left.options.y, -100);
  assert.deepEqual(left.frames[0], {
    targets: [{ number: 2, x: 20, y: 20, width: 160, height: 30 }],
    selected: false,
    mode: "controls",
  });
  assert.deepEqual(right.frames[0].targets, [
    { number: 1, x: 12, y: 70, width: 80, height: 20 },
    { number: 3, x: 0, y: 28, width: 100, height: 36 },
  ]);
  for (const win of windows) {
    assert.equal(win.shows, 1);
    assert.equal(win.ignoresMouse, true);
    assert.equal(win.options.focusable, false);
    assert.equal(win.options.show, false);
    assert.equal(win.options.transparent, true);
    assert.equal(win.options.skipTaskbar, true);
    assert.equal(win.options.webPreferences.sandbox, true);
    assert.equal(win.options.webPreferences.contextIsolation, true);
    assert.equal(win.options.webPreferences.nodeIntegration, false);
    assert.equal(win.options.webPreferences.preload, undefined);
    assert.equal(win.open().action, "deny");
    let prevented = false;
    win.webContents.emit("will-navigate", { preventDefault: () => (prevented = true) });
    assert.ok(prevented);
  }
  assert.equal(await overlay.show(controls, "seam", "point"), true);
  assert.ok(left.destroyed);
  assert.equal(right.shows, 1);
  assert.deepEqual(right.frames[1], {
    targets: [right.frames[0].targets[1]],
    selected: true,
    mode: "point",
  });
  assert.equal(await overlay.show(controls, "missing"), false);
  assert.equal(right.visible, false);
});

test("removing a changed control leaves a gap without reassigning any other number", async (t) => {
  const { overlay, windows } = setup(t);
  assert.ok(await overlay.show(controls));
  assert.ok(await overlay.show(controls, null, "controls", new Set([1])));
  assert.equal(overlay.hasNumber(1), false);
  assert.equal(overlay.hasNumber(2), true);
  assert.equal(overlay.hasNumber(3), true);
  assert.deepEqual(
    windows[1].frames.at(-1).targets.map((x) => x.number),
    [3]
  );
});

test("only the latest preview survives a slow initial load", async (t) => {
  const load = Promise.withResolvers();
  const { overlay, windows } = setup(t, { load: load.promise });
  const first = overlay.show(controls, "private-id", "preview");
  const second = overlay.show(controls, "seam", "working");
  load.resolve();
  assert.deepEqual(await Promise.all([first, second]), [false, true]);
  assert.equal(windows.length, 1);
  assert.equal(windows[0].frames.length, 1);
  assert.equal(windows[0].frames[0].mode, "working");
  assert.equal(windows[0].shows, 1);
});

test("numbers require an actually painted badge in a live numbered view", async (t) => {
  const { overlay, windows, screen } = setup(t, { excluded: 3 });
  const pending = overlay.show([...controls, { ...controls[0], x: -4000 }]);
  assert.equal(overlay.hasNumber(1), false);
  assert.equal(await pending, true);
  assert.deepEqual([0, 1, 2, 3, 4].map(overlay.hasNumber), [false, true, true, false, false]);
  windows[0].hide();
  assert.equal(overlay.hasNumber(2), false);
  assert.equal(overlay.hasNumber(1), true);
  windows[1].webContents.emit("render-process-gone");
  assert.equal(overlay.hasNumber(1), false);
  await overlay.show(controls);
  screen.emit("display-removed");
  assert.equal(overlay.hasNumber(1), false);
  await overlay.show(controls);
  overlay.hide();
  assert.equal(overlay.hasNumber(1), false);
  await overlay.show(controls);
  const preview = overlay.show(controls, controls[0].id, "preview");
  assert.equal(overlay.hasNumber(1), false);
  assert.equal(await preview, true);
  assert.equal(overlay.hasNumber(1), false);
});

test("hide prevents an in-flight paint from reappearing and retires the renderer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const paint = Promise.withResolvers();
  const { overlay, windows } = setup(t, { paint: paint.promise });
  const pending = overlay.show(controls, "second", "preview");
  await Promise.resolve();
  assert.equal(windows[0].frames.length, 1);
  overlay.hide();
  paint.resolve();
  assert.equal(await pending, false);
  assert.equal(windows[0].shows, 0);
  t.mock.timers.tick(15000);
  assert.ok(windows[0].destroyed);
});

test("display changes, renderer loss and disposal drop stale surfaces safely", async (t) => {
  const { overlay, windows, screen } = setup(t);
  await overlay.show(controls, "second");
  screen.emit("display-metrics-changed");
  assert.ok(windows[0].destroyed);
  await overlay.show(controls, "second");
  windows[1].webContents.emit("render-process-gone");
  assert.ok(windows[1].destroyed);
  assert.equal(await overlay.show(controls, "second"), true);
  overlay.destroy();
  assert.ok(windows[2].destroyed);
  assert.equal(await overlay.show(controls), false);
  assert.equal(windows.length, 3);
  assert.deepEqual(screen.eventNames(), []);
});

test("a renderer that stalls past the deadline cannot show late", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const load = Promise.withResolvers();
  const { overlay, windows } = setup(t, { load: load.promise });
  const pending = overlay.show(controls);
  t.mock.timers.tick(2000);
  assert.equal(await pending, false);
  load.resolve();
  await Promise.resolve();
  assert.ok(windows.every((win) => win.destroyed && !win.shows));
  assert.equal(overlay.hasNumber(1), false);
});

test("load errors and invalid or offscreen geometry cannot leave an overlay visible", async (t) => {
  const { overlay, windows } = setup(t, { load: Promise.reject(new Error("aborted")) });
  assert.equal(await overlay.show(controls), false);
  assert.ok(windows.every((win) => win.destroyed && win.shows === 0));
  const invalid = [NaN, Infinity, "15", -5000].map((x) => ({ ...controls[0], x }));
  assert.equal(await overlay.show(invalid), false);
  assert.equal(windows.length, 2);
});
