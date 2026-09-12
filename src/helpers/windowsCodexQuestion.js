const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");

const QUESTION_ROUTE_TTL_MS = 2 * 60 * 1000;
const QUESTION_TARGET_EXES = new Set(["code.exe", "code - insiders.exe", "codium.exe"]);
const QUESTION_FAILURE_CODES = new Set([
  "question_window_not_code",
  "question_window_missing",
  "question_missing_or_ambiguous",
  "question_changed",
  "question_identity_required",
  "question_focus_unconfirmed",
  "question_focus_lost",
]);

function questionTargetSignature(env = process.env) {
  return JSON.stringify([
    env.OPENWHISPR_AUTO_SUBMIT_VSCODE || "",
    env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE || "",
    env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES || "",
    env.OPENWHISPR_DISCORD_CONTACT_ALIAS || "",
  ]);
}

function isCodexQuestionTarget(env = process.env) {
  const mode = (env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE || "").trim().toLowerCase();
  const exes = (env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES || "")
    .toLowerCase()
    .split(",")
    .map((exe) => exe.trim())
    .filter(Boolean);
  return (
    /^true$/i.test(env.OPENWHISPR_AUTO_SUBMIT_VSCODE || "") &&
    ["", "vscode-codex-chat", "vscode-terminal"].includes(mode) &&
    exes.length > 0 &&
    exes.every((exe) => QUESTION_TARGET_EXES.has(exe))
  );
}

function runQuestionAutomation(
  targetWindow,
  { action = "focus", identity = "" } = {},
  spawnProcess = spawn
) {
  const hwnd = String(targetWindow || "").replace(/^0x/i, "");
  if (
    !/^[0-9a-f]+$/i.test(hwnd) ||
    !["focus", "paste"].includes(action) ||
    (identity && !/^[0-9a-f]{64}$/.test(identity)) ||
    (action === "paste" && !identity)
  ) {
    return Promise.resolve({ success: false, error: "invalid_question_target" });
  }
  return new Promise((resolve) => {
    // Electron can read the helper from app.asar; PowerShell cannot use -File
    // against a path inside that archive. Only validated identifiers enter code.
    const source = fs.readFileSync(path.join(__dirname, "windows-codex-question.ps1"), "utf8");
    const script =
      `& {\n${source}\n} -TargetWindow '${hwnd}' -Action '${action}'` +
      (identity ? ` -ExpectedIdentity '${identity}'` : "");
    const child = spawnProcess(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
    );
    let output = "";
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        const result = JSON.parse(output);
        if (code === 0 && result.success === true && /^[0-9a-f]{64}$/.test(result.identity)) {
          resolve({ success: true, identity: result.identity });
          return;
        }
        if (code === 0 && result.success === false && QUESTION_FAILURE_CODES.has(result.error)) {
          resolve({ success: false, error: result.error });
          return;
        }
      } catch {}
      resolve({ success: false, error: "question_not_verified" });
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(null);
    }, 10000);
    child.stdout?.on("data", (data) => {
      output += data.toString();
      if (output.length > 4096) {
        child.kill();
        finish(null);
      }
    });
    child.on("error", () => finish(null));
    child.on("close", finish);
  });
}

module.exports = {
  QUESTION_ROUTE_TTL_MS,
  isCodexQuestionTarget,
  questionTargetSignature,
  runQuestionAutomation,
};
