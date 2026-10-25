"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const outputDirectory = path.join(root, "output", "vr-recorder-bin");
const nativeDirectory = path.join(__dirname, "native");
const targets = [
  { name: "headset-video", source: path.join(nativeDirectory, "headset-video.cpp"), flags: "/EHsc /std:c++17", libraries: "d3d11.lib dxgi.lib" },
  { name: "microphone", source: path.join(nativeDirectory, "microphone.cpp"), flags: "/EHsc /std:c++17", libraries: "ole32.lib uuid.lib propsys.lib avrt.lib" },
  { name: "system-audio", source: path.join(root, "resources", "windows-system-audio-helper.c"), flags: "", libraries: "ole32.lib mmdevapi.lib" },
  { name: "firefox-window", source: path.join(nativeDirectory, "firefox-window.cpp"), flags: "/EHsc /std:c++17", libraries: "windowsapp.lib d3d11.lib dxgi.lib dwmapi.lib windowscodecs.lib ole32.lib oleaut32.lib user32.lib gdi32.lib" },
];

function buildInputs() {
  const files = [...targets.map(target => target.source), path.join(nativeDirectory, "openvr.h"), __filename];
  return Object.fromEntries(files.map(file => [path.relative(root, file).replaceAll(path.sep, "/"), crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")]));
}

function binaries(directory) {
  return Object.fromEntries(targets.map(target => [target.name, path.join(directory, `${target.name}.exe`)]));
}

function batchPath(value) {
  if (typeof value !== "string" || /["\r\n%]/u.test(value)) throw new Error("Recorder build path contains unsupported characters.");
  return `"${value}"`;
}

function visualStudioEnvironment(options = {}) {
  const env = options.env || process.env, exists = options.exists || fs.existsSync, run = options.spawnSync || spawnSync;
  const programFiles = env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const installed = path.win32.join(programFiles, "Microsoft Visual Studio", "2022", "BuildTools", "VC", "Auxiliary", "Build", "vcvars64.bat");
  if (exists(installed)) return installed;
  const vswhere = path.win32.join(programFiles, "Microsoft Visual Studio", "Installer", "vswhere.exe");
  if (!exists(vswhere)) throw new Error("Visual Studio C++ Build Tools were not found.");
  const result = run(vswhere, ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"],
    { encoding: "utf8", windowsHide: true, timeout: 10000 });
  const installation = result.status === 0 ? String(result.stdout || "").split(/\r?\n/u)[0].trim() : "";
  const file = installation && path.win32.join(installation, "VC", "Auxiliary", "Build", "vcvars64.bat");
  if (!file || !exists(file)) throw new Error("Visual Studio C++ Build Tools were not found.");
  return file;
}

function buildRecorder(options = {}) {
  if ((options.platform || process.platform) !== "win32") throw new Error("Native VR recording requires Windows.");
  const directory = options.outputDirectory || outputDirectory, run = options.spawnSync || spawnSync;
  const environment = options.vcvars || visualStudioEnvironment(options);
  for (const target of targets) if (!fs.statSync(target.source).isFile()) throw new Error(`Recorder source is missing: ${target.name}`);
  const sourceHashes = buildInputs();
  fs.mkdirSync(directory, { recursive: true });
  const lines = ["@echo off", "setlocal DisableDelayedExpansion", `call ${batchPath(environment)} >nul`, "if errorlevel 1 exit /b %errorlevel%"];
  for (const target of targets) {
    const binary = path.join(directory, `${target.name}.exe`), object = path.join(directory, `${target.name}.obj`);
    lines.push(`cl.exe /nologo /O2 /W3 ${target.flags} ${batchPath(target.source)} /Fo:${batchPath(object)} /Fe:${batchPath(binary)} /link ${target.libraries}`,
      "if errorlevel 1 exit /b %errorlevel%");
  }
  const batch = path.join(directory, "build-recorder.cmd");
  fs.writeFileSync(batch, lines.join("\r\n") + "\r\n", "utf8");
  const result = run(process.env.ComSpec || "C:\\Windows\\System32\\cmd.exe", ["/d", "/s", "/c", `"${batch}"`],
    { cwd: root, encoding: "utf8", windowsHide: true, windowsVerbatimArguments: true, timeout: 120000, maxBuffer: 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Native VR recorder build failed.\n${String(result.stderr || result.stdout || result.error?.message || "Compiler unavailable").slice(-12000)}`);
  const outputs = binaries(directory);
  for (const binary of Object.values(outputs)) if (!fs.statSync(binary).isFile()) throw new Error("Native VR recorder build did not produce all helpers.");
  if (JSON.stringify(sourceHashes) !== JSON.stringify(buildInputs())) throw new Error("Native VR recorder sources changed while they were compiling; build again.");
  const evidence = path.join(directory, "build-evidence.json"), temporary = `${evidence}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify({ schemaVersion: 1, sourceHashes, builtAt: new Date().toISOString() }, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
    fs.renameSync(temporary, evidence);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  return { directory, binaries: outputs, built: true };
}

function ensureRecorderBuilt(options = {}) {
  if ((options.platform || process.platform) !== "win32") throw new Error("Native VR recording requires Windows.");
  const directory = options.outputDirectory || outputDirectory, outputs = binaries(directory), evidence = path.join(directory, "build-evidence.json");
  const sourceHashes = buildInputs();
  try {
    if (fs.statSync(evidence).size <= 65536) {
      const previous = JSON.parse(fs.readFileSync(evidence, "utf8"));
      if (previous.schemaVersion === 1 && JSON.stringify(previous.sourceHashes) === JSON.stringify(sourceHashes) &&
          Object.values(outputs).every(binary => fs.statSync(binary).isFile())) return { directory, binaries: outputs, built: false };
    }
  } catch { /* Missing or stale local build evidence requires compilation. */ }
  return buildRecorder(options);
}

module.exports = { buildRecorder, ensureRecorderBuilt, visualStudioEnvironment, batchPath };
if (require.main === module) {
  try { process.stdout.write(JSON.stringify({ status: "built", ...buildRecorder() }) + "\n"); }
  catch (error) { process.stderr.write(error.message + "\n"); process.exitCode = 1; }
}
