// Test-only preload: an omitted browser mock must never open the user's desktop.
// This guards direct child_process browser/OS URL launches, not arbitrary code.
const childProcess = require("node:child_process");
const path = require("node:path");
const { syncBuiltinESMExports } = require("node:module");
let blocked = 0;
const browsers =
  /^(?:explorer|firefox|chrome|msedge|brave|opera|rundll32)(?:\.exe)?$|^(?:open|xdg-open|gio)$/i;
for (const method of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync"]) {
  const original = childProcess[method];
  childProcess[method] = function denyBrowserLaunch(command, ...args) {
    const name = path.win32.basename(String(command)).replace(/^"|"$/g, "");
    const shellOpen = /(?:^|[;&|\s])(?:start|start-process|xdg-open)\s+.*https?:/i.test(
      String(command)
    );
    if (browsers.test(name) || shellOpen) {
      blocked++;
      const error = new Error(`Unmocked desktop launch blocked in test (${method}).`);
      error.code = "TEST_DESKTOP_LAUNCH_BLOCKED";
      // Stack identifies the test/effect boundary; do not log URL arguments.
      process.stderr.write(error.stack + "\n");
      throw error;
    }
    return original.call(this, command, ...args);
  };
}
syncBuiltinESMExports();
process.on("beforeExit", () => {
  if (blocked) process.exitCode = 1; // Catch-and-ignore must still fail the run.
});
