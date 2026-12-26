const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

async function harness(cancel) {
  const { captureSafetyReason, captureBudget, MAX_CONTINUOUS_CAPTURE_MS } =
    await import("../../src/utils/captureSafety.ts");
  const { shouldRecycleIdleCapture, IDLE_CAPTURE_RECYCLE_MS } =
    await import("../../src/utils/alwaysListeningWatchdog.ts");
  const source = fs.readFileSync(
    path.join(__dirname, "../../src/hooks/useAudioRecording.js"),
    "utf8"
  );
  const begin = source.indexOf("  const startHandsFreeAutoStop =");
  const end = source.indexOf("  useEffect(() => {", begin);
  let now = 0;
  let poll = null;
  const calls = [];
  const manager = {
    isRecording: true,
    isStreaming: true,
    getState() {
      return this;
    },
    getRecordingAudioLevel: () => 0,
    getCapturedAudioBytes: () => 1,
    cancelRecording: () => {
      calls.push("batch-cancel");
      return false;
    },
    cancelStreamingRecording: () => {
      calls.push("stream-cancel");
      return cancel(manager);
    },
    pauseRecordingForSafety: async (reason) => calls.push(`safety:${reason}`),
  };
  const settings = {
    handsFreeSpokenCommands: true,
    alwaysListeningDictation: true,
    audioProfile: "away",
  };
  const context = {
    useCallback: (fn) => fn,
    captureSafetyReason,
    captureBudget,
    shouldRecycleIdleCapture,
    performance: { now: () => now },
    getSettings: () => settings,
    automaticCaptureRef: { current: true },
    callCaptureIdRef: { current: null },
    activeCallIdRef: { current: null },
    ringingCallRef: { current: null },
    previewCommandTextRef: { current: "" },
    handsFreePausedRef: { current: false },
    startLockRef: { current: false },
    stopLockRef: { current: false },
    window: { electronAPI: { reportHandsFreePipeline() {} } },
    logger: { info() {}, warn() {} },
    audioManagerRef: { current: manager },
    lastStartOptionsRef: { current: {} },
    clearAlwaysListeningRestart() {},
    performStopRecording: () => assert.fail("silent recycling must not submit"),
    setInterval: (fn) => {
      poll = fn;
      return 1;
    },
    HANDS_FREE_AUTO_STOP_POLL_MS: 150,
    HANDS_FREE_AUTO_STOP_SPEECH_RMS: 0.05,
    HANDS_FREE_AUTO_STOP_ACTIVE_RMS: 0.03,
    HANDS_FREE_AUTO_STOP_MIN_RECORDING_MS: 600,
    HANDS_FREE_AUTO_STOP_SILENCE_MS: 3000,
  };
  for (const name of [
    "autoStopIntervalRef",
    "autoStopRecordingStartedAtRef",
    "autoStopSpeechStartedRef",
    "autoStopLastVoiceAtRef",
    "autoStopRequestedRef",
    "appServicesShuttingDownRef",
  ])
    context[name] = { current: null };
  context.clearHandsFreeAutoStop = () => {
    context.autoStopIntervalRef.current = null;
    poll = null;
  };
  vm.runInNewContext(
    source.slice(begin, end) + "\nglobalThis.start = startHandsFreeAutoStop;",
    context
  );
  context.start();
  return {
    calls,
    manager,
    context,
    IDLE_CAPTURE_RECYCLE_MS,
    MAX_CONTINUOUS_CAPTURE_MS,
    active: () => poll !== null,
    async tick(time) {
      now = time;
      assert.ok(poll, "capture watchdog remains armed");
      poll();
      await new Promise(setImmediate);
    },
  };
}

for (const stream of [true, false]) {
  test(`an idle reply capture releases the microphone after hangup, streaming=${stream}`, async () => {
    const h = await harness(() => new Promise(() => {}));
    h.manager.isStreaming = stream;
    h.context.callCaptureIdRef.current = h.context.activeCallIdRef.current = "call";
    await h.tick(150);
    assert.deepEqual(h.calls, []);
    h.context.activeCallIdRef.current = null;
    await h.tick(300);
    if (stream) await h.tick(450);
    assert.deepEqual(h.calls, [stream ? "stream-cancel" : "batch-cancel"]);
  });

  test(`ringing yields only silent automatic capture, streaming=${stream}`, async () => {
    const h = await harness(() => new Promise(() => {}));
    h.manager.isStreaming = stream;
    await h.tick(150);
    assert.deepEqual(h.calls, []);
    h.context.ringingCallRef.current = "call";
    await h.tick(300);
    if (stream) await h.tick(450);
    assert.deepEqual(h.calls, [stream ? "stream-cancel" : "batch-cancel"]);
    assert.equal(h.active(), true);
  });
}

test("ringing preserves speech, manual recording and uncertain capture states", async () => {
  for (const change of [
    (h) => {
      h.context.automaticCaptureRef.current = false;
    },
    (h) => {
      h.context.handsFreePausedRef.current = true;
    },
    (h) => {
      h.context.getSettings().audioProfile = "home";
    },
    (h) => {
      h.context.previewCommandTextRef.current = "hello";
    },
    (h) => {
      h.context.startLockRef.current = true;
    },
    (h) => {
      h.context.stopLockRef.current = true;
    },
    (h) => {
      h.manager.isStreaming = undefined;
    },
    (h) => {
      h.manager.isFinalizingStreaming = true;
    },
    (h) => {
      h.manager.isProcessing = true;
    },
    (h) => {
      h.manager.isStreamingStartInProgress = true;
    },
    ...[0.05, 0.5, -1, NaN, null, Infinity].map((level) => (h) => {
      h.manager.getRecordingAudioLevel = () => level;
    }),
  ]) {
    const h = await harness(() => false);
    h.context.ringingCallRef.current = "call";
    change(h);
    await h.tick(150);
    if (h.context.autoStopSpeechStartedRef.current) {
      h.manager.getRecordingAudioLevel = () => 0;
      await h.tick(300);
    }
    assert.deepEqual(h.calls, []);
  }
});

test("silent streaming uses streaming cancellation and retains the watchdog until recording ends", async () => {
  const h = await harness((manager) => {
    manager.isRecording = false;
    return true;
  });
  await h.tick(h.IDLE_CAPTURE_RECYCLE_MS);
  assert.deepEqual(h.calls, ["stream-cancel"]);
  await h.tick(h.IDLE_CAPTURE_RECYCLE_MS + 150);
  assert.equal(h.active(), false);
});

for (const mode of ["false", "reject", "pending"]) {
  test(`a ${mode} idle cancellation keeps the original safety deadline`, async () => {
    const h = await harness(() =>
      mode === "reject"
        ? Promise.reject(new Error("cancel failed"))
        : mode === "pending"
          ? new Promise(() => {})
          : false
    );
    await h.tick(h.IDLE_CAPTURE_RECYCLE_MS);
    assert.deepEqual(h.calls, ["stream-cancel"]);
    assert.equal(h.active(), true);
    assert.equal(h.context.autoStopRecordingStartedAtRef.current, 0);
    await h.tick(h.MAX_CONTINUOUS_CAPTURE_MS);
    assert.equal(h.calls.at(-1), "safety:duration");
  });
}
