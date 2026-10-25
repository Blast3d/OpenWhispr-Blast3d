const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ensureRecorderBuilt, visualStudioEnvironment, batchPath } = require("../../tools/vr-visualizer/build-recorder.cjs");

function temporaryDirectory(t, prefix) {
  const base = fs.realpathSync.native(os.tmpdir()), directory = fs.mkdtempSync(path.join(base, prefix));
  t.after(() => {
    const resolved = fs.realpathSync.native(directory);
    assert.equal(path.dirname(resolved), base); assert.ok(path.basename(resolved).startsWith(prefix));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return directory;
}

test("native recorder build reuses matching source/header evidence and recompiles stale or missing helpers", t => {
  const directory = temporaryDirectory(t, "openwhispr-vr-build space-");
  const calls = [];
  const options = { platform: "win32", outputDirectory: directory, vcvars: "C:\\Compiler & SDK\\vcvars64.bat",
    spawnSync(binary, args, settings) {
      calls.push({ binary, args, settings });
      for (const name of ["headset-video", "microphone", "system-audio", "firefox-window"]) fs.writeFileSync(path.join(directory, name + ".exe"), "test compiler output");
      return { status: 0, stdout: "", stderr: "" };
    } };
  const first = ensureRecorderBuilt(options);
  assert.equal(first.built, true); assert.equal(calls.length, 1);
  const evidencePath = path.join(directory, "build-evidence.json"), evidence = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
  assert.equal(evidence.schemaVersion, 1); assert.ok(evidence.sourceHashes["tools/vr-visualizer/native/openvr.h"]);
  assert.ok(evidence.sourceHashes["tools/vr-visualizer/native/microphone.cpp"]);
  assert.ok(evidence.sourceHashes["resources/windows-system-audio-helper.c"]);
  assert.equal(ensureRecorderBuilt(options).built, false); assert.equal(calls.length, 1);
  evidence.sourceHashes["tools/vr-visualizer/native/headset-video.cpp"] = "outdated";
  fs.writeFileSync(evidencePath, JSON.stringify(evidence));
  assert.equal(ensureRecorderBuilt(options).built, true); assert.equal(calls.length, 2);
  fs.unlinkSync(first.binaries.microphone);
  assert.equal(ensureRecorderBuilt(options).built, true); assert.equal(calls.length, 3);
  assert.equal(calls[0].settings.windowsHide, true); assert.equal(calls[0].settings.windowsVerbatimArguments, true);
  assert.deepEqual(calls[0].args, ["/d", "/s", "/c", `"${path.join(directory, "build-recorder.cmd")}"`]);
  const script = fs.readFileSync(path.join(directory, "build-recorder.cmd"), "utf8");
  assert.ok(script.includes('call "C:\\Compiler & SDK\\vcvars64.bat"'));
  assert.ok(script.includes("DisableDelayedExpansion")); assert.ok(script.includes("d3d11.lib dxgi.lib"));
  assert.ok(script.includes("ole32.lib mmdevapi.lib"));
});

test("failed native compilation never creates reusable build evidence", t => {
  const directory = temporaryDirectory(t, "openwhispr-vr-build-fail-");
  assert.throws(() => ensureRecorderBuilt({ platform: "win32", outputDirectory: directory, vcvars: "C:\\vcvars.bat",
    spawnSync: () => ({ status: 2, stdout: "compile failed", stderr: "" }) }), /build failed/u);
  assert.equal(fs.existsSync(path.join(directory, "build-evidence.json")), false);
});

test("native recorder build discovery and batch paths have bounded Windows semantics", () => {
  let calls = 0;
  assert.throws(() => ensureRecorderBuilt({ platform: "linux", spawnSync: () => calls++ }), /requires Windows/u);
  assert.equal(calls, 0); assert.equal(batchPath("C:\\A & B\\tool.exe"), '"C:\\A & B\\tool.exe"');
  for (const value of ['C:\\bad"path', "C:\\bad\npath", "C:\\%TEMP%\\tool", null]) assert.throws(() => batchPath(value), /unsupported/u);
  const expected = "C:\\VS\\VC\\Auxiliary\\Build\\vcvars64.bat";
  assert.equal(visualStudioEnvironment({ env: { "ProgramFiles(x86)": "C:\\Programs" },
    exists: file => file.endsWith("vswhere.exe") || file === expected,
    spawnSync: () => ({ status: 0, stdout: "C:\\VS\r\n", stderr: "" }) }), expected);
});
