const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { killProcess } = require("../utils/process");
const debugLogger = require("./debugLogger");
const { toSpokenText } = require("./speechTextSanitizer");

const MAX_SPEECH_CHARS = 2500;
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_PIPER_DIR = path.resolve(__dirname, "../../resources/tts/piper");
const DEFAULT_PIPER_EXE = path.join(DEFAULT_PIPER_DIR, "piper", "piper.exe");
const DEFAULT_PIPER_VOICE = path.join(DEFAULT_PIPER_DIR, "voices", "en_US-lessac-high.onnx");

const POWERSHELL_EXE = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const activeSpeechProcesses = new Set();

function trackSpeechProcess(child) {
  if (!child) return;
  activeSpeechProcesses.add(child);
  child.once("close", () => activeSpeechProcesses.delete(child));
  child.once("exit", () => activeSpeechProcesses.delete(child));
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function normalizeSpeechText(text) {
  // toSpokenText runs before the whitespace collapse below because it needs
  // the line structure to tell a heading from a bullet from a code fence.
  return toSpokenText(text)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SPEECH_CHARS);
}

function stopSpeech() {
  const children = Array.from(activeSpeechProcesses);
  children.forEach((child) => killProcess(child, "SIGKILL"));
  activeSpeechProcesses.clear();
  return { success: true, stopped: children.length > 0 };
}

function resolvePiperConfig(options = {}) {
  const exePath =
    options.piperPath || process.env.OPENWHISPR_PIPER_PATH || DEFAULT_PIPER_EXE;
  const voicePath =
    options.piperVoice || process.env.OPENWHISPR_PIPER_VOICE || DEFAULT_PIPER_VOICE;
  return { exePath, voicePath };
}

function isPiperAvailable(options = {}) {
  const { exePath, voicePath } = resolvePiperConfig(options);
  return fs.existsSync(exePath) && fs.existsSync(voicePath);
}

function selectedSpeechBackend(options = {}) {
  return String(
    options.backend || process.env.OPENWHISPR_TTS_BACKEND || "piper"
  ).toLowerCase();
}

// SpeakAsync (not blocking Speak) so this process can notice Electron dying
// and cancel. A blocking Speak() keeps talking after OpenWhispr is gone
// because Windows does not kill the PowerShell child with its parent.
function buildSpeechScript({ rate, volume, parentPid }) {
  return `
$ErrorActionPreference = 'Stop'
$text = [Console]::In.ReadToEnd()
if ([string]::IsNullOrWhiteSpace($text)) { exit 0 }
$rate = ${rate}
$volume = ${volume}
$parentPid = ${parentPid}
function Test-OpenWhisprAlive {
  if ($parentPid -le 0) { return $true }
  return [bool](Get-Process -Id $parentPid -ErrorAction SilentlyContinue)
}
function Wait-WhileSpeaking {
  param([scriptblock]$StillSpeaking, [scriptblock]$Cancel)
  while (& $StillSpeaking) {
    if (-not (Test-OpenWhisprAlive)) {
      & $Cancel
      exit 0
    }
    Start-Sleep -Milliseconds 200
  }
}
try {
  Add-Type -AssemblyName System.Speech
  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $synth.Rate = $rate
  $synth.Volume = $volume
  $prompt = $synth.SpeakAsync($text)
  Wait-WhileSpeaking { -not $prompt.IsCompleted } { $synth.SpeakAsyncCancelAll() }
  $synth.Dispose()
  exit 0
} catch {
  $voice = New-Object -ComObject SAPI.SpVoice
  $voice.Rate = $rate
  $voice.Volume = $volume
  [void]$voice.Speak($text, 1)
  $waitUntil = (Get-Date).AddSeconds(1)
  while ($voice.Status.RunningState -ne 2 -and (Get-Date) -lt $waitUntil) {
    if (-not (Test-OpenWhisprAlive)) {
      [void]$voice.Speak('', 3)
      exit 0
    }
    Start-Sleep -Milliseconds 50
  }
  Wait-WhileSpeaking { $voice.Status.RunningState -eq 2 } { [void]$voice.Speak('', 3) }
  exit 0
}
`;
}

function escapePowerShellSingleQuoted(value) {
  return String(value).replace(/'/g, "''");
}

function buildPiperSpeechScript({ piperPath, voicePath, wavPath, volume, parentPid }) {
  return `
$ErrorActionPreference = 'Stop'
$text = [Console]::In.ReadToEnd()
if ([string]::IsNullOrWhiteSpace($text)) { exit 0 }
$piperPath = '${escapePowerShellSingleQuoted(piperPath)}'
$voicePath = '${escapePowerShellSingleQuoted(voicePath)}'
$wavPath = '${escapePowerShellSingleQuoted(wavPath)}'
$volume = ${volume}
$parentPid = ${parentPid}
function Test-OpenWhisprAlive {
  if ($parentPid -le 0) { return $true }
  return [bool](Get-Process -Id $parentPid -ErrorAction SilentlyContinue)
}
try {
  $previousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $text | & $piperPath --model $voicePath --output_file $wavPath 2>$null
  $piperExitCode = $LASTEXITCODE
  $ErrorActionPreference = $previousErrorActionPreference
  if ($piperExitCode -ne 0 -or -not (Test-Path -LiteralPath $wavPath)) { exit 20 }
  if (-not (Test-OpenWhisprAlive)) { exit 0 }
  Add-Type -AssemblyName System.Windows.Forms
  $player = New-Object System.Media.SoundPlayer $wavPath
  $player.PlaySync()
  $player.Dispose()
  Remove-Item -LiteralPath $wavPath -Force -ErrorAction SilentlyContinue
  exit 0
} finally {
  Remove-Item -LiteralPath $wavPath -Force -ErrorAction SilentlyContinue
}
`;
}

function runPowerShellSpeech(script, message, timeoutMs, label) {
  return new Promise((resolve) => {
    let stderr = "";
    let settled = false;
    let child;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeSpeechProcesses.delete(child);
      resolve(result);
    };

    try {
      child = spawn(
        fs.existsSync(POWERSHELL_EXE) ? POWERSHELL_EXE : "powershell.exe",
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
      return resolve({ success: false, backend: label, error: error.message });
    }

    trackSpeechProcess(child);
    const timer = setTimeout(() => {
      killProcess(child, "SIGKILL");
      finish({ success: false, backend: label, error: "spoken_feedback_timeout" });
    }, timeoutMs);

    child.stderr?.on("data", (data) => {
      stderr += data.toString();
    });
    child.on("error", (error) => finish({ success: false, backend: label, error: error.message }));
    child.on("close", (code) => {
      const error = stderr.trim();
      if (code === 0) {
        finish({ success: true, backend: label });
        return;
      }
      debugLogger.warn("Spoken feedback failed", { backend: label, code, error }, "clipboard");
      finish({ success: false, backend: label, error: error || `speech exited with code ${code}` });
    });

    child.stdin?.end(message);
  });
}

function speakWithSapi(message, options, timeoutMs) {
  const rate = clampNumber(options.rate, -10, 10, 0);
  const volume = clampNumber(options.volume, 0, 100, 85);
  const parentPid = clampNumber(options.parentPid, 1, 2147483647, process.pid);
  const script = buildSpeechScript({ rate, volume, parentPid });
  return runPowerShellSpeech(script, message, timeoutMs, "sapi");
}

function speakWithPiper(message, options, timeoutMs) {
  const { exePath, voicePath } = resolvePiperConfig(options);
  if (!fs.existsSync(exePath) || !fs.existsSync(voicePath)) {
    return Promise.resolve({ success: false, backend: "piper", error: "piper_unavailable" });
  }

  const volume = clampNumber(options.volume, 0, 100, 85);
  const parentPid = clampNumber(options.parentPid, 1, 2147483647, process.pid);
  const wavPath = path.join(
    os.tmpdir(),
    `openwhispr-piper-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.wav`
  );
  const script = buildPiperSpeechScript({
    piperPath: exePath,
    voicePath,
    wavPath,
    volume,
    parentPid,
  });
  return runPowerShellSpeech(script, message, timeoutMs, "piper");
}

async function speakText(text, options = {}) {
  const message = normalizeSpeechText(text);
  if (!message) return { success: true, skipped: true };

  if (process.platform !== "win32") {
    return { success: false, error: "spoken_feedback_unsupported_platform" };
  }

  if (activeSpeechProcesses.size > 0 && options.interrupt !== false) {
    stopSpeech();
  }

  const estimatedSpeechMs = Math.max(DEFAULT_TIMEOUT_MS, Math.ceil(message.length / 10) * 1000);
  const timeoutMs = clampNumber(options.timeoutMs, 1000, 30000, estimatedSpeechMs);
  const backend = selectedSpeechBackend(options);

  if (backend !== "sapi") {
    const piperResult = await speakWithPiper(message, options, timeoutMs);
    if (piperResult.success || options.fallback === false || backend === "piper-only") {
      return piperResult;
    }
    debugLogger.warn("Piper speech failed; falling back to SAPI", piperResult, "clipboard");
  }

  return speakWithSapi(message, options, timeoutMs);
}

module.exports = {
  speakText,
  stopSpeech,
  buildSpeechScript,
  buildPiperSpeechScript,
  isPiperAvailable,
  resolvePiperConfig,
};


