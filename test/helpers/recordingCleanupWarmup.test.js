const assert = require("node:assert/strict");
const test = require("node:test");
const { loadAudioManager } = require("./harness/audioManager");
const { installMicCaptureGlobals } = require("../lib/rendererTestHarness");

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const localSettings = {
  useCleanupModel: true,
  cleanupMode: "local",
  cleanupModel: "local-cleanup",
};

async function harness(t, settings = localSettings) {
  const loaded = await loadAudioManager(t, {
    cachePrefix: "ow-recording-cleanup-warmup-",
    settingsKey: "__recordingCleanupWarmupSettings",
    settings,
    mockModules: {
      "/stores/settingsStore": `
        export const getSettings = () => globalThis.__recordingCleanupWarmupSettings;
        export const selectResolvedLLMConfig = (s) => s.resolvedCleanup || ({mode:s.cleanupMode, model:s.cleanupModel});
        export const getEffectiveCleanupModel = () => getSettings().cleanupModel;
        export const isCloudCleanupMode = () => false;
        export const isCloudDictationAgentMode = () => false;
        export const isCloudTranslationMode = () => false;
      `,
      "/stores/policyStore":
        "export const usePolicyStore = { getState: () => globalThis.__recordingCleanupWarmupSettings.policy || ({status:'unmanaged'}) };",
    },
  });
  installMicCaptureGlobals(t);
  const calls = [];
  loaded.window.electronAPI.prewarmLocalCleanup = (model) => {
    calls.push(model);
    return Promise.resolve({ success: true });
  };
  const stream = { getAudioTracks: () => [], getTracks: () => [{ stop() {} }] };
  const manager = loaded.createManager({
    isRecording: false,
    isProcessing: false,
    isStreaming: false,
    preparedMicCapture: { take: async () => null, cancel() {} },
    micRecovery: { stop() {} },
    isRecordingAllowedByPolicy: () => true,
    getAudioConstraints: async () => ({ audio: true }),
    _acquireCaptureStream: async () => stream,
    _startPcmTap: () => ({ close() {}, attach() {} }),
    _markCaptureStreamReleased() {},
    createBatchRecorder() {},
    beginMicRecovery: async () => {},
    onError: (error) => assert.fail(JSON.stringify(error)),
  });
  t.after(() => manager.teardownSpeechGate());
  return { ...loaded, manager, calls, stream };
}

test("committed recording warms local cleanup without awaiting the model", async (t) => {
  const h = await harness(t);
  const warm = deferred();
  h.window.electronAPI.prewarmLocalCleanup = (model) => {
    h.calls.push(model);
    return warm.promise;
  };
  assert.equal(await h.manager.startRecording(), true);
  assert.equal(h.manager.isRecording, true);
  assert.deepEqual(h.calls, ["local-cleanup"]);
  warm.resolve({ success: true });
});

for (const [name, settings] of [
  ["disabled", { ...localSettings, useCleanupModel: false }],
  ["cloud-only", { ...localSettings, cleanupMode: "openwhispr" }],
  ["self-hosted", { ...localSettings, cleanupMode: "self-hosted" }],
  ["empty-model", { ...localSettings, cleanupModel: " " }],
  [
    "managed override",
    { ...localSettings, resolvedCleanup: { mode: "enterprise", model: "managed" } },
  ],
  [
    "organization denies local",
    {
      ...localSettings,
      policy: {
        status: "ready",
        managed: true,
        policy: { llm: { allowedModes: ["openwhispr"], allowedByokProviders: [] } },
      },
    },
  ],
]) {
  test(`${name} cleanup does not start a local model`, async (t) => {
    const h = await harness(t, settings);
    assert.equal(await h.manager.startRecording(), true);
    assert.deepEqual(h.calls, []);
  });
}

test("translation still warms enabled cleanup, while explicit assistant capture does not", async (t) => {
  const h = await harness(t);
  h.manager.voiceAgentRequested = true;
  assert.equal(await h.manager.startRecording(), true);
  assert.deepEqual(h.calls, []);
  h.manager.teardownSpeechGate();
  h.manager.isRecording = false;
  h.manager.translationRequested = true;
  assert.equal(await h.manager.startRecording(), true);
  assert.deepEqual(h.calls, ["local-cleanup"]);
});

for (const boundary of ["microphone", "recovery"]) {
  test(`cancellation during ${boundary} never starts cleanup warming`, async (t) => {
    const h = await harness(t);
    const gate = deferred();
    const entered = deferred();
    const pause = async () => {
      entered.resolve();
      await gate.promise;
      return h.stream;
    };
    if (boundary === "microphone") h.manager._acquireCaptureStream = pause;
    else h.manager.beginMicRecovery = pause;
    const starting = h.manager.startRecording();
    await entered.promise;
    h.manager.cancelRecording();
    gate.resolve();
    assert.equal(await starting, false);
    assert.deepEqual(h.calls, []);
  });
}

test("a failed warmup does not fail a committed recording", async (t) => {
  const h = await harness(t);
  h.window.electronAPI.prewarmLocalCleanup = () =>
    Promise.reject(new Error("synthetic unavailable model"));
  assert.equal(await h.manager.startRecording(), true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.manager.isRecording, true);
});

test("a cleanup selector failure cannot tear down committed capture", async (t) => {
  const settings = { ...localSettings };
  Object.defineProperty(settings, "resolvedCleanup", {
    get() {
      throw new Error("synthetic cleanup selector failure");
    },
  });
  const h = await harness(t, settings);
  assert.equal(await h.manager.startRecording(), true);
  assert.equal(h.manager.isRecording, true);
  assert.deepEqual(h.calls, []);
});

for (const cancel of [false, true]) {
  test(`streaming ${cancel ? "cancelled startup skips" : "committed startup triggers"} local cleanup warmup`, async (t) => {
    const h = await harness(t);
    const gate = deferred();
    const entered = deferred();
    const provider = {
      onPartial: () => () => {},
      onFinal: () => () => {},
      onError: () => () => {},
      onSessionEnd: () => () => {},
      start: async () => {
        entered.resolve();
        await gate.promise;
        return { success: true };
      },
      stop: async () => {},
      send() {},
    };
    Object.assign(h.manager, {
      _streamingStartSettlementWaiters: [],
      _streamingCancellationGeneration: 0,
      streamingCleanupFns: [],
      startStreamingFallbackRecorder() {},
      getStreamingProvider: () => provider,
      getStreamingProviderName: () => "deepgram",
      getWorkletBlobUrl: () => "blob:synthetic",
      getEffectiveSttLanguage: () => "en",
      getKeyterms: () => [],
      cleanupStreaming: async () => {},
    });
    const pending = h.manager.startStreamingRecording();
    await entered.promise;
    assert.deepEqual(h.calls, [], "provider startup has not committed");
    if (cancel) h.manager._streamingCancellationGeneration++;
    gate.resolve();
    assert.equal(await pending, !cancel);
    assert.deepEqual(h.calls, cancel ? [] : ["local-cleanup"]);
  });
}
