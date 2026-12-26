const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const vm = require("node:vm");
const { WebSocketServer } = require("ws");
const ParakeetWsServer = require("../../src/helpers/parakeetWsServer");
const { loadAudioManager } = require("./harness/audioManager");

// Exercise the registered stop callback without booting Electron, the model or a microphone.
function stopPreview(stream) {
  const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
  const start = source.indexOf('ipcMain.handle("stop-dictation-preview"');
  const end = source.indexOf("ipcMain.handle(", start + 1);
  return vm.runInNewContext(source.slice(start, end), {
    ipcMain: { handle: (_, callback) => callback },
    clearInterval,
    dictationPreviewMode: true,
    dictationPreviewTimer: null,
    dictationPreviewDisplay: false,
    dictationPreviewStream: stream,
    dictationPreviewGen: 1,
    resetDictationPreviewState() {},
  });
}

test("local online desktop control requires both Done! and a complete audio flush", async (t) => {
  const raw = "Clanker desktop show controls";
  const { window, createManager, vite } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-desktop-online-",
    settingsKey: "__desktopOnlineSettings",
    settings: {
      useLocalWhisper: true,
      localTranscriptionProvider: "nvidia",
      parakeetModel: "nemotron-3.5-asr-streaming-0.6b",
      handsFreeSpokenCommands: true,
    },
  });
  const { createDesktopVoiceCapture } = await vite.ssrLoadModule("/helpers/desktopVoiceCapture.js");
  const ws = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(ws, "listening");
  t.after(() => new Promise((resolve) => ws.close(resolve)));
  const server = Object.assign(new ParakeetWsServer(), {
    ready: true,
    process: { pid: 1 },
    port: ws.address().port,
    modelRuntime: "online",
  });
  for (const mode of ["done", "disconnect", "flush-timeout"]) {
    ws.once("connection", (socket) => {
      socket.on("message", (data, binary) => {
        if (binary) socket.send(JSON.stringify({ text: raw, segment: 0, is_final: false }));
        else if (data.toString() === "Done") {
          if (mode === "disconnect") socket.close();
          else socket.send("Done!");
        }
      });
    });
    const sent = [];
    const capture = createDesktopVoiceCapture({
      commandsEnabled: () => true,
      allowed: () => true,
      send: async ({ kind }) => sent.push(kind),
    });
    capture.begin(mode);
    const stream = server.createOnlineStream({ onUpdate: capture.preview });
    stream.sendPcm16(Buffer.alloc(3200));
    const stop = stopPreview(stream);
    window.electronAPI.stopDictationPreview = () => stop({}, { flushed: mode !== "flush-timeout" });
    window.electronAPI.transcribeLocalParakeet = async () => ({ success: true, text: raw });
    let result;
    const manager = createManager({
      desktopVoiceCapture: capture,
      micRecovery: { stop() {} },
      teardownSpeechGate() {},
      _batchSegments: [],
      _receivedAudioData: true,
      _streamingCommitActive: true,
      recordingStartTime: Date.now() - 1500,
      getEffectiveSttLanguage: () => "en",
      finalizeChineseScript: async (text) => text,
      onTranscriptionComplete: (value) => {
        result = value;
      },
      onError: assert.fail,
    });
    await manager.finalizeBatchRecording(new Blob([Buffer.alloc(4096)]));
    assert.equal(result.rawText, raw);
    assert.equal(result.desktopCaptureId, mode);
    assert.equal(!!result.unconfirmedTranscript, mode !== "done");
    await capture.finish(result);
    assert.deepEqual(sent, ["preview", mode === "done" ? "execute" : "cancel"]);
  }
});
