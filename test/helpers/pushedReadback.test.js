const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
const { createPriorityReadbackQueue } = require("../../src/utils/priorityReadbackQueue.js");
const { extractFunctionSource } = require("./harness/functionSource");

// Run the actual hook callbacks with controlled audio/IPC boundaries. No mic,
// Electron window, model, or user settings are accessed by these regressions.
const source = fs.readFileSync(
  path.join(__dirname, "../../src/hooks/useAudioRecording.js"),
  "utf8"
);
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("renderer carries helper voice role through FIFO without tagging the main reply", async () => {
  const requests = [];
  const h = harness({}, { speakFeedback: async (text, _settings, options) => requests.push({ text, options }) });
  h.push("Echo: Checks passed.", "codex", { speakerRole: "helper", speakerName: "Echo", helperSessionId: "child" });
  h.push("Main conclusion.", "codex", {});
  await flush();
  assert.equal(requests.length, 2);
  assert.equal(requests[0].options.speakerRole, "helper");
  assert.equal(requests[1].options.speakerRole, undefined);
  for (const { options } of requests) {
    assert.equal(options.queue, true);
    assert.equal(options.interrupt, false);
  }
});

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
  const settingsSubscribers = [];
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
    responseReadbackTokensRef: { current: { response: {}, discord: {} } },
    responseReadbackWaitingRef: { current: false },
    responseReadbackQueueRef: { current: null },
    completionConversationRef: { current: false },
    createPriorityReadbackQueue,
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
    clearHandsFreeAutoStop() {},
    setIsHandsFreePaused() {},
    syncDiscordContactReadback: async () => {},
    useEffect: (effect) => effect(),
    useSettingsStore: {
      subscribe: (listener) => {
        settingsSubscribers.push(listener);
        return () => {};
      },
    },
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
  const pauseStart = source.indexOf("  const setHandsFreePaused =");
  const pauseEnd = source.indexOf("  const syncDiscordContactReadback =", pauseStart);
  const settingsStart = source.lastIndexOf(
    "  useEffect(() => {",
    source.indexOf("    const sync = (settings)")
  );
  const settingsEnd = source.indexOf("  const setResponseReadbackActive =", settingsStart);
  const invalidateStart = source.indexOf("  const invalidateResponseReadback =");
  assert.ok(invalidateStart >= 0 && invalidateStart < pauseStart);
  vm.runInNewContext(
    source.slice(invalidateStart, pauseStart) +
      "\nglobalThis.invalidate = invalidateResponseReadback;",
    context
  );
  vm.runInNewContext(
    source.slice(pauseStart, pauseEnd) +
      source.slice(settingsStart, settingsEnd) +
      "\nglobalThis.pause = setHandsFreePaused;",
    context
  );
  vm.runInNewContext(
    `const speakTargetResponseText = (${extractFunctionSource(source, "speakTargetResponseText")});\n` +
      `const speakPushedTargetResponse = (${extractFunctionSource(source, "speakPushedTargetResponse")});\n` +
      "globalThis.push = speakPushedTargetResponse;",
    context
  );
  return {
    state,
    settings,
    spoken,
    context,
    restarts,
    push: context.push,
    pause: context.pause,
    interrupt: () => context.invalidate(),
    setSettings(update) {
      const previous = { ...settings };
      Object.assign(settings, update);
      for (const listener of settingsSubscribers) listener(settings, previous);
    },
    cancelled: () => cancelled,
    streamingCancelled: () => streamingCancelled,
    async tick(ms = 250) {
      now += ms;
      sleeps.splice(0).forEach((resolve) => resolve());
      await flush();
    },
  };
}

function withRealRearm(h) {
  const timers = new Map();
  let id = 0;
  let starts = 0;
  const sleep = h.context.setTimeout;
  Object.assign(h.context, {
    alwaysListeningRestartTimerRef: { current: null },
    alwaysListeningRestartGenerationRef: { current: 0 },
    ALWAYS_LISTENING_RESTART_DELAY_MS: 900,
    READBACK_INTERRUPT_REARM_DELAY_MS: 150,
    REARM_RETRY_DELAY_MS: 500,
    REARM_MAX_ATTEMPTS: 3,
    resolveRearmAction: () => ({ action: "start" }),
    setTimeout(fn, delay) {
      if (delay === 250) return sleep(fn);
      timers.set(++id, fn);
      return id;
    },
    clearTimeout(timer) { timers.delete(timer); },
    async performStartRecording() {
      starts++;
      h.context.clearAlwaysListeningRestart();
      return true;
    },
  });
  vm.runInNewContext(
    `globalThis.clearAlwaysListeningRestart = (${extractFunctionSource(source, "clearAlwaysListeningRestart")});\n` +
      `globalThis.scheduleAlwaysListeningRestart = (${extractFunctionSource(source, "scheduleAlwaysListeningRestart")});`,
    h.context
  );
  return {
    timers,
    starts: () => starts,
    async fire() {
      const [timer, callback] = timers.entries().next().value;
      timers.delete(timer);
      await callback();
    },
  };
}

test("real rearm timer starts dictation once after two queued speech completions", async () => {
  const finishes = [];
  const h = harness({}, { speakFeedback: () => new Promise((resolve) => finishes.push(resolve)) });
  const rearm = withRealRearm(h);
  h.push("First", "codex");
  h.push("Second", "discord");
  await flush();
  assert.equal(rearm.timers.size, 0);
  finishes.shift()();
  await flush();
  assert.equal(rearm.timers.size, 0);
  finishes.shift()();
  await flush();
  assert.equal(rearm.timers.size, 1);
  await rearm.fire();
  assert.equal(rearm.starts(), 1);
  assert.equal(rearm.timers.size, 0);
});

test("real rearm ignores an invalidated reply but accepts new-generation work", async () => {
  const h = harness({ isProcessing: true });
  const rearm = withRealRearm(h);
  h.push("Old", "codex");
  await flush();
  h.interrupt();
  h.state.isProcessing = false;
  await h.tick();
  assert.equal(rearm.timers.size, 0);
  h.push("New", "codex");
  await flush();
  assert.deepEqual(h.spoken, ["New"]);
  assert.equal(rearm.timers.size, 1);
  await rearm.fire();
  assert.equal(rearm.starts(), 1);
});

test("readback-off still rearms once; soft pause cancels a pending real timer", async () => {
  const h = harness({ isProcessing: true });
  const rearm = withRealRearm(h);
  h.push("Unread", "codex");
  await flush();
  h.setSettings({ spokenFeedbackEnabled: false });
  h.state.isProcessing = false;
  await h.tick();
  assert.equal(rearm.timers.size, 1);
  h.pause(true);
  assert.equal(rearm.timers.size, 0);
  assert.equal(rearm.starts(), 0);
  assert.deepEqual(h.spoken, []);
});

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

test("soft pause preserves queued saved replies for manual replay, even after immediate resume", async () => {
  const removed = [];
  const session = new HandsFreeSession({ archive: { remove: (key) => removed.push(key) } });
  const first = session.receive("codex", { text: "First saved reply" });
  const second = session.receive("codex", { text: "Second saved reply" });
  session.items.forEach((item) => {
    item.archiveKey = item.id;
  });
  const h = harness(
    { isProcessing: true },
    {
      window: {
        electronAPI: {
          canReadHandsFreeMessage: async (entry) => session.canRead(entry),
          reportHandsFreeReadback: (entry, status) => session.ack(entry, status),
        },
      },
    }
  );
  h.push(first.text, first.kind, first);
  h.push(second.text, second.kind, second);
  await flush();
  h.pause(true);
  h.pause(false);
  h.state.isProcessing = false;
  await h.tick();
  assert.deepEqual(h.spoken, []);
  assert.deepEqual(
    session.items.map((item) => item.status),
    ["pending", "pending"]
  );
  assert.deepEqual(removed, [], "soft pause must never acknowledge or delete saved replies");
  const replay = session.replay(first.id);
  h.push(replay.text, replay.kind, replay);
  await flush();
  assert.deepEqual(h.spoken, [first.text]);
  assert.deepEqual(removed, [first.id], "only the explicitly replayed reply is acknowledged");
});

test("turning response readback off and on preserves its queue without dropping Discord replies", async () => {
  const statuses = [];
  const h = harness(
    { isProcessing: true },
    {
      window: {
        electronAPI: {
          canReadHandsFreeMessage: async () => true,
          reportHandsFreeReadback: (entry, status) => statuses.push([entry.id, status]),
        },
      },
    }
  );
  h.push("Agent reply", "codex", { id: "agent", attempt: 1, kind: "codex" });
  h.push("Contact reply", "discord", { id: "contact", attempt: 1, kind: "discord" });
  await flush();
  h.setSettings({ responseReadbackEnabled: false });
  h.setSettings({ responseReadbackEnabled: true });
  h.state.isProcessing = false;
  await h.tick();
  assert.deepEqual(h.spoken, ["Contact reply"]);
  assert.ok(statuses.some(([id, status]) => id === "agent" && status === "pending"));
  assert.ok(!statuses.some(([id, status]) => id === "agent" && status === "skipped"));
});

test("disabling readback during speech stops playback but retains the unread inbox item", async () => {
  const session = new HandsFreeSession();
  const entry = session.receive("codex", { text: "Long reply" });
  let finishSpeech;
  let stops = 0;
  const h = harness(
    {},
    {
      window: {
        electronAPI: {
          canReadHandsFreeMessage: async (ref) => session.canRead(ref),
          reportHandsFreeReadback: (ref, status) => session.ack(ref, status),
          handsFreeAction: async (action) => session.skip(action.id),
          stopSpeech: async () => {
            stops++;
            finishSpeech({ success: true, skipped: true });
          },
        },
      },
      speakFeedback: () =>
        new Promise((resolve) => {
          finishSpeech = resolve;
        }),
    }
  );
  h.push(entry.text, entry.kind, entry);
  await flush();
  h.setSettings({ responseReadbackEnabled: false });
  await flush();
  assert.equal(stops, 1);
  assert.equal(session.items[0].status, "pending");
  assert.equal(h.context.alwaysListeningOutputInFlightRef.current, false);
});

test("disabling spoken feedback preserves all queued replies and rearms normal dictation", async () => {
  const statuses = [];
  const h = harness(
    { isProcessing: true },
    {
      window: {
        electronAPI: {
          canReadHandsFreeMessage: async () => true,
          reportHandsFreeReadback: (entry, status) => statuses.push([entry.id, status]),
        },
      },
    }
  );
  h.push("Agent reply", "codex", { id: "agent", attempt: 1 });
  h.push("Contact reply", "discord", { id: "contact", attempt: 1 });
  await flush();
  h.setSettings({ spokenFeedbackEnabled: false });
  h.state.isProcessing = false;
  await h.tick();
  assert.deepEqual(h.spoken, []);
  assert.ok(statuses.some(([id, status]) => id === "agent" && status === "pending"));
  assert.ok(statuses.some(([id, status]) => id === "contact" && status === "pending"));
  assert.equal(h.restarts.length, 1, "disabling feedback must not strand hands-free dictation");
});

test("a later explicit interruption does not change a paused reply into an archive deletion", async () => {
  const statuses = [];
  const h = harness(
    { isProcessing: true },
    {
      window: {
        electronAPI: {
          canReadHandsFreeMessage: async () => true,
          reportHandsFreeReadback: (entry, status) => statuses.push([entry.id, status]),
        },
      },
    }
  );
  h.push("Paused reply", "codex", { id: "paused", attempt: 1 });
  await flush();
  h.pause(true);
  h.pause(false);
  h.push("Later reply", "codex", { id: "later", attempt: 1 });
  h.interrupt();
  await h.tick();
  assert.deepEqual(h.spoken, []);
  assert.ok(statuses.some(([id, status]) => id === "paused" && status === "pending"));
  assert.ok(statuses.some(([id, status]) => id === "later" && status === "skipped"));
});

test("an inbox item skipped while waiting never reaches speech output", async () => {
  let allowed = true;
  const h = harness(
    { isProcessing: true },
    {
      window: { electronAPI: { canReadHandsFreeMessage: async () => allowed } },
    }
  );
  h.push("Skip me", "codex", { id: "message", attempt: 1 });
  await flush();
  allowed = false;
  h.state.isProcessing = false;
  await h.tick();
  assert.deepEqual(h.spoken, []);
});

test("failed speech is not acknowledged as successfully read", async () => {
  const acknowledgements = [];
  const h = harness(
    {},
    {
      window: {
        electronAPI: {
          canReadHandsFreeMessage: async () => true,
          reportHandsFreeReadback: (_ref, status) => acknowledgements.push(status),
        },
      },
      speakFeedback: async () => ({ success: false }),
    }
  );
  h.push("Reply", "codex", { id: "message", attempt: 1 });
  await flush();
  assert.ok(acknowledgements.includes("error"));
  assert.ok(!acknowledgements.includes("read"));
});

test("inbox replay cannot bypass the global readback-off setting", async () => {
  const acknowledgements = [];
  const h = harness(
    {},
    {
      window: {
        electronAPI: {
          canReadHandsFreeMessage: async () => true,
          reportHandsFreeReadback: (_ref, status) => acknowledgements.push(status),
        },
      },
    }
  );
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
  h.interrupt();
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

// --- P05 regression: unread replies must stay pending when audio-manager state
// is unavailable. The drain reports `status || "skipped"`, so a bare `return;`
// (undefined) silently acknowledges an untouched reply as skipped and lets the
// FIFO move on. The retained inbox/archive copy must survive, nothing may speak
// or acknowledge skipped/read, and only an explicit Replay after a working
// manager is restored may re-speak it. No automatic re-delivery is expected.

test("an unread reply stays pending when audio-manager state is unavailable on the first check", async () => {
  const removed = [];
  const session = new HandsFreeSession({ archive: { remove: (key) => removed.push(key) } });
  const entry = session.receive("codex", { text: "State-less reply" });
  session.items.forEach((item) => {
    item.archiveKey = item.id;
  });
  const statuses = [];
  const h = harness(
    {},
    {
      window: {
        electronAPI: {
          canReadHandsFreeMessage: async (ref) => session.canRead(ref),
          reportHandsFreeReadback: (ref, status) => {
            statuses.push([ref.id, status]);
            session.ack(ref, status);
          },
        },
      },
    }
  );
  h.context.audioManagerRef.current.getState = () => undefined;
  h.push(entry.text, entry.kind, entry);
  await flush();
  await h.tick();
  assert.deepEqual(h.spoken, [], "a missing audio manager must never speak the reply");
  assert.equal(session.items[0].status, "pending");
  assert.ok(session.items[0].archiveKey, "the saved inbox copy is retained");
  assert.deepEqual(
    removed,
    [],
    "no saved reply is acknowledged or deleted while state is unavailable"
  );
  assert.ok(
    !statuses.some(([, status]) => status === "skipped" || status === "read"),
    "an unavailable audio manager must not acknowledge the reply as skipped or read"
  );

  // Manual recovery only: restore a working manager and explicitly Replay.
  h.context.audioManagerRef.current.getState = () => h.state;
  const replay = session.replay(entry.id);
  h.push(replay.text, replay.kind, replay);
  await flush();
  await h.tick();
  assert.deepEqual(
    h.spoken,
    ["State-less reply"],
    "the retained reply speaks after explicit replay"
  );
});

test("an unread reply stays pending when state disappears right after cancelling a proven-silent capture", async () => {
  const removed = [];
  const session = new HandsFreeSession({ archive: { remove: (key) => removed.push(key) } });
  const entry = session.receive("discord", { text: "Silent-capture reply", contactAlias: "sam" });
  session.items.forEach((item) => {
    item.archiveKey = item.id;
  });
  const statuses = [];
  const h = harness(
    { isRecording: true },
    {
      window: {
        electronAPI: {
          canReadHandsFreeMessage: async (ref) => session.canRead(ref),
          reportHandsFreeReadback: (ref, status) => {
            statuses.push([ref.id, status]);
            session.ack(ref, status);
          },
        },
      },
    }
  );
  let stateGone = false;
  h.context.audioManagerRef.current.getState = () => (stateGone ? undefined : h.state);
  h.context.audioManagerRef.current.cancelRecording = () => {
    h.state.isRecording = false;
    stateGone = true;
  };
  h.push(entry.text, entry.kind, entry);
  await flush();
  await h.tick();
  assert.deepEqual(h.spoken, [], "losing state after cancelRecording must not speak the reply");
  assert.equal(session.items[0].status, "pending");
  assert.ok(session.items[0].archiveKey, "the saved inbox copy is retained");
  assert.deepEqual(
    removed,
    [],
    "the silent-capture cancellation path must not delete the saved reply"
  );
  assert.ok(
    !statuses.some(([, status]) => status === "skipped" || status === "read"),
    "cancelling a silent capture then losing state must not acknowledge the reply"
  );

  // Restoring a working manager plus an explicit Replay speaks the same retained reply.
  stateGone = false;
  h.context.audioManagerRef.current.cancelRecording = () => {
    h.state.isRecording = false;
  };
  const replay = session.replay(entry.id);
  h.push(replay.text, replay.kind, replay);
  await flush();
  await h.tick();
  assert.deepEqual(h.spoken, ["Silent-capture reply"]);
});
