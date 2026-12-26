const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../../src/hooks/useAudioRecording.js"),
  "utf8"
);
function harness(start = async () => false) {
  const timers = new Map();
  const settings = { alwaysListeningDictation: true, handsFreeSpokenCommands: true };
  let attempts = 0;
  const startOptions = [];
  let nextId = 0;
  const ref = () => ({ current: false });
  const context = {
    useCallback: (fn) => fn,
    alwaysListeningRestartTimerRef: { current: null },
    alwaysListeningRestartGenerationRef: { current: 0 },
    appServicesShuttingDownRef: ref(),
    handsFreePausedRef: ref(),
    ringingCallRef: ref(),
    alwaysListeningOutputInFlightRef: ref(),
    responseReadbackWaitingRef: ref(),
    startLockRef: ref(),
    stopLockRef: ref(),
    audioManagerRef: { current: { getState: () => ({}) } },
    getSettings: () => settings,
    resolveRearmAction: () => ({ action: "start" }),
    REARM_MAX_ATTEMPTS: 3,
    REARM_RETRY_DELAY_MS: 500,
    READBACK_INTERRUPT_REARM_DELAY_MS: 150,
    ALWAYS_LISTENING_RESTART_DELAY_MS: 900,
    logger: { info() {}, warn() {} },
    setTimeout(fn, delay) {
      context.delay = delay;
      const id = ++nextId;
      timers.set(id, fn);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    performStartRecording(options) {
      attempts++;
      startOptions.push(options);
      context.cancel(); // The real start callback clears the pending re-arm.
      return start();
    },
  };
  const clearStart = source.indexOf("  const clearAlwaysListeningRestart =");
  const clearEnd = source.indexOf("  const clearHandsFreeAutoStop =", clearStart);
  const startIndex = source.indexOf("  const scheduleAlwaysListeningRestart =");
  const endIndex = source.indexOf("  // Wait for real dictation", startIndex);
  vm.runInNewContext(
    source.slice(clearStart, clearEnd) +
      source.slice(startIndex, endIndex) +
      "\nglobalThis.schedule = scheduleAlwaysListeningRestart; globalThis.cancel = clearAlwaysListeningRestart;",
    context
  );
  return {
    context,
    settings,
    timers,
    attempts: () => attempts,
    startOptions,
    async tick() {
      const [id, fn] = timers.entries().next().value;
      timers.delete(id);
      await fn();
    },
  };
}

test("ringing holds automatic starts and a completed question reopens the mic promptly", async () => {
  const h = harness(async () => true);
  h.context.ringingCallRef.current = "project";
  h.context.schedule("idle");
  assert.equal(h.timers.size, 0);
  h.context.ringingCallRef.current = null;
  h.context.schedule("completion-reply");
  assert.equal(h.context.delay, 150);
  await h.tick();
  assert.equal(h.attempts(), 1);
  h.context.schedule("idle");
  assert.equal(h.context.delay, 900);
});

test("a false startup result retries and recovers without a hotkey", async () => {
  let ready = false;
  const h = harness(async () => ready);
  h.context.schedule("startup");
  await h.tick();
  assert.equal(h.timers.size, 1);
  ready = true;
  await h.tick();
  assert.equal(h.attempts(), 2);
  assert.equal(h.timers.size, 0);
});

test("waiting for long readback preserves retries for a delayed microphone start", async () => {
  for (const guard of ["alwaysListeningOutputInFlightRef", "responseReadbackWaitingRef"]) {
    let ready = false;
    const h = harness(async () => ready);
    h.context[guard].current = true;
    h.context.schedule("idle");
    for (let i = 0; i < 10; i++) await h.tick();
    assert.equal(h.attempts(), 0);

    h.context[guard].current = false;
    await h.tick();
    assert.equal(h.attempts(), 1);
    assert.equal(h.timers.size, 1);
    ready = true;
    await h.tick();
    assert.equal(h.attempts(), 2);
    assert.equal(h.timers.size, 0);
  }
});

test("waiting for another capture transition does not exhaust recovery retries", async () => {
  for (const guard of ["startLockRef", "stopLockRef"]) {
    let ready = false;
    const h = harness(async () => ready);
    h.context[guard].current = true;
    h.context.schedule("idle");
    for (let i = 0; i < 10; i++) await h.tick();
    h.context[guard].current = false;
    await h.tick();
    assert.equal(h.timers.size, 1);
    ready = true;
    await h.tick();
    assert.equal(h.attempts(), 2);
    assert.equal(h.timers.size, 0);
  }
});

test("a thrown start is caught and retry attempts are bounded", async () => {
  const h = harness(async () => {
    throw new Error("Microphone temporarily unavailable");
  });
  h.context.schedule("startup");
  for (let i = 0; i < 8 && h.timers.size; i++) await h.tick();
  assert.equal(h.attempts(), 4);
  assert.equal(h.timers.size, 0);
});

test("cancellation during an awaited start prevents a resurrected retry", async () => {
  let finish;
  const h = harness(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  h.context.schedule("startup");
  const pending = h.tick();
  h.context.cancel();
  finish(false);
  await pending;
  assert.equal(h.timers.size, 0);
});

test("disabling always-listening or shutting down cancels retries", async () => {
  for (const shutdown of [false, true]) {
    const h = harness();
    h.context.schedule("startup");
    if (shutdown) h.context.appServicesShuttingDownRef.current = true;
    else h.settings.alwaysListeningDictation = false;
    await h.tick();
    assert.equal(h.attempts(), 0);
    assert.equal(h.timers.size, 0);
  }
});

test("a re-arm marks its start automatic so it leaves media playing", async () => {
  const h = harness(async () => true);
  h.context.schedule("idle");
  await h.tick();
  assert.deepEqual(
    h.startOptions.map((options) => options?.automatic),
    [true]
  );
});

test("a safety-paused capture cannot automatically rearm", async () => {
  const h = harness(async () => true);
  h.context.audioManagerRef.current.getState = () => ({ isCaptureSafetyPaused: true });
  h.context.schedule("idle");
  await h.tick();
  assert.equal(h.attempts(), 0);
  assert.equal(h.timers.size, 0);
});

test("soft pause blocks new and already scheduled automatic restarts", async () => {
  for (const pending of [false, true]) {
    const h = harness(async () => true);
    if (pending) h.context.schedule("idle");
    h.context.handsFreePausedRef.current = true;
    if (pending) await h.tick();
    else h.context.schedule("idle");
    assert.equal(h.attempts(), 0);
    assert.equal(h.timers.size, 0);
  }
});
