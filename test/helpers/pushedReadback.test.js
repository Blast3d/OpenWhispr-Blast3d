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
const HELD_QUESTION_NOTICE =
  "I couldn't select the question's answer box. Please open the question panel.";

test("renderer carries helper voice role through FIFO without tagging the main reply", async () => {
  const requests = [];
  const h = harness(
    {},
    { speakFeedback: async (text, _settings, options) => requests.push({ text, options }) }
  );
  h.push("Echo: Checks passed.", "codex", {
    speakerRole: "helper",
    speakerName: "Echo",
    helperSessionId: "child",
  });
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
    ringingCallRef: { current: null },
    automaticCaptureRef: { current: true },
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
      return { success: true };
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
    ringingCallRef: { current: null },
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
    clearTimeout(timer) {
      timers.delete(timer);
    },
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

function questionHarness() {
  const events = [];
  const focused = [];
  const reports = [];
  let allowed = true;
  const entry = {
    id: "question-1",
    attempt: 1,
    kind: "codex",
    responseType: "question",
    questionPrompt: "Which workspace should I use?",
    questionCount: 1,
    sourceEventId: "codex-question:session-1:call-1",
    sessionId: "session-1",
    text: "Which workspace should I use? One or two?",
  };
  const h = harness(
    {},
    {
      window: {
        electronAPI: {
          canReadHandsFreeMessage: async () => allowed,
          reportHandsFreeReadback: (ref, status) => {
            events.push(status);
            reports.push({ id: ref.id, status });
          },
          setAutoFocusQuestions: async () => ({ success: true }),
          prepareReadbackQuestion: async () => {
            events.push("prepare");
            return { success: true };
          },
          focusReadbackQuestion: async (id) => {
            focused.push(id);
            events.push("focus");
            return { success: true, questionFocused: true };
          },
        },
      },
      speakFeedback: async (text) => {
        events.push("speech");
        h.spoken.push(text);
        return { success: true };
      },
      toast() {},
    }
  );
  Object.assign(h.settings, { questionReadbackEnabled: true, autoFocusQuestions: true });
  return {
    ...h,
    entry,
    events,
    focused,
    reports,
    setAllowed: (value) => {
      allowed = value;
    },
    pushQuestion: () => h.push(entry.text, entry.kind, entry),
  };
}

test("a fresh question focuses only after successful speech and before its read acknowledgement", async () => {
  const h = questionHarness();
  let finish;
  h.context.speakFeedback = () => {
    h.events.push("speech");
    return new Promise((resolve) => {
      finish = resolve;
    });
  };
  h.pushQuestion();
  await flush();
  assert.deepEqual(h.events, ["queued", "reading", "prepare", "speech"]);
  assert.deepEqual(h.focused, []);
  finish({ success: true });
  await flush();
  assert.deepEqual(h.events, ["queued", "reading", "prepare", "speech", "focus", "read"]);
  assert.deepEqual(h.focused, [h.entry.id]);
  assert.equal(h.restarts.length, 1);
});

for (const preparation of ["missing", "denied", "unconfirmed", "throws"]) {
  test(`question focus requires a confirmed pre-speech preparation: ${preparation}`, async () => {
    const h = questionHarness();
    if (preparation === "missing") delete h.context.window.electronAPI.prepareReadbackQuestion;
    else
      h.context.window.electronAPI.prepareReadbackQuestion = async () => {
        if (preparation === "throws") throw new Error("synthetic preparation failure");
        return preparation === "denied" ? { success: false, blocked: true } : {};
      };
    h.pushQuestion();
    await flush();
    assert.deepEqual(h.spoken, [h.entry.text, HELD_QUESTION_NOTICE]);
    assert.deepEqual(h.focused, []);
    assert.ok(h.reports.some((report) => report.id === h.entry.id && report.status === "read"));
  });
}

test("the normalized question cue is spoken once while the raw matching prompt stays unchanged", async () => {
  const h = questionHarness();
  const session = new HandsFreeSession();
  const entry = session.receive("codex", h.entry);
  assert.equal(entry.text, `Question for you. Please answer. ${h.entry.text}`);
  assert.equal(entry.questionPrompt, h.entry.questionPrompt);
  h.push(entry.text, entry.kind, entry);
  await flush();
  assert.deepEqual(h.spoken, [entry.text]);
  assert.deepEqual(h.focused, [entry.id]);
});

test("a held-focus notice uses the serialized speech path without repeating the question", async () => {
  const h = questionHarness();
  const requests = [];
  h.context.window.electronAPI.prepareReadbackQuestion = async () => ({ success: false });
  h.context.speakFeedback = async (text, _settings, options) => {
    requests.push({ text, options });
    return { success: true };
  };
  h.pushQuestion();
  await flush();
  assert.deepEqual(
    requests.map((request) => request.text),
    [h.entry.text, HELD_QUESTION_NOTICE]
  );
  for (const request of requests) {
    assert.equal(request.options.queue, true);
    assert.equal(request.options.interrupt, false);
  }
  assert.ok(h.reports.some((report) => report.id === h.entry.id && report.status === "read"));
});

for (const [reason, status] of [
  ["pause", "pending"],
  ["barge-in", "skipped"],
]) {
  test(`${reason} during the held-focus notice preserves the question disposition`, async () => {
    const h = questionHarness();
    let finishNotice;
    h.context.window.electronAPI.prepareReadbackQuestion = async () => ({ success: false });
    h.context.speakFeedback = (text) => {
      h.spoken.push(text);
      return text === HELD_QUESTION_NOTICE
        ? new Promise((resolve) => {
            finishNotice = resolve;
          })
        : Promise.resolve({ success: true });
    };
    h.pushQuestion();
    await flush();
    assert.deepEqual(h.spoken, [h.entry.text, HELD_QUESTION_NOTICE]);
    assert.equal(typeof finishNotice, "function");
    if (reason === "pause") h.pause(true);
    else h.interrupt();
    finishNotice({ success: true });
    await flush();
    assert.deepEqual(h.focused, []);
    assert.ok(h.reports.some((report) => report.id === h.entry.id && report.status === status));
    assert.ok(!h.reports.some((report) => report.id === h.entry.id && report.status === "read"));
    assert.equal(h.context.alwaysListeningOutputInFlightRef.current, false);
  });
}

test("question readback opt-out stops an active held-focus notice and retains the question", async () => {
  const h = questionHarness();
  let finishNotice;
  let stops = 0;
  h.context.window.electronAPI.prepareReadbackQuestion = async () => ({ success: false });
  h.context.speakFeedback = (text) => {
    h.spoken.push(text);
    return text === HELD_QUESTION_NOTICE
      ? new Promise((resolve) => {
          finishNotice = resolve;
        })
      : Promise.resolve({ success: true });
  };
  h.context.window.electronAPI.stopSpeech = async () => {
    stops++;
    finishNotice({ success: true, skipped: true });
  };
  h.pushQuestion();
  await flush();
  h.setSettings({ questionReadbackEnabled: false });
  await flush();
  assert.equal(stops, 1);
  assert.deepEqual(h.focused, []);
  assert.ok(h.reports.some((report) => report.id === h.entry.id && report.status === "pending"));
  assert.ok(!h.reports.some((report) => report.id === h.entry.id && report.status === "read"));
});

for (const failure of ["unsuccessful", "throws"]) {
  test(`notice speech that ${failure} does not repeat the question or strand later replies`, async () => {
    const h = questionHarness();
    h.context.window.electronAPI.prepareReadbackQuestion = async () => ({ success: false });
    h.context.speakFeedback = async (text) => {
      h.spoken.push(text);
      if (text === HELD_QUESTION_NOTICE && failure === "throws")
        throw new Error("synthetic notice speech failure");
      return { success: text !== HELD_QUESTION_NOTICE };
    };
    h.pushQuestion();
    h.push("The next reply.", "codex", { id: "final-after-notice", attempt: 1 });
    await flush();
    assert.deepEqual(h.spoken, [h.entry.text, HELD_QUESTION_NOTICE, "The next reply."]);
    assert.ok(h.reports.some((report) => report.id === h.entry.id && report.status === "read"));
    assert.equal(h.context.responseReadbackWaitingRef.current, false);
    assert.equal(h.restarts.length, 1);
  });
}

test("barge-in during question preparation suppresses both speech and focus", async () => {
  const h = questionHarness();
  let finishPreparation;
  h.context.window.electronAPI.prepareReadbackQuestion = () =>
    new Promise((resolve) => {
      finishPreparation = resolve;
    });
  h.pushQuestion();
  await flush();
  assert.equal(typeof finishPreparation, "function");
  assert.deepEqual(h.spoken, []);
  h.interrupt();
  finishPreparation({ success: true });
  await flush();
  assert.deepEqual(h.spoken, []);
  assert.deepEqual(h.focused, []);
  assert.ok(!h.reports.some((report) => report.id === h.entry.id && report.status === "read"));
});

test("an inbox question skipped or deselected during preparation never starts speech or focus", async () => {
  const h = questionHarness();
  let finishPreparation;
  h.context.window.electronAPI.prepareReadbackQuestion = () =>
    new Promise((resolve) => {
      finishPreparation = resolve;
    });
  h.pushQuestion();
  await flush();
  assert.equal(typeof finishPreparation, "function");
  assert.deepEqual(h.spoken, []);
  h.setAllowed(false);
  finishPreparation({ success: true });
  await flush();
  assert.deepEqual(h.spoken, [], "neither the canceled question nor a focus notice may speak");
  assert.deepEqual(h.focused, []);
  assert.ok(h.reports.some((report) => report.id === h.entry.id && report.status === "skipped"));
  assert.ok(!h.reports.some((report) => report.id === h.entry.id && report.status === "read"));
});

test("manual capture starting during question preparation is preserved without speech or focus", async () => {
  const h = questionHarness();
  let finishPreparation;
  h.context.window.electronAPI.prepareReadbackQuestion = () =>
    new Promise((resolve) => {
      finishPreparation = resolve;
    });
  h.pushQuestion();
  await flush();
  assert.equal(typeof finishPreparation, "function");
  h.state.isRecording = true;
  finishPreparation({ success: true });
  await flush();
  assert.deepEqual(h.spoken, []);
  assert.deepEqual(h.focused, []);
  assert.equal(h.cancelled(), 0);
  assert.equal(h.state.isRecording, true);
});

test("question readback stays available when ordinary final-answer readback is disabled", async () => {
  const h = questionHarness();
  h.settings.responseReadbackEnabled = false;
  h.pushQuestion();
  h.push("An ordinary final reply.", "codex", { id: "final-1", attempt: 1 });
  await flush();
  assert.deepEqual(h.spoken, [h.entry.text]);
  assert.deepEqual(h.focused, [h.entry.id]);
});

test("Away reads a DM question once without preparing or focusing the desktop answer field", async () => {
  const h = questionHarness();
  let receive;
  h.context.window.electronAPI.onCodexResponseReady = (callback) => {
    receive = callback;
  };
  const start = source.indexOf("    const disposeCodexReadback =");
  const end = source.indexOf("    const disposeCursorReadback =", start);
  vm.runInNewContext(source.slice(start, end), h.context);
  Object.assign(h.settings, { audioProfile: "away", responseReadbackEnabled: false });
  const copy = {
    ...h.entry, awayReadback: true, remoteDelivery: true, questionCount: 2,
    text: "Question 1 of 2. Where? Choice 1. Home. Choice 2. Office. Question 2 of 2. When?",
  };
  receive(copy);
  await flush();
  assert.deepEqual(h.spoken, [copy.text]);
  assert.deepEqual(h.focused, []);
  assert.ok(!h.events.includes("prepare"));
  receive({ ...copy, recovered: true });
  receive({ ...copy, responseType: "final" });
  h.settings.questionReadbackEnabled = false;
  receive(copy);
  h.settings.questionReadbackEnabled = true;
  h.settings.audioProfile = "home";
  receive(copy);
  await flush();
  assert.deepEqual(h.spoken, [copy.text]);

  Object.assign(h.settings, { audioProfile: "away", responseReadbackEnabled: true });
  receive({
    id: "short",
    attempt: 1,
    kind: "codex",
    text: "All set.",
    responseType: "final",
    awayReadback: true,
  });
  await flush();
  assert.deepEqual(h.spoken, [copy.text, "All set."]);
});

test("the Codex push subscriber admits questions independently and suppresses recovered or remote deliveries", async () => {
  const h = questionHarness();
  let receive;
  h.context.window.electronAPI.onCodexResponseReady = (callback) => {
    receive = callback;
  };
  const start = source.indexOf("    const disposeCodexReadback =");
  const end = source.indexOf("    const disposeCursorReadback =", start);
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(source.slice(start, end), h.context);
  h.settings.responseReadbackEnabled = false;
  receive({ ...h.entry, id: "recovered-question", recovered: true });
  receive({ ...h.entry, id: "remote-question", remoteDelivery: true });
  receive({ ...h.entry, id: "muted-final", responseType: "final" });
  receive(h.entry);
  await flush();
  assert.deepEqual(h.spoken, [h.entry.text]);
  assert.deepEqual(h.focused, [h.entry.id]);
});

for (const result of [{ success: false }, { success: true, skipped: true }, {}, undefined]) {
  test(`question focus requires confirmed speech success: ${JSON.stringify(result)}`, async () => {
    const h = questionHarness();
    h.context.speakFeedback = async (text) => {
      h.spoken.push(text);
      return result;
    };
    h.pushQuestion();
    await flush();
    assert.deepEqual(h.focused, []);
    assert.deepEqual(h.spoken, [h.entry.text], "failed speech must not trigger the focus notice");
  });
}

for (const [name, changes] of [
  ["final reply", { responseType: "final" }],
  ["acknowledgment", { responseType: "acknowledgment" }],
  ["failure", { responseType: "failure" }],
  ["helper question", { speakerRole: "helper", speakerName: "Helper", helperSessionId: "child-1" }],
  ["explicit replay", { attempt: 2 }],
  ["recovered question", { recovered: true }],
  ["remote delivery", { remoteDelivery: true }],
  ["another provider", { kind: "claude-code" }],
]) {
  test(`automatic question focus excludes ${name}`, async () => {
    const h = questionHarness();
    Object.assign(h.entry, changes);
    h.pushQuestion();
    await flush();
    assert.deepEqual(h.focused, []);
    assert.ok(!h.spoken.includes(HELD_QUESTION_NOTICE));
  });
}

test("question readback opt-out prevents speech and focus", async () => {
  const h = questionHarness();
  h.settings.questionReadbackEnabled = false;
  h.pushQuestion();
  await flush();
  assert.deepEqual(h.spoken, []);
  assert.deepEqual(h.focused, []);
  assert.ok(!h.events.includes("read"));
});

test("focus opt-out keeps the question audible and leaves the existing composer alone", async () => {
  const h = questionHarness();
  h.settings.autoFocusQuestions = false;
  h.pushQuestion();
  await flush();
  assert.deepEqual(h.spoken, [h.entry.text]);
  assert.deepEqual(h.focused, []);
  assert.ok(h.events.includes("read"));
});

test("turning focus off during question playback blocks the delayed focus", async () => {
  const h = questionHarness();
  let finish;
  h.context.speakFeedback = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  h.pushQuestion();
  await flush();
  h.setSettings({ autoFocusQuestions: false });
  finish({ success: true });
  await flush();
  assert.deepEqual(h.focused, []);
  assert.ok(h.events.includes("read"));
});

test("focus opt-out is rechecked after the post-speech inbox validation awaits", async () => {
  const h = questionHarness();
  let validate;
  h.context.window.electronAPI.canReadHandsFreeMessage = async () => {
    if (!h.events.includes("speech")) return true;
    return new Promise((resolve) => {
      validate = resolve;
    });
  };
  h.pushQuestion();
  await flush();
  assert.equal(
    typeof validate,
    "function",
    "completed speech must revalidate the current inbox item"
  );
  h.setSettings({ autoFocusQuestions: false });
  validate(true);
  await flush();
  assert.deepEqual(h.focused, []);
});

test("turning question readback off during playback stops it without focusing", async () => {
  const h = questionHarness();
  let finish;
  let stops = 0;
  h.context.speakFeedback = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  h.context.window.electronAPI.stopSpeech = async () => {
    stops++;
    finish({ success: true, skipped: true });
  };
  h.pushQuestion();
  await flush();
  h.setSettings({ questionReadbackEnabled: false });
  await flush();
  assert.equal(stops, 1);
  assert.deepEqual(h.focused, []);
  assert.ok(!h.events.includes("read"));
});

for (const reason of ["conversation changed", "interrupted", "paused", "shutdown"]) {
  test(`question focus is suppressed when playback completes after ${reason}`, async () => {
    const h = questionHarness();
    let finish;
    h.context.speakFeedback = (text) => {
      h.spoken.push(text);
      return new Promise((resolve) => {
        finish = resolve;
      });
    };
    h.pushQuestion();
    await flush();
    if (reason === "conversation changed") h.setAllowed(false);
    if (reason === "interrupted") h.interrupt();
    if (reason === "paused") h.context.handsFreePausedRef.current = true;
    if (reason === "shutdown") h.context.appServicesShuttingDownRef.current = true;
    finish({ success: true });
    await flush();
    assert.deepEqual(h.focused, []);
    assert.deepEqual(h.spoken, [h.entry.text]);
  });
}

for (const [reason, status] of [
  ["pause", "pending"],
  ["barge-in", "skipped"],
]) {
  test(`${reason} invalidates the main-process question lease while focus IPC is pending`, async () => {
    const h = questionHarness();
    let finishFocus;
    h.context.window.electronAPI.focusReadbackQuestion = () =>
      new Promise((resolve) => {
        finishFocus = resolve;
      });
    h.pushQuestion();
    await flush();
    assert.equal(typeof finishFocus, "function");
    if (reason === "pause") h.pause(true);
    else h.interrupt();
    assert.ok(
      h.reports.some((report) => report.id === h.entry.id && report.status === status),
      "the main-process reading lease must be invalidated before the native request finishes"
    );
    finishFocus({ success: false, blocked: true });
    await flush();
    assert.ok(!h.reports.some((report) => report.id === h.entry.id && report.status === "read"));
    assert.equal(h.context.alwaysListeningOutputInFlightRef.current, false);
  });
}

test("muting ordinary reply readback does not cancel an in-flight question focus lease", async () => {
  const h = questionHarness();
  let finishFocus;
  h.context.window.electronAPI.focusReadbackQuestion = () =>
    new Promise((resolve) => {
      finishFocus = resolve;
    });
  h.pushQuestion();
  await flush();
  h.setSettings({ responseReadbackEnabled: false });
  assert.ok(!h.reports.some((report) => report.id === h.entry.id && report.status === "pending"));
  finishFocus({ success: true, questionFocused: true });
  await flush();
  assert.ok(h.reports.some((report) => report.id === h.entry.id && report.status === "read"));
});

test("a changed conversation while focus is pending suppresses the stale focus-failure notice", async () => {
  const h = questionHarness();
  let finishFocus;
  h.context.window.electronAPI.focusReadbackQuestion = () =>
    new Promise((resolve) => {
      finishFocus = resolve;
    });
  h.pushQuestion();
  await flush();
  assert.equal(typeof finishFocus, "function");
  h.setAllowed(false);
  finishFocus({ success: false, blocked: true });
  await flush();
  assert.deepEqual(h.spoken, [h.entry.text]);
});

test("a priority call invalidates the question focus lease before waiting for native focus to finish", async () => {
  const h = questionHarness();
  let finishFocus;
  h.context.window.electronAPI.focusReadbackQuestion = () =>
    new Promise((resolve) => {
      finishFocus = resolve;
    });
  h.context.window.electronAPI.stopSpeech = async () => {};
  h.context.window.electronAPI.canSpeakCompletion = async () => true;
  h.pushQuestion();
  await flush();
  assert.equal(typeof finishFocus, "function");
  h.push("The priority call.", "completion", { completionSpeechId: "call-1" });
  assert.ok(
    h.reports.some((report) => report.id === h.entry.id && report.status === "pending"),
    "priority takeover must release the native question focus lease immediately"
  );
  h.setAllowed(false);
  finishFocus({ success: false, blocked: true });
  await flush();
  assert.deepEqual(h.spoken, [h.entry.text, "The priority call."]);
  assert.equal(h.context.responseReadbackWaitingRef.current, false);
});

for (const rejection of ["missing", "blocked", "unconfirmed", "throws"]) {
  test(`a focus operation that ${rejection} does not replay the already-spoken question or strand later replies`, async () => {
    const h = questionHarness();
    if (rejection === "missing") delete h.context.window.electronAPI.focusReadbackQuestion;
    else
      h.context.window.electronAPI.focusReadbackQuestion = async () => {
        if (rejection === "throws") throw new Error("synthetic focus failure");
        return rejection === "unconfirmed" ? {} : { success: false, blocked: true };
      };
    h.pushQuestion();
    h.push("The next reply.", "codex", { id: "final-2", attempt: 1 });
    await flush();
    assert.deepEqual(h.spoken, [h.entry.text, HELD_QUESTION_NOTICE, "The next reply."]);
    assert.ok(h.reports.some((report) => report.id === h.entry.id && report.status === "read"));
    assert.ok(!h.reports.some((report) => report.id === h.entry.id && report.status === "error"));
    assert.equal(h.context.responseReadbackWaitingRef.current, false);
    assert.equal(h.context.alwaysListeningOutputInFlightRef.current, false);
    assert.equal(h.restarts.length, 1);
  });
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

test("lifecycle teardown keeps unread saved replies pending and cancels the re-arm", async () => {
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

  // Take the readback statements from the hook's own shutdown listener and effect
  // cleanup, so this fails if either site reports a deliberate skip again.
  const statements = (start, end) => {
    const body = source.slice(start, end);
    return body
      .split("\n")
      .filter((line) =>
        /invalidateResponseReadback\(|responseReadbackGenerationRef\.current \+= 1/.test(line)
      )
      .join("\n");
  };
  const shutdownStart = source.indexOf("window.electronAPI.onAppServicesShutdown?.(() => {");
  const shutdown = statements(shutdownStart, source.indexOf("\n    });", shutdownStart));
  const cleanupStart = source.indexOf("    // Cleanup\n    return () => {");
  const cleanup = statements(cleanupStart, source.indexOf('reportLifecycle("idle")', cleanupStart));
  assert.ok(shutdown.includes("invalidateResponseReadback("), "shutdown listener was not found");
  assert.ok(cleanup.includes("invalidateResponseReadback("), "effect cleanup was not found");

  vm.runInNewContext(shutdown, h.context);
  h.state.isProcessing = false;
  await h.tick();
  assert.deepEqual(h.spoken, []);
  assert.deepEqual(
    session.items.map((item) => item.status),
    ["pending", "pending"]
  );
  assert.deepEqual(removed, [], "shutdown must never acknowledge or delete saved replies");
  assert.deepEqual(h.restarts, [], "shutdown must not re-arm dictation");

  h.state.isProcessing = true;
  const replay = session.replay(first.id);
  h.push(replay.text, replay.kind, replay);
  await flush();
  vm.runInNewContext(cleanup, h.context);
  h.state.isProcessing = false;
  await h.tick();
  assert.deepEqual(h.spoken, []);
  assert.equal(session.items[0].status, "pending");
  assert.deepEqual(removed, [], "effect cleanup must never acknowledge or delete saved replies");
});

test("unconfirmed playback never acknowledges an ordinary saved reply as read", async () => {
  for (const result of [undefined, null, {}, { success: false }]) {
    const dispositions = [];
    const h = harness({}, { speakFeedback: async () => result });
    h.context.window.electronAPI.canReadHandsFreeMessage = async () => true;
    h.context.window.electronAPI.reportHandsFreeReadback = (_entry, status) =>
      dispositions.push(status);
    h.push("Keep this unread", "orchestrator", { id: "unconfirmed", attempt: 1 });
    await flush();
    assert.equal(dispositions.at(-1), "error");
    assert.ok(!dispositions.includes("read"));
  }
});
