const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../../main.js"), "utf8");
const start = source.indexOf("  const startMinimized = environmentManager.getStartMinimized()");
const end = source.indexOf("  // Windows/Linux cold start delivers protocol URLs", start);
assert.ok(start >= 0 && end > start, "production startup window block must be present");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const openWindows = new AsyncFunction(
  "environmentManager",
  "launchedHidden",
  "windowManager",
  "readbackVisualizer",
  "debugLogger",
  "BrowserWindow",
  "clipboardManager",
  "ipcHandlers",
  "process",
  source.slice(start, end)
);

for (const [name, preference, login, expected] of [
  [
    "ordinary startup captures focus before opening either window",
    false,
    false,
    ["focus", "main", "control", "visualizer"],
  ],
  ["minimized preference keeps startup windows in the tray", true, false, ["focus", "main"]],
  ["hidden login launch keeps startup windows in the tray", false, true, ["main"]],
]) {
  test(name, async () => {
    const calls = [];
    const ipcHandlers = {};
    const foreground = { exeName: "code.exe", extension: "openai.chatgpt" };
    await openWindows(
      { getStartMinimized: () => preference },
      login,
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
      {},
      {
        detectStartupForeground: async () => {
          calls.push("focus");
          return foreground;
        },
      },
      ipcHandlers,
      { platform: "win32", argv: [] }
    );
    assert.deepEqual(calls, expected);
    assert.equal(ipcHandlers.startupLaunchFocus, login ? undefined : foreground);
  });
}
