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
  const context = {
    useCallback: (fn) => fn,
    captureSafetyReason,
    captureBudget,
    shouldRecycleIdleCapture,
    performance: { now: () => now },
    getSettings: () => ({ handsFreeSpokenCommands: true, alwaysListeningDictation: true }),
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
