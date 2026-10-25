const path = require("node:path");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");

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
  "question_prompt_mismatch",
  "question_foreground_changed",
  "question_modifier_key_down",
  "question_receipt_unavailable",
  "question_paste_unconfirmed",
  "question_submit_unconfirmed",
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
  {
    action = "focus",
    identity = "",
    expectedQuestionText,
    expectedForegroundWindow,
    appendAtEnd = false,
    submitAnswer = false,
    expectedAnswerText,
  } = {},
  spawnProcess = spawn
) {
  const hwnd = String(targetWindow || "").replace(/^0x/i, "");
  if (
    !/^[0-9a-f]+$/i.test(hwnd) ||
    !["focus", "paste", "probe"].includes(action) ||
    (identity && !/^[0-9a-f]{64}$/.test(identity)) ||
    (action === "paste" && !identity) ||
    (action === "probe" && expectedQuestionText === undefined) ||
    typeof appendAtEnd !== "boolean" ||
    (appendAtEnd && action !== "paste") ||
    typeof submitAnswer !== "boolean" ||
    (submitAnswer &&
      (action !== "paste" ||
        !appendAtEnd ||
        typeof expectedAnswerText !== "string" ||
        !expectedAnswerText.trim() ||
        expectedAnswerText.length > 100000)) ||
    (expectedForegroundWindow !== undefined &&
      (typeof expectedForegroundWindow !== "string" ||
        !/^[0-9a-f]{1,16}$/i.test(expectedForegroundWindow) ||
        !expectedForegroundWindow.replace(/^0+/, ""))) ||
    (expectedQuestionText !== undefined &&
      (typeof expectedQuestionText !== "string" ||
        !expectedQuestionText.trim() ||
        expectedQuestionText.length > 100000))
  ) {
    return Promise.resolve({ success: false, error: "invalid_question_target" });
  }
  return new Promise((resolve) => {
    // Electron reads app.asar; stream that trusted source so the command stays
    // below Windows' argument limit. Only validated identifiers/hashes enter it.
    const source = fs.readFileSync(path.join(__dirname, "windows-codex-question.ps1"), "utf8");
    const promptHash =
      expectedQuestionText === undefined
        ? ""
        : createHash("sha256")
            .update(expectedQuestionText.normalize("NFC").replace(/\s+/gu, " ").trim())
            .digest("hex");
    const answer = submitAnswer
      ? expectedAnswerText.normalize("NFC").replace(/\s+/gu, " ").trim()
      : "";
    const answerHash = answer ? createHash("sha256").update(answer).digest("hex") : "";
    const script =
      `[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false); ` +
      `& ([scriptblock]::Create([Console]::In.ReadToEnd())) -TargetWindow '${hwnd}' -Action '${action}'` +
      (identity ? ` -ExpectedIdentity '${identity}'` : "") +
      (promptHash ? ` -ExpectedPromptHash '${promptHash}'` : "") +
      (expectedForegroundWindow
        ? ` -ExpectedForegroundWindow '${expectedForegroundWindow.toLowerCase()}'`
        : "") +
      (appendAtEnd ? " -AppendAtEnd" : "") +
      (submitAnswer
        ? ` -SubmitAnswer -ExpectedAnswerHash '${answerHash}' -ExpectedAnswerLength ${answer.length}`
        : "");
    const child = spawnProcess(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] }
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
          if (action === "probe") {
            const foreground = result.foregroundWindow;
            if (
              typeof foreground !== "string" ||
              !/^[0-9a-f]{1,16}$/i.test(foreground) ||
              !foreground.replace(/^0+/, "")
            ) {
              resolve({ success: false, error: "question_not_verified" });
              return;
            }
            resolve({
              success: true,
              identity: result.identity,
              foregroundWindow: foreground.replace(/^0+/, "").toLowerCase(),
            });
            return;
          }
          if (submitAnswer) {
            resolve(
              result.submitted === true && result.pasted === true
                ? { success: true, identity: result.identity, pasted: true, submitted: true }
                : { success: false, error: "question_submit_unconfirmed", pasteAttempted: true }
            );
            return;
          }
          resolve({ success: true, identity: result.identity });
          return;
        }
        if (code === 0 && result.success === false && QUESTION_FAILURE_CODES.has(result.error)) {
          resolve({
            success: false,
            error: result.error,
            ...(submitAnswer
              ? {
                  pasteAttempted: result.pasteAttempted === true,
                  pasted: result.pasted === true,
                  submitAttempted: result.submitAttempted === true,
                  submitted: false,
                }
              : {}),
          });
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
    child.stdin?.on("error", () => {
      child.kill?.();
      finish(null);
    });
    try {
      child.stdin?.end(source);
    } catch {
      child.kill?.();
      finish(null);
    }
  });
}

module.exports = {
  QUESTION_ROUTE_TTL_MS,
  isCodexQuestionTarget,
  questionTargetSignature,
  runQuestionAutomation,
};
