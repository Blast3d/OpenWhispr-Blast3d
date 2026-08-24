const { spawn } = require("child_process");
const { killProcess } = require("../utils/process");
const debugLogger = require("./debugLogger");

const MAX_SPEECH_CHARS = 2500;
const DEFAULT_TIMEOUT_MS = 8000;

let activeSpeechProcess = null;

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function normalizeSpeechText(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SPEECH_CHARS);
}

function speakText(text, options = {}) {
  const message = normalizeSpeechText(text);
  if (!message) return Promise.resolve({ success: true, skipped: true });

  if (process.platform !== "win32") {
    return Promise.resolve({ success: false, error: "spoken_feedback_unsupported_platform" });
  }

  if (activeSpeechProcess && options.interrupt !== false) {
    killProcess(activeSpeechProcess, "SIGKILL");
    activeSpeechProcess = null;
  }

  const rate = clampNumber(options.rate, -10, 10, 0);
  const volume = clampNumber(options.volume, 0, 100, 85);
  const estimatedSpeechMs = Math.max(DEFAULT_TIMEOUT_MS, Math.ceil(message.length / 10) * 1000);
  const timeoutMs = clampNumber(options.timeoutMs, 1000, 30000, estimatedSpeechMs);
  const script = `
$ErrorActionPreference = 'Stop'
$text = [Console]::In.ReadToEnd()
if ([string]::IsNullOrWhiteSpace($text)) { exit 0 }
$rate = ${rate}
$volume = ${volume}
try {
  Add-Type -AssemblyName System.Speech
  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $synth.Rate = $rate
  $synth.Volume = $volume
  $synth.Speak($text)
  $synth.Dispose()
  exit 0
} catch {
  $voice = New-Object -ComObject SAPI.SpVoice
  $voice.Rate = $rate
  $voice.Volume = $volume
  [void]$voice.Speak($text)
  exit 0
}
`;

  return new Promise((resolve) => {
    let stderr = "";
    let settled = false;
    let child;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (activeSpeechProcess === child) activeSpeechProcess = null;
      resolve(result);
    };

    try {
      child = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          script,
        ],
        { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] }
      );
    } catch (error) {
      return resolve({ success: false, error: error.message });
    }

    activeSpeechProcess = child;
    const timer = setTimeout(() => {
      killProcess(child, "SIGKILL");
      finish({ success: false, error: "spoken_feedback_timeout" });
    }, timeoutMs);

    child.stderr?.on("data", (data) => {
      stderr += data.toString();
    });
    child.on("error", (error) => finish({ success: false, error: error.message }));
    child.on("close", (code) => {
      const error = stderr.trim();
      if (code === 0) {
        finish({ success: true });
        return;
      }
      debugLogger.warn("Spoken feedback failed", { code, error }, "clipboard");
      finish({ success: false, error: error || `speech exited with code ${code}` });
    });

    child.stdin?.end(message);
  });
}

module.exports = { speakText };