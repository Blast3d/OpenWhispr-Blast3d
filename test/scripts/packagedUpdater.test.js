const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { FileMatcher } = require("app-builder-lib/out/fileMatcher");

test("packaged updater loads its fork policy and keeps upstream replacement disabled", (t) => {
  const root = path.resolve(__dirname, "../..");
  const config = JSON.parse(fs.readFileSync(path.join(root, "electron-builder.json"), "utf8"));
  const assembled = fs.mkdtempSync(path.join(os.tmpdir(), "ow-packaged-updater-"));
  t.after(() => fs.rmSync(assembled, { recursive: true, force: true }));
  const matches = new FileMatcher(root, assembled, (value) => value, config.files).createFilter();
  for (const relative of ["src/updater.js", "src/forkUpdatePolicy.js"]) {
    const source = path.join(root, relative);
    if (matches(source, fs.statSync(source))) {
      const destination = path.join(assembled, relative);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(source, destination);
    }
  }
  // Load only the assembled files in a fresh process. Stub the vendor updater
  // so this startup check cannot download, install, or contact a release feed.
  const smoke = spawnSync(
    process.execPath,
    [
      "-e",
      `
    const assert = require('node:assert/strict');
    const Module = require('node:module');
    const autoUpdater = {};
    const load = Module._load;
    Module._load = function(id, ...rest) {
      return id === 'electron-updater' ? { autoUpdater } : load.call(this, id, ...rest);
    };
    const UpdateManager = require('./src/updater');
    new UpdateManager();
    assert.equal(autoUpdater.autoDownload, false);
    assert.equal(autoUpdater.autoInstallOnAppQuit, false);
  `,
    ],
    {
      cwd: assembled,
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
      env: { ...process.env, NODE_ENV: "production" },
    }
  );
  assert.equal(smoke.status, 0, smoke.error?.message || smoke.stderr || smoke.stdout);
});


test("packaging never copies the repository private environment as an extra resource", () => {
  const config = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../electron-builder.json"), "utf8"));
  for (const scope of [config, config.win, config.mac, config.linux].filter(Boolean)) {
    for (const resource of scope.extraResources || []) {
      const from = typeof resource === "string" ? resource : resource.from;
      assert.ok(!/(^|[\\/])\.env(?:$|\.)/.test(from), `Private environment resource: ${from}`);
    }
  }
});
