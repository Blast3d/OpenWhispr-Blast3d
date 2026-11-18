const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { fitBounds, VisualizerWindowState } = require("../../src/helpers/visualizerWindowState");

test("fitBounds returns saved bounds when window overlaps a display by at least 64x64", () => {
  const defaults = { width: 1100, height: 820, minWidth: 390, minHeight: 520 };
  const workAreas = [{ x: 0, y: 0, width: 1920, height: 1080 }];
  const saved = { x: 100, y: 100, width: 800, height: 600, maximized: false };
  const result = fitBounds(saved, workAreas, defaults);
  assert.deepEqual(result, { x: 100, y: 100, width: 800, height: 600, maximized: false });
});

test("fitBounds returns saved size without position when window is off-screen", () => {
  const defaults = { width: 1100, height: 820, minWidth: 390, minHeight: 520 };
  const workAreas = [{ x: 0, y: 0, width: 1920, height: 1080 }];
  const saved = { x: 3000, y: 3000, width: 900, height: 700, maximized: true };
  const result = fitBounds(saved, workAreas, defaults);
  assert.deepEqual(result, { width: 900, height: 700, maximized: true });
  assert.equal("x" in result, false);
  assert.equal("y" in result, false);
});

test("fitBounds returns size without position when overlap is less than 64x64", () => {
  const defaults = { width: 1100, height: 820, minWidth: 390, minHeight: 520 };
  const workAreas = [{ x: 0, y: 0, width: 1920, height: 1080 }];
  const saved = { x: 1890, y: 100, width: 800, height: 600, maximized: false };
  const result = fitBounds(saved, workAreas, defaults);
  assert.deepEqual(result, { width: 800, height: 600, maximized: false });
  assert.equal("x" in result, false);
});

test("fitBounds returns default dimensions when saved size is below minimums", () => {
  const defaults = { width: 1100, height: 820, minWidth: 390, minHeight: 520 };
  const workAreas = [{ x: 0, y: 0, width: 1920, height: 1080 }];

  const tooNarrow = { x: 100, y: 100, width: 389, height: 600, maximized: false };
  assert.deepEqual(fitBounds(tooNarrow, workAreas, defaults), {
    width: 1100,
    height: 820,
    maximized: false,
  });

  const tooShort = { x: 100, y: 100, width: 800, height: 519, maximized: false };
  assert.deepEqual(fitBounds(tooShort, workAreas, defaults), {
    width: 1100,
    height: 820,
    maximized: false,
  });
});

test("fitBounds returns default dimensions when saved values are non-finite or over 16384", () => {
  const defaults = { width: 1100, height: 820, minWidth: 390, minHeight: 520 };
  const workAreas = [{ x: 0, y: 0, width: 1920, height: 1080 }];

  assert.deepEqual(fitBounds(null, workAreas, defaults), {
    width: 1100,
    height: 820,
    maximized: false,
  });
  assert.deepEqual(fitBounds(undefined, workAreas, defaults), {
    width: 1100,
    height: 820,
    maximized: false,
  });
  assert.deepEqual(fitBounds({ width: NaN, height: 600 }, workAreas, defaults), {
    width: 1100,
    height: 820,
    maximized: false,
  });
  assert.deepEqual(fitBounds({ width: 800, height: Infinity }, workAreas, defaults), {
    width: 1100,
    height: 820,
    maximized: false,
  });
  assert.deepEqual(fitBounds({ x: NaN, y: 100, width: 800, height: 600 }, workAreas, defaults), {
    width: 1100,
    height: 820,
    maximized: false,
  });
  assert.deepEqual(
    fitBounds({ x: 100, y: -Infinity, width: 800, height: 600 }, workAreas, defaults),
    { width: 1100, height: 820, maximized: false }
  );
  assert.deepEqual(fitBounds({ width: 16385, height: 600 }, workAreas, defaults), {
    width: 1100,
    height: 820,
    maximized: false,
  });
});

test("fitBounds retains position on a secondary display with negative coordinates", () => {
  const defaults = { width: 1100, height: 820, minWidth: 390, minHeight: 520 };
  const workAreas = [
    { x: 0, y: 0, width: 1920, height: 1080 },
    { x: -1920, y: 0, width: 1920, height: 1080 },
  ];
  const saved = { x: -1500, y: 200, width: 800, height: 600, maximized: true };
  const result = fitBounds(saved, workAreas, defaults);
  assert.deepEqual(result, { x: -1500, y: 200, width: 800, height: 600, maximized: true });
});

test("VisualizerWindowState round trips saved bounds atomically", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vws-test-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const filePath = path.join(tmpDir, "nested", "visualizer-window.json");
  const state = new VisualizerWindowState(filePath);

  assert.equal(state.load(), null);

  const bounds = { x: 120, y: 140, width: 960, height: 640, maximized: true };
  const ok = state.save(bounds);
  assert.equal(ok, true);

  const loaded = state.load();
  assert.deepEqual(loaded, bounds);
});

test("VisualizerWindowState load returns null and never throws for damaged file", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vws-test-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const filePath = path.join(tmpDir, "visualizer-window.json");
  fs.writeFileSync(filePath, "{ corrupt json ...", "utf8");

  const state = new VisualizerWindowState(filePath);
  assert.equal(state.load(), null);
});

test("VisualizerWindowState load ignores files larger than 4096 bytes", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vws-test-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const filePath = path.join(tmpDir, "visualizer-window.json");
  const oversizedData = JSON.stringify({
    x: 100,
    y: 100,
    width: 800,
    height: 600,
    maximized: false,
    extra: "x".repeat(5000),
  });
  fs.writeFileSync(filePath, oversizedData, "utf8");
  assert.ok(fs.statSync(filePath).size > 4096);

  const state = new VisualizerWindowState(filePath);
  assert.equal(state.load(), null);
});

test("VisualizerWindowState save validates input bounds", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vws-test-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const filePath = path.join(tmpDir, "visualizer-window.json");
  const state = new VisualizerWindowState(filePath);

  assert.equal(state.save(null), false);
  assert.equal(state.save(undefined), false);
  assert.equal(state.save("invalid"), false);
  assert.equal(state.save({ width: 0, height: 600 }), false);
  assert.equal(state.save({ width: 800, height: -10 }), false);
  assert.equal(state.save({ width: 800, height: NaN }), false);
  assert.equal(state.save({ width: 20000, height: 600 }), false);
  assert.equal(state.save({ x: NaN, y: 100, width: 800, height: 600 }), false);
  assert.equal(fs.existsSync(filePath), false);
});

test("VisualizerWindowState failed replacement leaves no temporary files", (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vws-test-"));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const filePath = path.join(tmpDir, "visualizer-window.json");
  fs.mkdirSync(filePath);
  const state = new VisualizerWindowState(filePath);
  assert.equal(state.save({ x: 100, y: 80, width: 900, height: 700 }), false);
  assert.deepEqual(fs.readdirSync(tmpDir), ["visualizer-window.json"]);
  assert.equal(fs.statSync(filePath).isDirectory(), true);
});
