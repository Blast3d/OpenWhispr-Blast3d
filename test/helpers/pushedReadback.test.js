const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

// Run the actual hook callbacks with controlled audio/IPC boundaries. No mic,
// Electron window, model, or user settings are accessed by these regressions.
const source = fs.readFileSync(
  path.join(__dirname, "../../src/hooks/useAudioRecording.js"),
  "utf8"
);
const start = source.indexOf("  const speakTargetResponseText =");
const end = source.indexOf("  const startHandsFreeAutoStop =", start);
assert.ok(start >= 0 && end > start, "readback callback test seam exists");
const flush = () => new Promise((resolve) => setImmediate(resolve));

function harness(initialState = {}, overrides = {}) {
  const state = { isRecording: false, isProcessing: false, ...initialState };
  const settings = {
    handsFreeSpokenCommands: true,
    spokenFeedbackEnabled: true,
    responseReadbackEnabled: true,
    discordReadbackEnabled: true,
    alwaysListeningDictation: true,
  };
  const spoken = [];
  const sleeps = [];
  const restarts = [];
  let cancelled = 0;
  let streamingCancelled = 0;
  let now = 0;
  const context = {
    useCallback: (callback) => callback,
    appServicesShuttingDownRef: { current: false },
    handsFreePausedRef: { current: false },
    startLockRef: { current: false },
    stopLockRef: { current: false },
    responseReadbackGenerationRef: { current: 0 },
    responseReadbackWaitingRef: { current: false },
    responseReadbackQueueRef: { current: [] },
    responseReadbackDrainingRef: { current: false },
    activeReadbackRef: { current: null },
    window: { electronAPI: {} },
    alwaysListeningOutputInFlightRef: { current: false },
    autoStopSpeechStartedRef: { current: false },
    autoStopIntervalRef: { current: 1 },
    lastStartOptionsRef: { current: {} },
    previewCommandTextRef: { current: "" },
    HANDS_FREE_AUTO_STOP_SPEECH_RMS: 0.006,
    audioManagerRef: {
      current: {
        getState: () => state,
        getRecordingAudioLevel: () => 0,
        cancelRecording: () => {
          cancelled++;
          state.isRecording = false;
        },
        cancelStreamingRecording: async () => {
          streamingCancelled++;
          state.isRecording = false;
          state.isStreaming = false;
        },
      },
    },
    logger: { debug() {}, info() {}, warn() {} },
    getSettings: () => settings,
    clearAlwaysListeningRestart() {},
    scheduleAlwaysListeningRestart: (reason) => restarts.push(reason),
    speakFeedback: async (text) => {
      spoken.push(text);
    },
    setTimeout: (resolve) => {
      sleeps.push(resolve);
    },
    Date: { now: () => now },
    ...overrides,
  };
  vm.runInNewContext(
    source.slice(start, end) + "\nglobalThis.push = speakPushedTargetResponse;",
    context
  );
  return {
    state,
    settings,
    spoken,
    context,
    restarts,
    push: context.push,
    cancelled: () => cancelled,
    streamingCancelled: () => streamingCancelled,
    async tick(ms = 250) {
      now += ms;
      sleeps.splice(0).forEach((resolve) => resolve());
      await flush();
    },
  };
}

test("incoming readback preserves an utterance that already heard speech", async () => {
  const h = harness({ isRecording: true });
  h.context.autoStopSpeechStartedRef.current = true;
  h.push("Reply", "discord");
  await flush();
  assert.equal(h.cancelled(), 0);
  assert.deepEqual(h.spoken, []);
  h.state.isRecording = false;
  await h.tick();
  assert.deepEqual(h.spoken, ["Reply"]);
});

test("an inbox item skipped while waiting never reaches speech output", async () => {
  let allowed = true;
  const h = harness({ isProcessing: true }, {
    window: { electronAPI: { canReadHandsFreeMessage: async () => allowed } },
  });
  h.push("Skip me", "codex", { id: "message", attempt: 1 });
  await flush();
  allowed = false;
  h.state.isProcessing = false;
  await h.tick();
  assert.deepEqual(h.spoken, []);
});

test("failed speech is not acknowledged as successfully read", async () => {
  const acknowledgements = [];
  const h = harness({}, {
    window: { electronAPI: {
      canReadHandsFreeMessage: async () => true,
      reportHandsFreeReadback: (_ref, status) => acknowledgements.push(status),
    } },
    speakFeedback: async () => ({ success: false }),
  });
  h.push("Reply", "codex", { id: "message", attempt: 1 });
  await flush();
  assert.ok(acknowledgements.includes("error"));
  assert.ok(!acknowledgements.includes("read"));
});

test("inbox replay cannot bypass the global readback-off setting", async () => {
  const acknowledgements = [];
  const h = harness({}, {
    window: { electronAPI: {
      canReadHandsFreeMessage: async () => true,
      reportHandsFreeReadback: (_ref, status) => acknowledgements.push(status),
    } },
  });
  h.settings.responseReadbackEnabled = false;
  h.push("Do not read", "codex", { id: "replay", attempt: 2 });
  await flush();
  assert.deepEqual(h.spoken, []);
  assert.ok(acknowledgements.includes("pending"));
});

test("readback does not cancel speech before the auto-stop poll detects it", async () => {
  const h = harness({ isRecording: true });
  h.context.audioManagerRef.current.getRecordingAudioLevel = () => 0.02;
  h.push("Reply", "codex");
  await flush();
  assert.equal(h.cancelled(), 0);
  h.state.isRecording = false;
  await h.tick();
  assert.deepEqual(h.spoken, ["Reply"]);
});

test("readback never cancels a manual capture when always-listening is off", async () => {
  const h = harness({ isRecording: true });
  h.settings.alwaysListeningDictation = false;
  h.push("Reply", "codex");
  await flush();
  assert.equal(h.cancelled(), 0);
  h.state.isRecording = false;
  await h.tick();
});

test("readback releases truly silent idle listening before speaking", async () => {
  const h = harness({ isRecording: true });
  h.push("Reply", "discord");
  await flush();
  await h.tick();
  assert.equal(h.cancelled(), 1);
  assert.deepEqual(h.spoken, ["Reply"]);
});

test("silent streaming listening uses streaming cancellation", async () => {
  const h = harness({ isRecording: true, isStreaming: true });
  h.push("Reply", "codex");
  await flush();
  await h.tick();
  assert.equal(h.cancelled(), 0);
  assert.equal(h.streamingCancelled(), 1);
  assert.deepEqual(h.spoken, ["Reply"]);
});

test("all replies arriving during cleanup are spoken in arrival order", async () => {
  const h = harness({ isProcessing: true });
  h.push("First", "discord");
  h.push("Second", "discord");
  h.push("Third", "discord");
  await flush();
  assert.equal(h.context.responseReadbackWaitingRef.current, true);
  h.state.isProcessing = false;
  await h.tick();
  assert.deepEqual(h.spoken, ["First", "Second", "Third"]);
  assert.equal(h.context.responseReadbackWaitingRef.current, false);
});

test("a long utterance does not expire pending replies at thirty seconds", async () => {
  const h = harness({ isProcessing: true });
  h.push("Reply", "discord");
  await flush();
  await h.tick(31000);
  assert.equal(h.context.responseReadbackWaitingRef.current, true);
  h.state.isProcessing = false;
  await h.tick();
  assert.deepEqual(h.spoken, ["Reply"]);
});

test("interrupt generation discards every pending reply and accepts later replies", async () => {
  const h = harness({ isProcessing: true });
  h.push("Old first", "discord");
  h.push("Old second", "discord");
  await flush();
  h.context.responseReadbackGenerationRef.current++;
  h.context.responseReadbackWaitingRef.current = false;
  await h.tick();
  assert.deepEqual(h.spoken, []);
  h.state.isProcessing = false;
  h.push("New", "codex");
  await h.tick();
  assert.deepEqual(h.spoken, ["New"]);
});

test("disabled readback drops waiting messages without speaking", async () => {
  const h = harness({ isProcessing: true });
  h.push("Reply", "discord");
  await flush();
  h.settings.discordReadbackEnabled = false;
  h.state.isProcessing = false;
  await h.tick();
  assert.deepEqual(h.spoken, []);
  assert.equal(h.context.responseReadbackWaitingRef.current, false);
});

test("a reply arriving during mic startup releases idle listening once startup settles", async () => {
  const h = harness({ isRecording: true });
  h.context.startLockRef.current = true;
  h.push("Reply", "codex");
  await flush();
  assert.equal(h.cancelled(), 0);
  h.context.startLockRef.current = false;
  await h.tick();
  await h.tick();
  assert.equal(h.cancelled(), 1);
  assert.deepEqual(h.spoken, ["Reply"]);
});

test("readback waits for each spoken message to finish and only rearms after the queue", async () => {
  const h = harness();
  const completions = [];
  h.context.speakFeedback = (text) => {
    h.spoken.push(text);
    return new Promise((resolve) => completions.push(resolve));
  };
  h.push("First", "discord");
  h.push("Second", "codex");
  await flush();
  assert.deepEqual(h.spoken, ["First"]);
  completions.shift()();
  await flush();
  assert.deepEqual(h.spoken, ["First", "Second"]);
  assert.equal(h.context.responseReadbackWaitingRef.current, true);
  assert.deepEqual(h.restarts, []);
  completions.shift()();
  await flush();
  assert.equal(h.context.responseReadbackWaitingRef.current, false);
  assert.equal(h.restarts.length, 1);
});

test("a failed speech request does not strand later messages or listening", async () => {
  const h = harness();
  h.context.speakFeedback = async (text) => {
    if (text === "Failure") throw new Error("synthetic speech error");
    h.spoken.push(text);
  };
  h.push("Failure", "discord");
  h.push("Next", "discord");
  await flush();
  assert.deepEqual(h.spoken, ["Next"]);
  assert.equal(h.context.responseReadbackWaitingRef.current, false);
  assert.equal(h.context.alwaysListeningOutputInFlightRef.current, false);
});

test("readback waits until the previous dictation's paste and send finish", async () => {
  const h = harness();
  h.context.alwaysListeningOutputInFlightRef.current = true;
  h.push("Reply", "codex");
  await flush();
  assert.deepEqual(h.spoken, []);
  h.context.alwaysListeningOutputInFlightRef.current = false;
  await h.tick();
  assert.deepEqual(h.spoken, ["Reply"]);
});

test("invalidating the hook lifecycle cannot restart listening after cleanup", async () => {
  const h = harness({ isProcessing: true });
  h.push("Old reply", "codex");
  await flush();
  h.context.responseReadbackGenerationRef.current++;
  h.context.responseReadbackWaitingRef.current = false;
  await h.tick();
  assert.deepEqual(h.restarts, []);
  assert.deepEqual(h.spoken, []);
});
