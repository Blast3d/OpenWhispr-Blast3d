const assert = require("node:assert/strict");
const test = require("node:test");
const { loadAudioManager } = require("./harness/audioManager");
const { installMicCaptureGlobals } = require("../lib/rendererTestHarness");

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

async function harness(t, { retry = false } = {}) {
  const { createManager } = await loadAudioManager(t, {
    cachePrefix: "ow-streaming-start-ownership-",
    settingsKey: "__streamingStartOwnershipSettings",
  });
  const entered = deferred();
  const gate = deferred();
  let preparations = 0;
  const manager = createManager({
    isRecording: false,
    isProcessing: false,
    isStreaming: false,
    _streamingStartSettlementWaiters: [],
    preparedMicCapture: {
      take: async () => null,
      prepare: async () => {
        preparations++;
        return null;
      },
    },
    isRecordingAllowedByPolicy: () => true,
    getAudioConstraints: async (forceDefaultMic) => {
      if (!retry || forceDefaultMic) {
        entered.resolve();
        await gate.promise;
      }
      return { audio: true };
    },
    _acquireCaptureStream: async () => {
      const error = new Error("synthetic unavailable microphone");
      error.name = retry ? "OverconstrainedError" : "NotAllowedError";
      throw error;
    },
    cleanupStreaming: async () => {},
    getStreamingProviderName: () => "synthetic",
  });
  return { manager, entered, gate, preparations: () => preparations };
}

test("a streaming default-microphone retry retains acquisition ownership until it settles", async (t) => {
  const h = await harness(t, { retry: true });
  const pending = h.manager.startStreamingRecording();
  await h.entered.promise;
  await Promise.resolve();
  await Promise.resolve();
  const sharedGuard = Boolean(h.manager._startInProgress);
  const streamingGuard = h.manager.streamingStartInProgress;
  await h.manager.prepareMicCapture();
  h.gate.resolve();
  assert.equal(await pending, false);
  assert.equal(streamingGuard, true);
  assert.equal(sharedGuard, true);
  assert.equal(h.preparations(), 0);
  assert.equal(h.manager._startInProgress, false);
});

test("a duplicate streaming start cannot release the original acquisition guard", async (t) => {
  const h = await harness(t);
  const pending = h.manager.startStreamingRecording();
  await h.entered.promise;
  const duplicate = await h.manager.startStreamingRecording();
  const sharedGuard = Boolean(h.manager._startInProgress);
  await h.manager.prepareMicCapture();
  h.gate.resolve();
  assert.equal(await pending, false);
  assert.equal(duplicate, false);
  assert.equal(sharedGuard, true);
  assert.equal(h.preparations(), 0);
  assert.equal(h.manager._startInProgress, false);
});

test("teardown after prepared-stream transfer releases it before allocating a persistent audio context", async (t) => {
  const { createManager, vite } = await loadAudioManager(t, {
    cachePrefix: "ow-streaming-prepared-teardown-",
    settingsKey: "__streamingPreparedTeardownSettings",
  });
  installMicCaptureGlobals(t);
  const { PreparedMicCapture } = await vite.ssrLoadModule("/helpers/preparedMicCapture.js");
  let contextsCreated = 0;
  let trackStops = 0;
  const BaseContext = globalThis.AudioContext;
  globalThis.AudioContext = class extends BaseContext {
    constructor() {
      super();
      contextsCreated++;
    }
    async close() {
      this.state = "closed";
    }
  };
  const stream = {
    getAudioTracks: () => [],
    getTracks: () => [
      {
        stop: () => {
          trackStops++;
        },
      },
    ],
  };
  const preparedMicCapture = new PreparedMicCapture();
  preparedMicCapture.prepared = { stream, constraints: { audio: true } };
  const provider = {
    onPartial: () => () => {},
    onFinal: () => () => {},
    onError: () => () => {},
    onSessionEnd: () => () => {},
    start: () => assert.fail("disposed startup must not contact a provider"),
    stop: async () => {},
  };
  const manager = createManager({
    isRecording: false,
    isProcessing: false,
    isStreaming: false,
    _streamingStartSettlementWaiters: [],
    _streamingCancellationGeneration: 0,
    streamingCleanupFns: [],
    preparedMicCapture,
    micRecovery: { stop() {} },
    micStreamHold: { drop() {}, touch() {} },
    isRecordingAllowedByPolicy: () => true,
    getAudioConstraints: () => assert.fail("prepared constraints must be reused"),
    startStreamingFallbackRecorder() {},
    getStreamingProvider: () => provider,
    getStreamingProviderName: () => "synthetic",
    getWorkletBlobUrl: () => "blob:synthetic",
    cleanupPreview: async () => null,
  });
  const pending = manager.startStreamingRecording();
  manager.cleanup();
  assert.equal(await pending, false);
  await manager._streamingStopPromise;
  assert.equal(trackStops, 1);
  assert.equal(contextsCreated, 0);
  assert.equal(manager.persistentAudioContext ?? null, null);
});
