// Optional --speech extension of desktopVoiceWindows.cjs, using the installed
// local model and generated audio. No microphone, network provider or download.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const ParakeetWsServer = require("../../src/helpers/parakeetWsServer");
const { resolveDesktopCommand } = require("../../src/helpers/spokenCommands");
const { createDesktopVoiceCapture } = require("../../src/helpers/desktopVoiceCapture");

function synthesize(phrase) {
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Speech",
    "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
    "$s.SelectVoice('Microsoft David Desktop')",
    "$pcm = New-Object System.IO.MemoryStream",
    "$s.SetOutputToAudioStream($pcm, [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,16,1))",
    "$s.Speak($env:DESKTOP_VOICE_TEST_PHRASE)",
    "$s.SetOutputToNull()",
    "[Console]::Write([Convert]::ToBase64String($pcm.ToArray()))",
    "$s.Dispose()",
  ].join("; ");
  const encoded = execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      windowsHide: true,
      timeout: 10000,
      encoding: "ascii",
      env: { ...process.env, DESKTOP_VOICE_TEST_PHRASE: phrase },
    }
  );
  return Buffer.from(encoded, "base64");
}

async function checkLocalSpeech({ fixture, service, firstBadge }) {
  const model = "nemotron-3.5-asr-streaming-0.6b";
  const dir = path.join(process.env.USERPROFILE, ".cache/openwhispr/parakeet-models", model);
  const server = new ParakeetWsServer();
  const capture = createDesktopVoiceCapture({
    commandsEnabled: () => true,
    allowed: () => true,
    send: (op) => service.handle(op),
  });
  try {
    server.cachedBinaryPaths.online = path.resolve(
      __dirname,
      "../../resources/bin/sherpa-onnx-online-ws-win32-x64.exe"
    );
    await server.start(model, dir, "online");
    for (const command of ["show controls", "click number one"]) {
      await fixture.probe();
      if (command.startsWith("click")) assert.ok(firstBadge(), "The test target must be badge 1");
      const audio = synthesize("Clanker desktop " + command);
      capture.begin(randomUUID());
      const stream = server.createOnlineStream({ onUpdate: (text) => capture.preview(text) });
      // Real-time, 100 ms frames plus a fixed 800 ms tail. This bypasses the mic
      // and the silence detector, so only measure from the confirmed transcript.
      const frames = Buffer.concat([audio, Buffer.alloc(25600)]);
      for (let offset = 0; offset < frames.length; offset += 3200) {
        stream.sendPcm16(frames.subarray(offset, offset + 3200));
        await wait(100);
      }
      const { text, truncated } = await stream.finish();
      const start = performance.now();
      assert.equal(truncated, false);
      assert.equal(resolveDesktopCommand(text)?.commandText.toLowerCase(), command);
      await fixture.probe();
      const reply = await capture.finish({ rawText: text, text, success: true });
      assert.ok(reply.ok, reply.error);
      if (command.startsWith("click")) {
        await fixture.expect("click");
        assert.equal(fixture.clicks.length, 1);
        console.log(
          "Local ASR final to observed click including foreground check (ms)",
          (fixture.clicks[0] - start).toFixed(1)
        );
      }
    }
  } finally {
    capture.cancel();
    await server.stop();
  }
}

module.exports = { checkLocalSpeech };
