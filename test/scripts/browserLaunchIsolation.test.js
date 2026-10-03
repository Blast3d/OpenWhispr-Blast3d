const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

test("test preload blocks real browser effects even when a caller swallows the error", () => {
  const effects = [];
  const methods = ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync"];
  const childProcess = Object.fromEntries(
    methods.map((method) => [
      method,
      (...args) => {
        effects.push({ method, args });
        return "synthetic effect";
      },
    ])
  );
  const hooks = {};
  const diagnostics = [];
  const fakeProcess = {
    stderr: { write: (text) => diagnostics.push(text) },
    on: (name, callback) => {
      hooks[name] = callback;
    },
  };
  const code = fs.readFileSync(
    path.join(__dirname, "../helpers/harness/blockBrowserLaunch.cjs"),
    "utf8"
  );
  vm.runInNewContext(code, {
    process: fakeProcess,
    require: (name) => {
      if (name === "node:child_process") return childProcess;
      if (name === "node:path") return path;
      if (name === "node:module") return { syncBuiltinESMExports() {} };
      throw new Error(`Unexpected preload import ${name}`);
    },
  });
  for (const method of methods) {
    for (const command of ["C:\\Windows\\explorer.exe", "firefox.exe", "msedge.exe", "xdg-open"]) {
      assert.throws(
        () => childProcess[method](command, ["https://example.invalid/private-test"]),
        (error) => error.code === "TEST_DESKTOP_LAUNCH_BLOCKED"
      );
    }
  }
  assert.equal(effects.length, 0);
  assert.equal(
    diagnostics.some((text) => text.includes("private-test")),
    false
  );
  hooks.beforeExit();
  assert.equal(fakeProcess.exitCode, 1);
  assert.equal(childProcess.spawn("node.exe", ["fixture.js"]), "synthetic effect");
  assert.equal(effects.length, 1, "non-desktop fixture execution remains available");
});
