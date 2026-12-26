const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadAudioManager } = require("./harness/audioManager");
const { installMicCaptureGlobals } = require("../lib/rendererTestHarness");

const source = fs.readFileSync(
  path.join(__dirname, "../../src/hooks/useAudioRecording.js"),
  "utf8"
);
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const noop = () => {};

function hookHarness(stage) {
  const gate = deferred();
  const entered = deferred();
  const calls = [];
  const state = { isRecording: false, isProcessing: false, isStreaming: false };
  const pauseAt = async (boundary, result) => {
    if (stage === boundary) {
      entered.resolve();
      await gate.promise;
    }
    return result;
  };
  const manager = {
    sttConfig: stage === "stt-config" ? null : {},
    getState: () => state,
    resumeAfterCaptureSafety: () => pauseAt("recovery", true),
    prepareMicCapture: () => calls.push("prepare"),
    cancelPreparedMicCapture: () => calls.push("cancel-preparation"),
    cancelRecording: () => {
      calls.push("cancel-recording");
      return false;
    },
    setVoiceAgentRequested: noop,
    setAssistantSelectionContext: noop,
    setTranslationRequested: noop,
    shouldUseStreaming: () => false,
    startRecording: async () => {
      calls.push("start-recording");
      state.isRecording = true;
      return true;
    },
    startStreamingRecording: () => assert.fail("cancelled hook entered streaming startup"),
  };
  const context = {
    useCallback: (fn) => fn,
    crypto: { randomUUID: () => "cancel-start-test" },
    audioManagerRef: { current: manager },
    getSettings: () => ({ pauseMediaOnDictation: false }),
    usePolicyStore: { getState: () => ({}) },
    isManagedTranscriptionActive: () => false,
    isTranscriptionContextAllowed: () => true,
    canStartDictation: () => true,
    isAgentAllowed: () => true,
    isScreenContextAllowed: () => false,
    getOnboardingDemoKind: () => null,
    needsSttConfigBeforeStart: () => stage === "stt-config",
    waitForVisualFrames: () => pauseAt("visual-frame"),
    t: (value) => value,
    toast: noop,
    dismissDictationError: noop,
    clearHandsFreeAutoStop: noop,
    clearAlwaysListeningRestart: noop,
    reportLifecycle: noop,
    setIsStopping: noop,
    setIsPreparing: noop,
    setIsAssistantVoice: noop,
    playStartCue: noop,
    logger: { warn: noop, info: noop },
    window: {
      electronAPI: {
        captureDictationTarget: () => pauseAt("target-capture"),
        getSttConfig: () => pauseAt("stt-config", { success: false }),
      },
    },
  };
  for (const name of [
    "appServicesShuttingDownRef",
    "handsFreePausedRef",
    "automaticCaptureRef",
    "ringingCallRef",
    "activeCallIdRef",
    "callCaptureIdRef",
    "startLockRef",
    "stopRequestedDuringStartRef",
    "previewCommandTextRef",
    "pendingSpokenCommandRef",
    "autoStopRequestedRef",
    "dictationSubmissionIdRef",
    "pushForceStoppedRef",
    "forceStoppedRef",
    "preparationGenerationRef",
    "demoKindRef",
    "reportedLifecycleRef",
  ]) {
    context[name] = { current: name === "preparationGenerationRef" ? 0 : null };
  }
  context.lastStartOptionsRef = { current: {} };
  const begin = source.indexOf("  const performStartRecording =");
  const end = source.indexOf("  const performStopRecording =", begin);
  const cancelBegin = source.indexOf("  const cancelRecording = useCallback");
  const cancelEnd = source.indexOf("  const cancelProcessing =", cancelBegin);
  vm.runInNewContext(
    source.slice(begin, end) +
      source.slice(cancelBegin, cancelEnd) +
      "\nglobalThis.start = performStartRecording; globalThis.cancel = cancelRecording;",
    context
  );
  context.window.electronAPI.onCancelDictationPreparation = (callback) => {
    context.cancelPreparation = callback;
  };
  const preparationCancelBegin = source.indexOf("    const disposeCancelPreparation =");
  const preparationCancelEnd = source.indexOf("    const disposeStop =", preparationCancelBegin);
  vm.runInNewContext(source.slice(preparationCancelBegin, preparationCancelEnd), context);
  return { context, manager, state, calls, gate, entered };
}

for (const stage of ["recovery", "visual-frame", "target-capture", "stt-config"]) {
  test(`cancel while awaiting ${stage} prevents the hook from starting either capture route`, async () => {
    const h = hookHarness(stage);
    const pending = h.context.start();
    await h.entered.promise;
    await h.context.cancel();
    h.gate.resolve();
    assert.equal(await pending, false);
    assert.equal(h.state.isRecording, false);
    assert.equal(h.calls.includes("start-recording"), false);
    assert.equal(h.context.startLockRef.current, false);
  });
}

test("ringing prevents an automatic start but manual capture still reaches preparation", async () => {
  const h = hookHarness("visual-frame");
  h.context.ringingCallRef.current = h.context.activeCallIdRef.current = "outgoing";
  assert.equal(await h.context.start({ automatic: true }), false);
  assert.deepEqual(h.calls, []);
  const pending = h.context.start();
  await h.entered.promise;
  assert.equal(h.context.automaticCaptureRef.current, false);
  assert.equal(h.context.callCaptureIdRef.current, null);
  await h.context.cancel();
  h.gate.resolve();
  assert.equal(await pending, false);
});

test("shutdown while awaiting target capture prevents later streaming startup", async () => {
  const h = hookHarness("target-capture");
  h.manager.shouldUseStreaming = () => true;
  const pending = h.context.start();
  await h.entered.promise;
  h.context.appServicesShuttingDownRef.current = true;
  h.gate.resolve();
  assert.equal(await pending, false);
  assert.equal(h.state.isRecording, false);
});

test("an abandoned hook start does not start or reset a replacement manager", async () => {
  const h = hookHarness("target-capture");
  const pending = h.context.start();
  await h.entered.promise;
  const replacement = {
    ...h.manager,
    startRecording: () => assert.fail("stale start reached replacement"),
  };
  const newerLock = {};
  h.context.audioManagerRef.current = replacement;
  h.context.preparationGenerationRef.current++;
  h.context.startLockRef.current = newerLock;
  h.context.setIsPreparing = () => assert.fail("stale start reset replacement UI");
  h.gate.resolve();
  assert.equal(await pending, false);
  assert.equal(h.context.startLockRef.current, newerLock);
});

for (const boundary of ["prepared", "prepared-stream", "constraints", "microphone"]) {
  test(`batch cancellation during ${boundary} acquisition releases late resources without recording`, async (t) => {
    const { createManager } = await loadAudioManager(t, {
      cachePrefix: "ow-capture-cancel-",
      settingsKey: "__captureCancelSettings",
    });
    installMicCaptureGlobals(t);
    const gate = deferred();
    const entered = deferred();
    const events = [];
    const stream = {
      getAudioTracks: () => [],
      getTracks: () => [{ stop: () => events.push("track-stop") }],
    };
    const at = async (name, value) => {
      if (boundary === name) {
        entered.resolve();
        await gate.promise;
      }
      return value;
    };
    const manager = createManager({
      isRecording: false,
      isProcessing: false,
      isStreaming: false,
      preparedMicCapture: {
        take: () =>
          boundary === "prepared-stream"
            ? at("prepared-stream", { stream, constraints: { audio: true } })
            : at("prepared", null),
        cancel: noop,
      },
      micRecovery: { stop: noop },
      isRecordingAllowedByPolicy: () => true,
      getAudioConstraints: () => at("constraints", { audio: true }),
      _acquireCaptureStream: () => at("microphone", stream),
      _startPcmTap: () => ({ close: () => events.push("tap-close"), attach: noop }),
      _markCaptureStreamReleased: noop,
      createBatchRecorder: () => events.push("recorder"),
      beginMicRecovery: async () => events.push("recovery"),
      onError: (error) => assert.fail(JSON.stringify(error)),
    });
    t.after(() => manager.teardownSpeechGate());
    const pending = manager.startRecording();
    await entered.promise;
    manager.cancelRecording();
    gate.resolve();
    assert.equal(await pending, false);
    assert.equal(manager.isRecording, false);
    assert.equal(events.includes("recorder"), false);
    assert.equal(events.includes("recovery"), false);
    if (boundary === "microphone" || boundary === "prepared-stream") {
      assert.equal(events.filter((event) => event === "track-stop").length, 1);
    }
    if (boundary === "microphone") {
      assert.equal(events.filter((event) => event === "tap-close").length, 1);
    }
  });
}

for (const boundary of ["preview", "recovery"]) {
  test(`cancel while batch ${boundary} startup awaits cannot resume preview or report a successful start`, async (t) => {
    const { createManager, window } = await loadAudioManager(t, {
      cachePrefix: "ow-capture-post-start-cancel-",
      settingsKey: "__capturePostStartCancelSettings",
      settings: { useLocalWhisper: true, showTranscriptionPreview: true },
    });
    installMicCaptureGlobals(t);
    const gate = deferred();
    const entered = deferred();
    const calls = [];
    const pauseAt = async (name) => {
      if (boundary === name) {
        entered.resolve();
        await gate.promise;
      }
    };
    const BaseContext = globalThis.AudioContext;
    globalThis.AudioContext = class extends BaseContext {
      constructor() {
        super();
        this.audioWorklet.addModule = () => pauseAt("preview");
      }
    };
    window.electronAPI.startDictationPreview = () => calls.push("preview-start");
    const stream = { getAudioTracks: () => [], getTracks: () => [{ stop: noop }] };
    const manager = createManager({
      isRecording: false,
      isProcessing: false,
      isStreaming: false,
      preparedMicCapture: { take: async () => null, cancel: noop },
      micRecovery: { stop: noop, start: () => pauseAt("recovery") },
      isRecordingAllowedByPolicy: () => true,
      getAudioConstraints: async () => ({ audio: true }),
      _acquireCaptureStream: async () => stream,
      _startPcmTap: () => null,
      _markCaptureStreamReleased: noop,
      getWorkletBlobUrl: () => "blob:synthetic",
      cleanupPreview: () => {
        manager._previewAudioContext = null;
        manager._previewSource = null;
      },
      persistDiscardedBatchRecording: noop,
      createBatchRecorder() {
        this.mediaRecorder = {
          state: "recording",
          stream,
          stop() {
            this.state = "inactive";
            this.onstop?.();
          },
        };
      },
      onError: (error) => assert.fail(JSON.stringify(error)),
    });
    t.after(() => manager.teardownSpeechGate());
    const pending = manager.startRecording();
    await entered.promise;
    assert.equal(manager.cancelRecording(), true);
    assert.equal(manager.isRecording, false);
    // The old start must finish before the next capture may own shared resources.
    assert.equal(await manager.startRecording(), false);
    gate.resolve();
    assert.equal(await pending, false);
    assert.equal(manager.isRecording, false);
    assert.equal(manager._batchStartInProgress, false);
    if (boundary === "preview") assert.deepEqual(calls, []);
  });
}

test("teardown during a real capture acquisition cannot install a late microphone hold", async (t) => {
  const { createManager } = await loadAudioManager(t, {
    cachePrefix: "ow-capture-teardown-",
    settingsKey: "__captureTeardownSettings",
  });
  installMicCaptureGlobals(t);
  const entered = deferred();
  const gate = deferred();
  const calls = [];
  navigator.mediaDevices.getUserMedia = () => {
    entered.resolve();
    return gate.promise;
  };
  const stream = {
    getAudioTracks: () => [],
    getTracks: () => [{ stop: () => calls.push("track-stop") }],
  };
  const manager = createManager({
    isRecording: false,
    isProcessing: false,
    isStreaming: false,
    preparedMicCapture: { take: async () => null, cancel: noop },
    micRecovery: { stop: noop },
    micStreamHold: {
      acquireClone: () => null,
      touch: noop,
      drop: noop,
      adoptAndClone: (value) => {
        calls.push("late-hold");
        return value;
      },
    },
    isRecordingAllowedByPolicy: () => true,
    getAudioConstraints: async () => ({ audio: true }),
    acquireHealthyMicStream: async (value) => value,
    getStreamingProvider: () => ({ stop: noop }),
  });
  const pending = manager.startRecording();
  await entered.promise;
  manager.cleanup();
  gate.resolve(stream);
  assert.equal(await pending, false);
  assert.deepEqual(calls, ["track-stop"]);
});

test("a cancelled device-open failure cannot retry on the default microphone", async (t) => {
  const { createManager } = await loadAudioManager(t, {
    cachePrefix: "ow-capture-cancel-fallback-",
    settingsKey: "__captureCancelFallbackSettings",
  });
  const entered = deferred();
  const gate = deferred();
  let opens = 0;
  let closedTaps = 0;
  const manager = createManager({
    isRecording: false,
    preparedMicCapture: { take: async () => null, cancel: noop },
    micRecovery: { stop: noop },
    isRecordingAllowedByPolicy: () => true,
    getAudioConstraints: async () => ({ audio: true }),
    _startPcmTap: () => ({
      close: () => {
        closedTaps++;
      },
    }),
    _acquireCaptureStream: async () => {
      opens++;
      entered.resolve();
      await gate.promise;
      const error = new Error("selected microphone disappeared");
      error.name = "OverconstrainedError";
      throw error;
    },
    onError: () => assert.fail("an explicitly cancelled start must not display an error"),
  });
  const pending = manager.startRecording();
  await entered.promise;
  manager.cancelRecording();
  gate.resolve();
  assert.equal(await pending, false);
  assert.equal(opens, 1);
  assert.equal(closedTaps, 1);
});

test("standalone preparation cancellation abandons an overlapping batch start before its microphone arrives", async (t) => {
  const { createManager } = await loadAudioManager(t, {
    cachePrefix: "ow-preparation-cancel-start-",
    settingsKey: "__preparationCancelStartSettings",
  });
  installMicCaptureGlobals(t);
  const h = hookHarness();
  const entered = deferred();
  const gate = deferred();
  let released = 0;
  const manager = createManager({
    ...h.manager,
    isRecording: false,
    isProcessing: false,
    isStreaming: false,
    getState() {
      return this;
    },
    preparedMicCapture: { take: async () => null, cancel: noop },
    micRecovery: { stop: noop },
    isRecordingAllowedByPolicy: () => true,
    getAudioConstraints: async () => ({ audio: true }),
    _startPcmTap: () => null,
    _acquireCaptureStream: async () => {
      entered.resolve();
      await gate.promise;
      return {
        getAudioTracks: () => [],
        getTracks: () => [
          {
            stop: () => {
              released++;
            },
          },
        ],
      };
    },
    _markCaptureStreamReleased: noop,
    createBatchRecorder: noop,
    beginMicRecovery: async () => {},
  });
  delete manager.startRecording;
  delete manager.cancelRecording;
  h.context.audioManagerRef.current = manager;
  t.after(() => manager.teardownSpeechGate());
  const pending = h.context.start();
  await entered.promise;
  h.context.cancelPreparation();
  gate.resolve();
  assert.equal(await pending, false);
  assert.equal(manager.isRecording, false);
  assert.equal(released, 1);
});

test("preparation-only cancellation does not invalidate an already-recording session", () => {
  const h = hookHarness();
  h.state.isRecording = true;
  h.context.startLockRef.current = {};
  h.context.preparationGenerationRef.current = 7;
  h.context.setIsPreparing = () => assert.fail("active recording UI must remain unchanged");
  h.context.cancelPreparation();
  assert.equal(h.state.isRecording, true);
  assert.equal(h.context.preparationGenerationRef.current, 7);
  assert.equal(h.calls.includes("cancel-recording"), false);
});
