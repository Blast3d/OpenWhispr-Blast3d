const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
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

test("piper availability checks the configured binary and voice", () => {
  assert.equal(
    isPiperAvailable({ piperPath: __filename, piperVoice: __filename }),
    true
  );
  assert.equal(
    isPiperAvailable({ piperPath: __filename, piperVoice: `${__filename}.missing` }),
    false
  );
});

test("piper config has local resource defaults", () => {
  const config = resolvePiperConfig();
  assert.match(config.exePath, /resources[\\/]tts[\\/]piper[\\/]piper[\\/]piper\.exe$/);
  assert.match(config.voicePath, /resources[\\/]tts[\\/]piper[\\/]voices[\\/]en_US-lessac-high\.onnx$/);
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

test("Piper failure does not fall back to SAPI", async () => {
  const result = await speakText("No SAPI fallback", {
    backend: "piper",
    piperPath: "C:\\missing\\piper.exe",
    piperVoice: "C:\\missing\\voice.onnx",
  });

  assert.equal(result.success, false);
  assert.equal(result.backend, "piper");
  assert.equal(result.error, "piper_unavailable");
});