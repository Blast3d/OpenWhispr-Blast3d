const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

if (process.platform !== "win32") process.exit(0);
const test = process.argv.includes("--test");
const root = path.resolve(__dirname, "..");
const dir = path.join(root, "native", "spotify-spectrum");
const bin = path.join(root, "resources", "bin");
const name = test ? "spectrum.test" : "spotify-spectrum";
const output = path.join(bin, name + ".exe");
const sources = [__filename, path.join(dir, name + ".cpp"), path.join(dir, "spectrum.h")];
if (!test && fs.existsSync(output) &&
    sources.every(file => fs.statSync(file).mtimeMs <= fs.statSync(output).mtimeMs)) process.exit(0);

const opts = { cwd: root, windowsHide: true, env: { ...process.env } };
let setup = "";
if (!process.env.VCToolsInstallDir) {
  const vswhere = path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
    "Microsoft Visual Studio", "Installer", "vswhere.exe");
  const vs = fs.existsSync(vswhere) && execFileSync(vswhere,
    ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
      "-property", "installationPath"], { ...opts, encoding: "utf8" }).trim();
  if (!vs) {
    console.warn("Spotify equalizer requires Visual Studio C++ Build Tools and a Windows 11 SDK.");
    process.exit(test ? 1 : 0);
  }
  opts.env.PATH = path.dirname(vswhere) + ";" + process.env.PATH;
  setup = 'call "' + path.join(vs, "VC", "Auxiliary", "Build", "vcvars64.bat") + '" >nul && ';
}
fs.mkdirSync(bin, { recursive: true });
const compile = "cl /nologo /std:c++17 /EHsc /O2 /MT /W4 /utf-8 " +
  `native\\spotify-spectrum\\${name}.cpp /Fo:resources\\bin\\${name}.obj /Fe:resources\\bin\\${name}.exe` +
  (test ? "" : " ole32.lib mmdevapi.lib");
execFileSync("cmd.exe", ["/d", "/s", "/c", '"' + setup + compile + '"'],
  { ...opts, stdio: "inherit", windowsVerbatimArguments: true });
if (test) execFileSync(output, [], { ...opts, stdio: "inherit" });
console.log(test ? "Spectrum tests passed" : "Built Spotify spectrum helper");
