const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/utils/alwaysListeningWatchdog.ts");

test("re-arms immediately when the state is startable", async () => {
  const { resolveRearmAction } = await load();

  assert.deepEqual(resolveRearmAction({}, 0), { action: "start" });
  assert.deepEqual(
    resolveRearmAction({ isRecording: false, isProcessing: false }, 5),
    { action: "start" }
  );
});

test("retries instead of giving up while a stop or transcription settles", async () => {
  const { resolveRearmAction, REARM_RETRY_DELAY_MS } = await load();

  // Regression: this used to return with no timer, ending always-listening for
  // the rest of the session and forcing a manual restart.
  assert.deepEqual(resolveRearmAction({ isProcessing: true }, 0), {
    action: "retry",
    delayMs: REARM_RETRY_DELAY_MS,
  });
  assert.deepEqual(resolveRearmAction({ isRecording: true }, 12), {
    action: "retry",
    delayMs: REARM_RETRY_DELAY_MS,
  });
  assert.deepEqual(resolveRearmAction({ isFinalizingStreaming: true }, 3), {
    action: "retry",
    delayMs: REARM_RETRY_DELAY_MS,
  });
});

test("retries a missing snapshot rather than treating it as fatal", async () => {
  const { resolveRearmAction } = await load();

  assert.equal(resolveRearmAction(null, 0).action, "retry");
  assert.equal(resolveRearmAction(undefined, 0).action, "retry");
});

test("gives up only after the retry ceiling", async () => {
  const { resolveRearmAction, REARM_MAX_ATTEMPTS } = await load();

  assert.equal(resolveRearmAction({ isRecording: true }, REARM_MAX_ATTEMPTS - 1).action, "retry");
  assert.equal(resolveRearmAction({ isRecording: true }, REARM_MAX_ATTEMPTS).action, "give-up");
  assert.equal(resolveRearmAction({ isRecording: true }, REARM_MAX_ATTEMPTS + 50).action, "give-up");
});

test("honors a custom retry ceiling and delay", async () => {
  const { resolveRearmAction } = await load();

  assert.deepEqual(resolveRearmAction({ isRecording: true }, 1, 3, 500), {
    action: "retry",
    delayMs: 500,
  });
  assert.equal(resolveRearmAction({ isRecording: true }, 3, 3, 500).action, "give-up");
});

test("recycles a silent capture once it passes the idle ceiling", async () => {
  const { shouldRecycleIdleCapture, IDLE_CAPTURE_RECYCLE_MS } = await load();

  assert.equal(
    shouldRecycleIdleCapture({ recordingAgeMs: IDLE_CAPTURE_RECYCLE_MS, speechDetected: false }),
    true
  );
  assert.equal(
    shouldRecycleIdleCapture({ recordingAgeMs: IDLE_CAPTURE_RECYCLE_MS + 60000, speechDetected: false }),
    true
  );
});

test("leaves a young silent capture alone", async () => {
  const { shouldRecycleIdleCapture, IDLE_CAPTURE_RECYCLE_MS } = await load();

  assert.equal(
    shouldRecycleIdleCapture({ recordingAgeMs: IDLE_CAPTURE_RECYCLE_MS - 1, speechDetected: false }),
    false
  );
  assert.equal(shouldRecycleIdleCapture({ recordingAgeMs: 0, speechDetected: false }), false);
});

test("never discards a capture that has heard speech", async () => {
  const { shouldRecycleIdleCapture } = await load();

  // The whole point of the capture is the utterance in it.
  assert.equal(
    shouldRecycleIdleCapture({ recordingAgeMs: 60 * 60 * 1000, speechDetected: true }),
    false
  );
});

test("ignores nonsense ages", async () => {
  const { shouldRecycleIdleCapture } = await load();

  assert.equal(shouldRecycleIdleCapture({ recordingAgeMs: NaN, speechDetected: false }), false);
  assert.equal(shouldRecycleIdleCapture({ recordingAgeMs: -5, speechDetected: false }), false);
  assert.equal(
    shouldRecycleIdleCapture({ recordingAgeMs: Infinity, speechDetected: false }),
    false
  );
});

test("honors a custom idle ceiling", async () => {
  const { shouldRecycleIdleCapture } = await load();

  assert.equal(
    shouldRecycleIdleCapture({ recordingAgeMs: 5000, speechDetected: false, maxIdleMs: 4000 }),
    true
  );
  assert.equal(
    shouldRecycleIdleCapture({ recordingAgeMs: 3000, speechDetected: false, maxIdleMs: 4000 }),
    false
  );
});
