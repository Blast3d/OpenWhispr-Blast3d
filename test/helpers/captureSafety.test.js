const assert = require("node:assert/strict");
const test = require("node:test");
const { loadAudioManager } = require("./harness/audioManager");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("the real hands-free poll pauses runaway noise even when the meter is unavailable", async () => {
  const { captureSafetyReason, captureBudget, MAX_CONTINUOUS_CAPTURE_MS } =
    await import("../../src/utils/captureSafety.ts");
  const source = fs.readFileSync(
    path.join(__dirname, "../../src/hooks/useAudioRecording.js"),
    "utf8"
  );
  const begin = source.indexOf("  const startHandsFreeAutoStop =");
  const end = source.indexOf("  useEffect(() => {", begin);
  for (const level of [0.1, null]) {
    let poll;
    let now = 0;
    const pauses = [];
    const budgets = [];
    const context = {
      useCallback: (fn) => fn,
      captureSafetyReason,
      captureBudget,
      window: { electronAPI: { reportHandsFreePipeline: (value) => budgets.push(value) } },
      clearHandsFreeAutoStop() {},
      clearAlwaysListeningRestart() {},
      performStopRecording() {
        assert.fail("Safety limit must not send");
      },
      getSettings: () => ({ handsFreeSpokenCommands: true }),
      autoStopRequestedRef: { current: false },
      ringingCallRef: { current: null },
      callCaptureIdRef: { current: null },
      activeCallIdRef: { current: null },
      autoStopSpeechStartedRef: { current: false },
      autoStopRecordingStartedAtRef: { current: 0 },
      autoStopLastVoiceAtRef: { current: 0 },
      autoStopIntervalRef: { current: null },
      appServicesShuttingDownRef: { current: false },
      lastStartOptionsRef: { current: {} },
      audioManagerRef: {
        current: {
          getState: () => ({ isRecording: true }),
          getRecordingAudioLevel: () => level,
          getCapturedAudioBytes: () => 1,
          pauseRecordingForSafety: async (reason) => pauses.push(reason),
        },
      },
      performance: { now: () => now },
      setInterval: (fn) => {
        poll = fn;
        return 1;
      },
      HANDS_FREE_AUTO_STOP_POLL_MS: 150,
      HANDS_FREE_AUTO_STOP_SPEECH_RMS: 0.05,
      logger: { warn() {} },
    };
    vm.runInNewContext(
      source.slice(begin, end) + "\nglobalThis.start = startHandsFreeAutoStop;",
      context
    );
    context.start();
    now = 1000;
    poll();
    assert.equal(budgets.at(-1).captureBudget.remainingMs, MAX_CONTINUOUS_CAPTURE_MS - 1000);
    now = MAX_CONTINUOUS_CAPTURE_MS;
    poll();
    assert.deepEqual(pauses, ["duration"]);
  }
});

test("capture safety has independent time and byte limits, not a new silence/send timer", async () => {
  const { captureSafetyReason, MAX_CONTINUOUS_CAPTURE_MS, MAX_CAPTURE_BYTES } =
    await import("../../src/utils/captureSafety.ts");
  assert.equal(captureSafetyReason(60000, 1000), null);
  assert.equal(captureSafetyReason(MAX_CONTINUOUS_CAPTURE_MS, 0), "duration");
  assert.equal(captureSafetyReason(0, MAX_CAPTURE_BYTES), "memory");
  assert.equal(captureSafetyReason(NaN, NaN), null);
});

test("safety pause retains final batch audio without transcribing, sending, or rearming", async (t) => {
  const h = await loadAudioManager(t, {
    cachePrefix: "ow-capture-safety-",
    settingsKey: "__captureSafetySettings",
  });
  const chunks = [new Blob(["opening"])];
  const saved = [];
  const errors = [];
  let stoppedTracks = 0;
  const recorder = {
    state: "recording",
    mimeType: "audio/webm",
    stream: { getTracks: () => [{ stop: () => stoppedTracks++ }] },
    stop() {
      this.state = "inactive";
      chunks.push(new Blob(["final"]));
      this.onstop?.();
    },
  };
  h.window.electronAPI.saveRecordingRecovery = async (parts) => {
    saved.push(parts);
    return { success: true, folderPath: "synthetic-recovery" };
  };
  const manager = h.createManager({
    isRecording: true,
    isStreaming: false,
    isProcessing: false,
    mediaRecorder: recorder,
    audioChunks: chunks,
    _batchSegments: [],
    recordingStartTime: Date.now() - 10000,
    micRecovery: { stop() {} },
    preparedMicCapture: { cancel() {} },
    micStreamHold: { drop() {} },
    teardownSpeechGate() {},
    cleanupPreview: async () => {},
    _markCaptureStreamReleased() {},
    onStateChange() {},
    onError: (error) => errors.push(error),
    processAudio() {
      assert.fail("Must not transcribe");
    },
    finalizeBatchRecording() {
      assert.fail("Must not send");
    },
  });
  await manager.pauseRecordingForSafety("duration");
  assert.equal(manager.getState().isCaptureSafetyPaused, true);
  assert.equal(manager.isRecording, false);
  assert.ok(stoppedTracks > 0);
  assert.equal(Buffer.from(saved[0][0].buffer).toString(), "openingfinal");
  assert.equal(manager._safetyRecording, null, "saved audio is released from RAM");
  assert.match(errors[0].description, /Duration limit \(30 minutes\)/);
  assert.doesNotMatch(errors[0].description, /Memory limit/);
  assert.equal(await manager.resumeAfterCaptureSafety(), true);
  assert.equal(manager.getState().isCaptureSafetyPaused, false);
});

test("streaming safety keeps fallback audio, stops the provider, and preserves recovery on disk failure", async (t) => {
  const h = await loadAudioManager(t, {
    cachePrefix: "ow-stream-safety-",
    settingsKey: "__streamSafetySettings",
  });
  const chunks = [new Blob(["stream audio"])];
  let stopped = 0;
  const errors = [];
  const recorder = {
    state: "recording",
    mimeType: "audio/webm",
    stream: { getTracks: () => [] },
    stop() {
      this.state = "inactive";
      chunks.push(new Blob(["tail"]));
      this.onstop?.();
    },
  };
  const manager = h.createManager({
    isRecording: true,
    isProcessing: false,
    isStreaming: true,
    streamingStartInProgress: false,
    _streamingStartSettlementWaiters: [],
    streamingFallbackRecorder: recorder,
    streamingFallbackChunks: chunks,
    _streamingFallbackSegments: [new Blob(["earlier mic"], { type: "audio/webm" })],
    streamingCleanupFns: [],
    _activeStreamingSessionId: 1,
    micRecovery: { stop() {} },
    preparedMicCapture: { cancel() {} },
    micStreamHold: { drop() {} },
    cleanupPreview: async () => {},
    _markCaptureStreamReleased() {},
    onError: (error) => errors.push(error),
    onStateChange() {},
    getStreamingProvider: () => ({
      stop: async () => {
        stopped++;
      },
      finalize() {
        assert.fail("No finalization or send");
      },
    }),
  });
  h.window.electronAPI.saveRecordingRecovery = async () => {
    throw new Error("Disk full");
  };
  await manager.pauseRecordingForSafety("memory");
  assert.equal(stopped, 1);
  assert.equal(manager.getState().isCaptureSafetyPaused, true);
  assert.equal(manager._safetyRecording.length, 2);
  assert.match(errors[0].description, /Memory limit \(64 MiB\)/);
  assert.doesNotMatch(errors[0].description, /Duration limit/);
  assert.equal(await manager._safetyRecording[1].text(), "stream audiotail");
  assert.equal(await manager.resumeAfterCaptureSafety(), false);
  assert.equal(manager._safetyRecording.length, 2);
  h.window.electronAPI.saveRecordingRecovery = async () => ({
    success: true,
    folderPath: "recovered",
  });
  assert.equal(await manager.resumeAfterCaptureSafety(), true);
  assert.equal(manager._safetyRecording, null);
  assert.equal(manager.getState().isCaptureSafetyPaused, false);
});
