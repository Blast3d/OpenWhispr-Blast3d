const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../../main.js"), "utf8");
const start = source.indexOf("  const launchedHidden = wasLaunchedAtLoginHidden();");
const end = source.indexOf("  // Windows/Linux cold start delivers protocol URLs", start);
assert.ok(start >= 0 && end > start, "production startup window block must be present");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const openWindows = new AsyncFunction(
  "environmentManager",
  "wasLaunchedAtLoginHidden",
  "windowManager",
  "readbackVisualizer",
  "debugLogger",
  "BrowserWindow",
  source.slice(start, end)
);

for (const [name, preference, login, expected] of [
  ["ordinary startup opens both visible windows", false, false, ["main", "control", "visualizer"]],
  ["minimized preference keeps startup windows in the tray", true, false, ["main"]],
  ["hidden login launch keeps startup windows in the tray", false, true, ["main"]],
]) {
  test(name, async () => {
    const calls = [];
    await openWindows(
      { getStartMinimized: () => preference },
      () => login,
      {
        createMainWindow: async () => calls.push("main"),
        createControlPanelWindow: async () => calls.push("control"),
        getActivationMode: () => "tap",
      },
      {
        open: async (options) => {
          assert.equal(options.focus, false);
          calls.push("visualizer");
        },
      },
      null,
      {}
    );
    assert.deepEqual(calls, expected);
  });
}
