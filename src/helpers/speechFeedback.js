const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { createHash } = require("node:crypto");
const { killProcess } = require("../utils/process");
const debugLogger = require("./debugLogger");
const { toSpokenText } = require("./speechTextSanitizer");

const MAX_SPEECH_CHUNK_CHARS = 2500;
const MAX_SPEECH_INPUT_CHARS = 100000;
const DEFAULT_TIMEOUT_MS = 8000;
const PIPER_SYNTHESIS_TIMEOUT_MS = 120000;
const PLAYBACK_GRACE_MS = 10000;
const MAX_PLAYBACK_MS = 30 * 60 * 1000;
const DEFAULT_PIPER_DIR = path.resolve(__dirname, "../../resources/tts/piper");
const DEFAULT_PIPER_EXE = path.join(DEFAULT_PIPER_DIR, "piper", "piper.exe");
const DEFAULT_PIPER_VOICE = path.join(DEFAULT_PIPER_DIR, "voices", "en_US-lessac-high.onnx");
// Claude Code's own replies (its voice as orchestrator) use a male voice when one
// is installed locally. RyanSpeech is CC BY-NC-SA 4.0: download it, never bundle it.
const DEFAULT_CLAUDE_PIPER_VOICE = path.join(DEFAULT_PIPER_DIR, "voices", "en_US-ryan-high.onnx");
const SPEAKER_KIND = /^[a-z][a-z-]{0,31}$/;

function normalizeSpeechSpeaker(options = {}) {
  const speakerRole = options.speakerRole === "helper" ? "helper" : "main";
  const speakerKind =
    typeof options.speakerKind === "string" && SPEAKER_KIND.test(options.speakerKind)
      ? options.speakerKind
      : undefined;
  const field = (value, max) =>
    typeof value === "string" && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value)
      ? value.trim() || undefined
      : undefined;
  const helperSessionId =
    speakerRole === "helper" ? field(options.helperSessionId, 512) : undefined;
  const speakerName = speakerRole === "helper" ? field(options.speakerName, 80) : undefined;
  const speakerId =
    speakerRole !== "helper"
      ? undefined
      : helperSessionId || speakerName
        ? `helper:${createHash("sha256")
            .update(
              JSON.stringify([
                speakerKind || "unknown",
                helperSessionId ? "session" : "name",
                helperSessionId || speakerName,
              ])
            )
            .digest("hex")}`
        : "helper:unknown";
  return { speakerRole, speakerKind, helperSessionId, speakerId, speakerName };
}

const POWERSHELL_EXE = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const activeSpeechProcesses = new Set();
const activePromptSpeech = new Set();
const SPEECH_PIPER_CONFIG = Symbol("speechPiperConfig");
let queuedSpeech = Promise.resolve();
let speechQueueGeneration = 0;
let playbackSequence = 0;
const playbackListeners = new Set();

function onSpeechPlayback(listener) {
  playbackListeners.add(listener);
  return () => playbackListeners.delete(listener);
}

function notifySpeechPlayback(event) {
  for (const listener of playbackListeners) {
    try {
      listener(event);
    } catch (error) {
      debugLogger.warn("Speech visualizer update failed", { error: error.message });
    }
  }
}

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
      Console.WriteLine("OPENWHISPR_PIPER_PLAYING");
      Console.Out.Flush();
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
  return toSpokenText(text).replace(/\s+/g, " ").trim();
}

function splitSpeechText(message) {
  const chunks = [];
  let rest = message;
  while (rest.length > MAX_SPEECH_CHUNK_CHARS) {
    const window = rest.slice(0, MAX_SPEECH_CHUNK_CHARS + 1);
    const sentenceBreaks = [...window.matchAll(/[.!?]\s/g)];
    let end = sentenceBreaks.at(-1)?.index + 1;
    if (!Number.isFinite(end) || end < MAX_SPEECH_CHUNK_CHARS / 2) {
      end = window.lastIndexOf(" ");
    }
    if (end <= 0) {
      end = MAX_SPEECH_CHUNK_CHARS;
      // A very long token may need splitting; retain both UTF-16 halves together.
      if (/[\uD800-\uDBFF]/.test(rest[end - 1])) end -= 1;
    }
    chunks.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function stopSpeech() {
  // A stop command must also discard answers waiting their turn; otherwise a
  // cancelled readback could begin speaking as soon as the current child exits.
  speechQueueGeneration += 1;
  notifySpeechPlayback({ type: "reset" });
  const children = Array.from(activeSpeechProcesses);
  children.forEach((child) => killProcess(child, "SIGKILL"));
  activeSpeechProcesses.clear();
  return { success: true, stopped: children.length > 0 };
}

function claudePiperVoice() {
  const voice =
    String(process.env.OPENWHISPR_CLAUDE_PIPER_VOICE || "").trim() || DEFAULT_CLAUDE_PIPER_VOICE;
  // A missing model or config keeps Claude on the main voice instead of failing.
  return fs.existsSync(voice) && fs.existsSync(`${voice}.json`) ? voice : "";
}

function resolvePiperConfig(options = {}) {
  if (options[SPEECH_PIPER_CONFIG]) return options[SPEECH_PIPER_CONFIG];
  const exePath = options.piperPath || process.env.OPENWHISPR_PIPER_PATH || DEFAULT_PIPER_EXE;
  const mainVoicePath = process.env.OPENWHISPR_PIPER_VOICE || DEFAULT_PIPER_VOICE;
  const leadVoicePath =
    (options.speakerKind === "claude-code" && claudePiperVoice()) || mainVoicePath;
  const voicePath =
    options.speakerRole === "helper"
      ? String(process.env.OPENWHISPR_HELPER_PIPER_VOICE || "").trim()
      : options.piperVoice || leadVoicePath;
  const outputDevice =
    options.piperOutputDevice || process.env.OPENWHISPR_PIPER_OUTPUT_DEVICE || "";
  return {
    exePath,
    voicePath,
    outputDevice,
    // A helper must never sound like the lead it reports to.
    ...(options.speakerRole === "helper" ? { mainVoicePath: leadVoicePath } : {}),
  };
}

function helperPiperConfigError({ exePath, voicePath, mainVoicePath }) {
  if (!voicePath) return "helper_piper_voice_not_configured";
  const sameVoice = (main) =>
    main && path.resolve(main).toLowerCase() === path.resolve(voicePath).toLowerCase();
  // One helper voice serves every lead, so it may match none of their voices.
  if (
    sameVoice(mainVoicePath) ||
    sameVoice(process.env.OPENWHISPR_PIPER_VOICE || DEFAULT_PIPER_VOICE) ||
    sameVoice(claudePiperVoice())
  ) {
    return "helper_piper_voice_not_distinct";
  }
  if (!fs.existsSync(exePath)) return "helper_piper_executable_unavailable";
  if (!fs.existsSync(voicePath)) return "helper_piper_voice_unavailable";
  if (!fs.existsSync(`${voicePath}.json`)) return "helper_piper_voice_config_unavailable";
  return null;
}

function isPiperAvailable(options = {}) {
  const config = resolvePiperConfig(options);
  if (options.speakerRole === "helper") return !helperPiperConfigError(config);
  const { exePath, voicePath } = config;
  return fs.existsSync(exePath) && fs.existsSync(voicePath);
}

function selectedSpeechBackend(options = {}) {
  // Helpers have a deliberately distinct local voice. Never let a global SAPI
  // setting or an ordinary speech option make them impersonate the main agent.
  if (options.speakerRole === "helper") return "piper-only";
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

function buildPiperSpeechScript({
  piperPath,
  voicePath,
  wavPath,
  volume,
  parentPid,
  outputDevice = "",
}) {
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
function Get-OpenWhisprWaveDurationMs {
  param([string]$Path)
  $reader = New-Object System.IO.BinaryReader ([System.IO.File]::OpenRead($Path))
  try {
    if ([System.Text.Encoding]::ASCII.GetString($reader.ReadBytes(4)) -ne 'RIFF') { throw 'Invalid Piper WAV header' }
    [void]$reader.ReadUInt32()
    if ([System.Text.Encoding]::ASCII.GetString($reader.ReadBytes(4)) -ne 'WAVE') { throw 'Invalid Piper WAV format' }
    $byteRate = 0
    $dataSize = -1L
    for ($count = 0; $reader.BaseStream.Position + 8 -le $reader.BaseStream.Length -and $count -lt 128; $count++) {
      $kind = [System.Text.Encoding]::ASCII.GetString($reader.ReadBytes(4))
      $size = [long]$reader.ReadUInt32()
      $body = $reader.BaseStream.Position
      if ($body + $size -gt $reader.BaseStream.Length) { throw 'Incomplete Piper WAV data' }
      if ($kind -eq 'fmt ') {
        if ($size -lt 16 -or $reader.ReadUInt16() -ne 1) { throw 'Piper WAV must be PCM audio' }
        [void]$reader.ReadUInt16()
        [void]$reader.ReadUInt32()
        $byteRate = $reader.ReadUInt32()
      } elseif ($kind -eq 'data') {
        $dataSize = $size
      }
      if ($byteRate -gt 0 -and $dataSize -ge 0) {
        $durationMs = [long][Math]::Ceiling(1000.0 * $dataSize / $byteRate)
        if ($durationMs -gt ${MAX_PLAYBACK_MS}) { throw 'Piper audio exceeds playback limit' }
        return $durationMs
      }
      $reader.BaseStream.Position = $body + $size + ($size % 2)
    }
    throw 'Piper WAV duration unavailable'
  } finally {
    $reader.Dispose()
  }
}
try {
  $previousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $text | & $piperPath --model $voicePath --output_file $wavPath 2>$null
  $piperExitCode = $LASTEXITCODE
  $ErrorActionPreference = $previousErrorActionPreference
  if ($piperExitCode -ne 0 -or -not (Test-Path -LiteralPath $wavPath)) { exit 20 }
  if (-not (Test-OpenWhisprAlive)) { exit 0 }
  $durationMs = Get-OpenWhisprWaveDurationMs $wavPath
  [Console]::Out.WriteLine()
  [Console]::Out.WriteLine('OPENWHISPR_PIPER_READY:' + $durationMs)
  [Console]::Out.Flush()
  if ([string]::IsNullOrWhiteSpace($outputDevice)) {
    Add-Type -AssemblyName System.Windows.Forms
    $player = New-Object System.Media.SoundPlayer $wavPath
    $player.Load()
    [Console]::Out.WriteLine('OPENWHISPR_PIPER_PLAYING')
    [Console]::Out.Flush()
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

function runPowerShellSpeech(
  script,
  message,
  timeoutMs,
  label,
  wavPath,
  speakerRole = "main",
  speaker = {}
) {
  return new Promise((resolve) => {
    let stderr = "";
    let stdout = "";
    let settled = false;
    let child;
    let timer;
    let playbackStarted = false;
    let playbackNotified = false;
    const playbackId = label === "piper" ? ++playbackSequence : null;
    const playbackGeneration = speechQueueGeneration;
    const followWaveDuration = label === "piper" && timeoutMs === undefined;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeSpeechProcesses.delete(child);
      if (playbackId !== null) notifySpeechPlayback({ type: "ended", id: playbackId });
      resolve(result);
    };
    const armTimeout = (delayMs, phase) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        killProcess(child, "SIGKILL");
        debugLogger.warn(
          "Spoken feedback timed out",
          { backend: label, phase, timeoutMs: delayMs },
          "clipboard"
        );
        finish({ success: false, backend: label, error: "spoken_feedback_timeout" });
      }, delayMs);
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
        { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }
      );
    } catch (error) {
      return resolve({ success: false, backend: label, error: error.message });
    }

    trackSpeechProcess(child);
    armTimeout(
      followWaveDuration ? PIPER_SYNTHESIS_TIMEOUT_MS : timeoutMs,
      followWaveDuration ? "synthesis" : "speech"
    );

    child.stdout?.on("data", (data) => {
      if (label !== "piper" || settled || playbackGeneration !== speechQueueGeneration) return;
      // Only retain enough ASCII output to recognize our own stage marker.
      stdout = (stdout + data.toString()).slice(-4096);
      const ready = stdout.match(/(?:^|\n)OPENWHISPR_PIPER_READY:(\d+)\r?\n/);
      if (ready && !playbackStarted) {
        playbackStarted = true;
        const durationMs = Number(ready[1]);
        if (Number.isSafeInteger(durationMs) && durationMs >= 0 && durationMs <= MAX_PLAYBACK_MS) {
          if (followWaveDuration) armTimeout(durationMs + PLAYBACK_GRACE_MS, "playback");
          notifySpeechPlayback({
            type: "ready",
            id: playbackId,
            wavPath,
            durationMs,
            text: message,
            speakerRole,
            ...(speakerRole === "helper"
              ? {
                  speakerId: speaker.speakerId,
                  speakerName: speaker.speakerName,
                  speakerKind: speaker.speakerKind,
                }
              : {}),
          });
          debugLogger.debug(
            "Piper playback ready",
            { durationMs, textLength: message.length },
            "clipboard"
          );
        } else {
          killProcess(child, "SIGKILL");
          finish({ success: false, backend: label, error: "piper_audio_duration_unavailable" });
        }
      }
      if (
        playbackStarted &&
        !playbackNotified &&
        !settled &&
        /(?:^|\n)OPENWHISPR_PIPER_PLAYING\r?\n/.test(stdout)
      ) {
        playbackNotified = true;
        notifySpeechPlayback({ type: "playing", id: playbackId, startedAt: Date.now() });
      }
    });

    child.stderr?.on("data", (data) => {
      stderr = (stderr + data.toString()).slice(-4096);
    });
    child.on("error", (error) => finish({ success: false, backend: label, error: error.message }));
    child.on("close", (code) => {
      if (settled) return;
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
  const config = resolvePiperConfig(options);
  if (options.speakerRole === "helper") {
    const error = helperPiperConfigError(config);
    if (error) return Promise.resolve({ success: false, backend: "piper", error });
  }
  const { exePath, voicePath, outputDevice } = config;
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
  return runPowerShellSpeech(
    script,
    message,
    timeoutMs,
    "piper",
    wavPath,
    options.speakerRole,
    options
  );
}

async function speakTextNow(text, options = {}) {
  if (String(text ?? "").length > MAX_SPEECH_INPUT_CHARS) {
    return { success: false, error: "spoken_feedback_text_too_long" };
  }
  const message = normalizeSpeechText(text);
  if (!message) return { success: true, skipped: true };
  if (message.length > MAX_SPEECH_INPUT_CHARS) {
    return { success: false, error: "spoken_feedback_text_too_long" };
  }

  if (process.platform !== "win32") {
    return { success: false, error: "spoken_feedback_unsupported_platform" };
  }

  // An interrupt also supersedes readbacks admitted but not yet started, when
  // there may be no child process to kill.
  if (options.interrupt !== false) {
    stopSpeech();
  }

  const generation = speechQueueGeneration;
  const backend = selectedSpeechBackend(options);
  const chunks = splitSpeechText(message);
  debugLogger.debug(
    "Spoken feedback queued for playback",
    {
      backend,
      textLength: message.length,
      chunks: chunks.length,
      speakerRole: options.speakerRole === "helper" ? "helper" : "main",
      speakerKind: options.speakerKind || "unspecified",
    },
    "clipboard"
  );
  for (const chunk of chunks) {
    if (generation !== speechQueueGeneration) return { success: true, skipped: true };
    const estimatedSpeechMs = Math.max(DEFAULT_TIMEOUT_MS, Math.ceil(chunk.length / 10) * 1000);
    const hasTimeout = options.timeoutMs != null && Number.isFinite(Number(options.timeoutMs));
    const timeoutMs = hasTimeout
      ? clampNumber(options.timeoutMs, 1000, MAX_PLAYBACK_MS, estimatedSpeechMs)
      : backend === "sapi"
        ? estimatedSpeechMs
        : undefined;
    const result =
      backend === "sapi"
        ? await speakWithSapi(chunk, options, timeoutMs)
        : await speakWithPiper(chunk, options, timeoutMs);
    if (generation !== speechQueueGeneration) return { success: true, skipped: true };
    if (!result.success || result.skipped) return result;
  }
  return { success: true, backend: backend === "sapi" ? "sapi" : "piper" };
}

// Final agent answers can arrive together (for example Hermes and Codex).
// Serialize only callers that opt in: prompts such as "Paused" still need to
// interrupt immediately, while readbacks must never talk over one another.
function speakText(text, options = {}) {
  // Resolve once at request admission, before a FIFO wait or a chunk boundary.
  // Request-local snapshots keep helper/main voices and output endpoints stable
  // without ever swapping the process-wide environment to select a speaker.
  const speaker = normalizeSpeechSpeaker(options);
  const { speakerRole, speakerKind } = speaker;
  const speechOptions = {
    ...options,
    ...speaker,
    backend: selectedSpeechBackend(options),
    [SPEECH_PIPER_CONFIG]: Object.freeze({
      ...resolvePiperConfig({ ...options, speakerRole, speakerKind }),
    }),
  };
  if (speechOptions.queue !== true) {
    const run = speakTextNow(text, speechOptions);
    activePromptSpeech.add(run);
    const release = () => activePromptSpeech.delete(run);
    void run.then(release, release);
    return run;
  }

  const generation = speechQueueGeneration;
  const queuedOptions = { ...speechOptions, queue: false, interrupt: false };
  const run = queuedSpeech
    .catch(() => {})
    .then(async () => {
      // Prompts interrupt immediately without joining this FIFO. Wait for all of
      // their chunks before starting a readback, including a newer prompt that
      // arrived while an earlier one was settling. Only prompt promises are in
      // this set, so a queued readback can never wait for itself.
      while (activePromptSpeech.size > 0) {
        if (generation !== speechQueueGeneration) return { success: true, skipped: true };
        await Promise.allSettled([...activePromptSpeech]);
      }
      if (generation !== speechQueueGeneration) return { success: true, skipped: true };
      return speakTextNow(text, queuedOptions);
    });
  queuedSpeech = run.catch(() => {});
  return run;
}

module.exports = {
  onSpeechPlayback,
  speakText,
  stopSpeech,
  selectedSpeechBackend,
  buildSpeechScript,
  buildPiperSpeechScript,
  isPiperAvailable,
  resolvePiperConfig,
  normalizeSpeechSpeaker,
};
