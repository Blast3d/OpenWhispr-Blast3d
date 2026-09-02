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
let queuedSpeech = Promise.resolve();
let speechQueueGeneration = 0;

// SoundPlayer can only use Windows' default output.  This small, self-contained
// WinMM player is used when a named Piper endpoint is configured, so readback
// can be sent to a virtual Discord microphone without moving all system audio.
const NAMED_WAVE_OUT_PLAYER_SOURCE = String.raw`
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public static class OpenWhisprWaveOut {
  const uint MMSYSERR_NOERROR = 0;
  const uint WAVERR_STILLPLAYING = 33;
  const uint WAVE_MAPPER = 0xFFFFFFFF;

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct WAVEOUTCAPS {
    public ushort wMid, wPid;
    public uint vDriverVersion;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szPname;
    public uint dwFormats;
    public ushort wChannels, wReserved1;
    public uint dwSupport;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct WAVEFORMATEX {
    public ushort wFormatTag, nChannels;
    public uint nSamplesPerSec, nAvgBytesPerSec;
    public ushort nBlockAlign, wBitsPerSample, cbSize;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct WAVEHDR {
    public IntPtr lpData;
    public uint dwBufferLength, dwBytesRecorded;
    public IntPtr dwUser;
    public uint dwFlags, dwLoops;
    public IntPtr lpNext, reserved;
  }

  [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern uint waveOutGetNumDevs();
  [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern uint waveOutGetDevCaps(uint id, out WAVEOUTCAPS caps, uint size);
  [DllImport("winmm.dll")] static extern uint waveOutOpen(out IntPtr output, uint id, ref WAVEFORMATEX format, IntPtr callback, IntPtr instance, uint flags);
  [DllImport("winmm.dll")] static extern uint waveOutPrepareHeader(IntPtr output, ref WAVEHDR header, uint size);
  [DllImport("winmm.dll")] static extern uint waveOutWrite(IntPtr output, ref WAVEHDR header, uint size);
  [DllImport("winmm.dll")] static extern uint waveOutUnprepareHeader(IntPtr output, ref WAVEHDR header, uint size);
  [DllImport("winmm.dll")] static extern uint waveOutReset(IntPtr output);
  [DllImport("winmm.dll")] static extern uint waveOutClose(IntPtr output);
  [DllImport("winmm.dll")] static extern uint waveOutSetVolume(IntPtr output, uint volume);

  static bool IsParentAlive(int pid) {
    if (pid <= 0) return true;
    try { return !Process.GetProcessById(pid).HasExited; } catch { return false; }
  }

  static uint ResolveDevice(string requested) {
    if (String.IsNullOrWhiteSpace(requested)) return WAVE_MAPPER;
    uint count = waveOutGetNumDevs();
    uint? prefixMatch = null;
    for (uint i = 0; i < count; i++) {
      WAVEOUTCAPS caps;
      if (waveOutGetDevCaps(i, out caps, (uint)Marshal.SizeOf(typeof(WAVEOUTCAPS))) != MMSYSERR_NOERROR) continue;
      string name = (caps.szPname ?? "").Trim();
      if (String.Equals(name, requested, StringComparison.OrdinalIgnoreCase)) return i;
      // WinMM reports some driver endpoints with a longer display name than
      // the Windows sound picker. Allow that display-name prefix only when it
      // identifies one endpoint, never a guess between similarly named ones.
      if (name.StartsWith(requested, StringComparison.OrdinalIgnoreCase)) {
        if (prefixMatch.HasValue) {
          throw new InvalidOperationException("Piper output device is ambiguous: " + requested);
        }
        prefixMatch = i;
      }
    }
    if (prefixMatch.HasValue) return prefixMatch.Value;
    throw new InvalidOperationException("Piper output device was not found: " + requested);
  }

  static void ReadWave(string path, out WAVEFORMATEX format, out byte[] data) {
    using (var reader = new BinaryReader(File.OpenRead(path))) {
      if (new String(reader.ReadChars(4)) != "RIFF") throw new InvalidDataException("Invalid WAV header.");
      reader.ReadUInt32();
      if (new String(reader.ReadChars(4)) != "WAVE") throw new InvalidDataException("Invalid WAV format.");
      format = new WAVEFORMATEX(); data = null;
      while (reader.BaseStream.Position + 8 <= reader.BaseStream.Length) {
        string chunk = new String(reader.ReadChars(4)); uint size = reader.ReadUInt32(); long start = reader.BaseStream.Position;
        if (chunk == "fmt ") {
          format.wFormatTag = reader.ReadUInt16(); format.nChannels = reader.ReadUInt16();
          format.nSamplesPerSec = reader.ReadUInt32(); format.nAvgBytesPerSec = reader.ReadUInt32();
          format.nBlockAlign = reader.ReadUInt16(); format.wBitsPerSample = reader.ReadUInt16();
          format.cbSize = size > 16 ? reader.ReadUInt16() : (ushort)0;
        } else if (chunk == "data") {
          data = reader.ReadBytes((int)size);
        }
        reader.BaseStream.Position = start + size + (size % 2);
      }
      if (format.wFormatTag != 1 || data == null) throw new InvalidDataException("Piper WAV must be PCM audio.");
    }
  }

  public static void Play(string path, string deviceName, int percent, int parentPid) {
    WAVEFORMATEX format; byte[] data; ReadWave(path, out format, out data);
    IntPtr output = IntPtr.Zero; GCHandle pinned = new GCHandle(); bool prepared = false;
    WAVEHDR header = new WAVEHDR();
    try {
      uint result = waveOutOpen(out output, ResolveDevice(deviceName), ref format, IntPtr.Zero, IntPtr.Zero, 0);
      if (result != MMSYSERR_NOERROR) throw new InvalidOperationException("Could not open Piper output device (WinMM " + result + ").");
      uint level = (uint)(Math.Max(0, Math.Min(100, percent)) * 65535 / 100);
      waveOutSetVolume(output, level | (level << 16));
      pinned = GCHandle.Alloc(data, GCHandleType.Pinned);
      header.lpData = pinned.AddrOfPinnedObject(); header.dwBufferLength = (uint)data.Length;
      uint headerSize = (uint)Marshal.SizeOf(typeof(WAVEHDR));
      result = waveOutPrepareHeader(output, ref header, headerSize);
      if (result != MMSYSERR_NOERROR) throw new InvalidOperationException("Could not prepare Piper audio (WinMM " + result + ").");
      prepared = true;
      result = waveOutWrite(output, ref header, headerSize);
      if (result != MMSYSERR_NOERROR) throw new InvalidOperationException("Could not play Piper audio (WinMM " + result + ").");
      while (true) {
        if (!IsParentAlive(parentPid)) waveOutReset(output);
        result = waveOutUnprepareHeader(output, ref header, headerSize);
        if (result == MMSYSERR_NOERROR) break;
        if (result != WAVERR_STILLPLAYING) throw new InvalidOperationException("Piper audio stopped unexpectedly (WinMM " + result + ").");
        Thread.Sleep(50);
      }
      prepared = false;
    } finally {
      if (output != IntPtr.Zero) {
        if (prepared) { waveOutReset(output); waveOutUnprepareHeader(output, ref header, (uint)Marshal.SizeOf(typeof(WAVEHDR))); }
        waveOutClose(output);
      }
      if (pinned.IsAllocated) pinned.Free();
    }
  }
}
`;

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
  // A stop command must also discard answers waiting their turn; otherwise a
  // cancelled readback could begin speaking as soon as the current child exits.
  speechQueueGeneration += 1;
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
  const outputDevice =
    options.piperOutputDevice || process.env.OPENWHISPR_PIPER_OUTPUT_DEVICE || "";
  return { exePath, voicePath, outputDevice };
}

function isPiperAvailable(options = {}) {
  const { exePath, voicePath } = resolvePiperConfig(options);
  return fs.existsSync(exePath) && fs.existsSync(voicePath);
}

function selectedSpeechBackend(options = {}) {
  return String(
    options.backend || process.env.OPENWHISPR_TTS_BACKEND || "piper-only"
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

function buildPiperSpeechScript({ piperPath, voicePath, wavPath, volume, parentPid, outputDevice = "" }) {
  return `
$ErrorActionPreference = 'Stop'
$text = [Console]::In.ReadToEnd()
if ([string]::IsNullOrWhiteSpace($text)) { exit 0 }
$piperPath = '${escapePowerShellSingleQuoted(piperPath)}'
$voicePath = '${escapePowerShellSingleQuoted(voicePath)}'
$wavPath = '${escapePowerShellSingleQuoted(wavPath)}'
$volume = ${volume}
$parentPid = ${parentPid}
$outputDevice = '${escapePowerShellSingleQuoted(outputDevice)}'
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
  if ([string]::IsNullOrWhiteSpace($outputDevice)) {
    Add-Type -AssemblyName System.Windows.Forms
    $player = New-Object System.Media.SoundPlayer $wavPath
    $player.PlaySync()
    $player.Dispose()
  } else {
    Add-Type -TypeDefinition @'
${NAMED_WAVE_OUT_PLAYER_SOURCE}
'@
    [OpenWhisprWaveOut]::Play($wavPath, $outputDevice, $volume, $parentPid)
  }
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
  const { exePath, voicePath, outputDevice } = resolvePiperConfig(options);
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
    outputDevice,
  });
  return runPowerShellSpeech(script, message, timeoutMs, "piper");
}

async function speakTextNow(text, options = {}) {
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

  if (backend === "sapi") {
    return speakWithSapi(message, options, timeoutMs);
  }

  return speakWithPiper(message, options, timeoutMs);
}

// Final agent answers can arrive together (for example Hermes and Codex).
// Serialize only callers that opt in: prompts such as "Paused" still need to
// interrupt immediately, while readbacks must never talk over one another.
function speakText(text, options = {}) {
  if (options.queue !== true) return speakTextNow(text, options);

  const generation = speechQueueGeneration;
  const queuedOptions = { ...options, queue: false, interrupt: false };
  const run = queuedSpeech.catch(() => {}).then(() => {
    if (generation !== speechQueueGeneration) return { success: true, skipped: true };
    return speakTextNow(text, queuedOptions);
  });
  queuedSpeech = run.catch(() => {});
  return run;
}

module.exports = {
  speakText,
  stopSpeech,
  selectedSpeechBackend,
  buildSpeechScript,
  buildPiperSpeechScript,
  isPiperAvailable,
  resolvePiperConfig,
};


