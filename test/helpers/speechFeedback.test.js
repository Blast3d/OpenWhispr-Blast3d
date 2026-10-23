const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = Module._load;
const speechModulePath = require.resolve("../../src/helpers/speechFeedback");
const speechProcesses = [];
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "child_process" && parent?.filename === speechModulePath) {
    return {
      ...originalLoad.call(this, request, parent, isMain),
      spawn: (command) => {
        speechProcesses.push(command);
        throw new Error("Speech processes must not launch from this fixture.");
      },
    };
  }
  if (request === "electron") {
    return {
      app: {
        isPackaged: false,
        isReady: () => false,
        getPath: () => process.cwd(),
        getAppPath: () => process.cwd(),
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const {
  buildSpeechScript,
  buildPiperSpeechScript,
  isPiperAvailable,
  resolvePiperConfig,
  stopSpeech,
  speakText,
  selectedSpeechBackend,
} = require("../../src/helpers/speechFeedback");

function usePlatform(t, platform) {
  const descriptor = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...descriptor, value: platform });
  t.after(() => Object.defineProperty(process, "platform", descriptor));
}

test("speech script speaks asynchronously and cancels if OpenWhispr is gone", () => {
  const script = buildSpeechScript({ rate: 0, volume: 85, parentPid: 4242 });
  assert.match(script, /\$parentPid = 4242/);
  assert.match(script, /SpeakAsync\(\$text\)/);
  assert.match(script, /SpeakAsyncCancelAll/);
  assert.match(script, /Get-Process -Id \$parentPid/);
  assert.doesNotMatch(script, /\$synth\.Speak\(\$text\)/);
  assert.match(script, /\$voice\.Speak\(\$text, 1\)/);
});

test("piper speech script runs piper, plays the wav, and cleans up", () => {
  const script = buildPiperSpeechScript({
    piperPath: "C:\\Tools\\Piper's\\piper.exe",
    voicePath: "C:\\Voices\\voice.onnx",
    wavPath: "C:\\Temp\\speech.wav",
    volume: 85,
    parentPid: 4242,
  });

  assert.match(script, /\$piperPath = 'C:\\Tools\\Piper''s\\piper.exe'/);
  assert.match(script, /\$ErrorActionPreference = 'Continue'/);
  assert.match(script, /--model \$voicePath --output_file \$wavPath/);
  assert.match(script, /System\.Media\.SoundPlayer/);
  assert.match(script, /PlaySync\(\)/);
  assert.match(script, /Remove-Item -LiteralPath \$wavPath/);
  assert.match(script, /Get-Process -Id \$parentPid/);
});

test("piper speech script can target a named Windows output device", () => {
  const script = buildPiperSpeechScript({
    piperPath: "C:\\Tools\\piper.exe",
    voicePath: "C:\\Voices\\voice.onnx",
    wavPath: "C:\\Temp\\speech.wav",
    volume: 85,
    parentPid: 4242,
    outputDevice: "Voicemeeter Input",
  });

  assert.match(script, /\$outputDevice = 'Voicemeeter Input'/);
  assert.match(script, /class OpenWhisprWaveOut/);
  assert.match(script, /waveOutOpen/);
  assert.match(script, /name\.StartsWith\(requested, StringComparison\.OrdinalIgnoreCase\)/);
  assert.match(
    script,
    /\[OpenWhisprWaveOut\]::Play\(\$wavPath, \$outputDevice, \$volume, \$parentPid\)/
  );
});

test("piper availability checks the configured binary and voice", () => {
  assert.equal(isPiperAvailable({ piperPath: __filename, piperVoice: __filename }), true);
  assert.equal(
    isPiperAvailable({ piperPath: __filename, piperVoice: `${__filename}.missing` }),
    false
  );
});

test("piper config has local resource defaults", () => {
  const config = resolvePiperConfig();
  assert.match(config.exePath, /resources[\\/]tts[\\/]piper[\\/]piper[\\/]piper\.exe$/);
  assert.match(
    config.voicePath,
    /resources[\\/]tts[\\/]piper[\\/]voices[\\/]en_US-lessac-high\.onnx$/
  );
  assert.equal(config.outputDevice, "");
});

test("piper config accepts an explicit output-device name", () => {
  assert.equal(
    resolvePiperConfig({ piperOutputDevice: "Voicemeeter Input" }).outputDevice,
    "Voicemeeter Input"
  );
});

test("Claude Code replies use the Claude voice and its helpers stay distinct from it", (t) => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-claude-voice-"));
  const names = [
    "OPENWHISPR_CLAUDE_PIPER_VOICE",
    "OPENWHISPR_PIPER_VOICE",
    "OPENWHISPR_HELPER_PIPER_VOICE",
  ];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const voice = (name) => {
    const file = path.join(dir, `${name}.onnx`);
    fs.writeFileSync(file, "model");
    fs.writeFileSync(`${file}.json`, "{}");
    return file;
  };
  const claude = voice("en_US-ryan-high");
  const main = voice("en_GB-cori-high");
  const helper = voice("en_US-lessac-high");
  process.env.OPENWHISPR_CLAUDE_PIPER_VOICE = claude;
  process.env.OPENWHISPR_PIPER_VOICE = main;
  process.env.OPENWHISPR_HELPER_PIPER_VOICE = helper;

  assert.equal(resolvePiperConfig({ speakerKind: "claude-code" }).voicePath, claude);
  assert.equal(resolvePiperConfig({ speakerKind: "codex" }).voicePath, main);
  assert.equal(resolvePiperConfig().voicePath, main);
  assert.equal(
    resolvePiperConfig({ speakerKind: "claude-code", piperVoice: main }).voicePath,
    main,
    "an explicit voice still wins"
  );
  const claudeHelper = resolvePiperConfig({ speakerRole: "helper", speakerKind: "claude-code" });
  assert.equal(claudeHelper.voicePath, helper);
  assert.equal(claudeHelper.mainVoicePath, claude);
  assert.equal(
    isPiperAvailable({ piperPath: __filename, speakerRole: "helper", speakerKind: "claude-code" }),
    true
  );
  process.env.OPENWHISPR_HELPER_PIPER_VOICE = claude;
  assert.equal(
    isPiperAvailable({ piperPath: __filename, speakerRole: "helper", speakerKind: "claude-code" }),
    false,
    "a Claude helper may not borrow Claude's own voice"
  );
  assert.equal(
    isPiperAvailable({ piperPath: __filename, speakerRole: "helper", speakerKind: "codex" }),
    false,
    "the shared helper voice may not sound like any lead, Codex helpers included"
  );

  fs.rmSync(`${claude}.json`);
  assert.equal(
    resolvePiperConfig({ speakerKind: "claude-code" }).voicePath,
    main,
    "an incomplete Claude voice falls back to the main voice"
  );
});

test("stopSpeech is a no-op when nothing is speaking", () => {
  assert.deepEqual(stopSpeech(), { success: true, stopped: false });
});

test("speech backend defaults to piper-only so SAPI is opt-in", () => {
  const previous = process.env.OPENWHISPR_TTS_BACKEND;
  delete process.env.OPENWHISPR_TTS_BACKEND;
  try {
    assert.equal(selectedSpeechBackend(), "piper-only");
  } finally {
    if (previous === undefined) {
      delete process.env.OPENWHISPR_TTS_BACKEND;
    } else {
      process.env.OPENWHISPR_TTS_BACKEND = previous;
    }
  }
});

test("speech backend still permits explicit SAPI when requested", () => {
  assert.equal(selectedSpeechBackend({ backend: "sapi" }), "sapi");
});

test("Windows Piper failure does not fall back to SAPI", async (t) => {
  usePlatform(t, "win32");
  const previousProcesses = speechProcesses.length;
  const result = await speakText("No SAPI fallback", {
    backend: "piper",
    piperPath: "C:\\missing\\piper.exe",
    piperVoice: "C:\\missing\\voice.onnx",
  });

  assert.equal(result.success, false);
  assert.equal(result.backend, "piper");
  assert.equal(result.error, "piper_unavailable");
  assert.equal(speechProcesses.length, previousProcesses);
});

for (const platform of ["linux", "darwin"]) {
  test(`${platform} speech is rejected before either Windows backend starts`, async (t) => {
    usePlatform(t, platform);
    const previousProcesses = speechProcesses.length;
    for (const backend of ["piper", "sapi"]) {
      const result = await speakText("No speech process on this platform", {
        backend,
        piperPath: __filename,
        piperVoice: __filename,
      });
      assert.deepEqual(result, {
        success: false,
        error: "spoken_feedback_unsupported_platform",
      });
    }
    assert.equal(speechProcesses.length, previousProcesses);
  });
}

test.after(() => {
  Module._load = originalLoad;
  delete require.cache[speechModulePath];
});
