// Optional, local-only companion to windows-fast-paste. The existing packaging
// glob includes it. An absent companion leaves the guarded PowerShell path intact.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const source = path.resolve(__dirname, "../resources/windows-chat-input.cs");
const binary = path.resolve(__dirname, "../resources/bin/windows-fast-paste-chat.exe");

function compile(output, extra = []) {
  const framework = path.join(process.env.SystemRoot, "Microsoft.NET");
  const dir = ["Framework64", "Framework"]
    .map((name) => path.join(framework, name, "v4.0.30319"))
    .find((p) => fs.existsSync(path.join(p, "csc.exe")));
  if (!dir) throw new Error("Missing .NET Framework compiler");
  const result = spawnSync(path.join(dir, "csc.exe"), [
    "/nologo", "/target:exe", "/optimize+", "/platform:anycpu", "/out:" + output,
    "/r:System.Windows.Forms.dll",
    "/r:" + path.join(dir, "WPF/UIAutomationClient.dll"),
    "/r:" + path.join(dir, "WPF/UIAutomationTypes.dll"),
    ...extra, source,
  ], { windowsHide: true, encoding: "utf8", timeout: 30000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stdout || result.stderr || "Compilation failed");
}

function build() {
  if (process.platform !== "win32") return;
  if (fs.existsSync(binary) && fs.statSync(binary).mtimeMs >=
      Math.max(fs.statSync(source).mtimeMs, fs.statSync(__filename).mtimeMs)) return;
  fs.mkdirSync(path.dirname(binary), { recursive: true });
  const temp = binary + "." + process.pid + ".tmp";
  try {
    compile(temp);
    fs.renameSync(temp, binary);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

if (require.main === module) build();
module.exports = { build, compile };
