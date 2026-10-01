const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../../src/hooks/useAudioRecording.js"),
  "utf8"
);

function extractOnTranscriptionComplete() {
  const start = source.indexOf("      onTranscriptionComplete: async (result) => {");
  const end = source.indexOf("\n      onTranslationFallback:", start);
  assert.ok(start >= 0 && end > start, "onTranscriptionComplete test seam exists");
  const raw = source.slice(start, end);
  const fnBody = raw.slice(raw.indexOf("async (result)"));
  const closeIndex = fnBody.lastIndexOf("}");
  return fnBody.slice(0, closeIndex + 1);
}

function extractPerformStartRecording() {
  const start = source.indexOf("  const performStartRecording = useCallback(");
  const marker =
    "[t, toast, dismissDictationError, clearHandsFreeAutoStop, clearAlwaysListeningRestart, reportLifecycle]";
  const end = source.indexOf(marker, start);
  assert.ok(start >= 0 && end > start, "performStartRecording test seam exists");
  const raw = source.slice(start, end);
  const fnBody = raw.slice(raw.indexOf("async ({"));
  const closeIndex = fnBody.lastIndexOf("}");
  return fnBody.slice(0, closeIndex + 1);
}

function buildCompletionHarness(overrides = {}) {
  const calls = {
    completePreview: [],
    safePaste: [],
    assistant: [],
    replaceSelectedText: [],
    clipboardWrites: [],
    saveTranscription: [],
    toasts: [],
  };
  const settings = {
    snippets: [],
    autoPasteEnabled: false,
    keepTranscriptionInClipboard: false,
    pressEnterAfterTargetPaste: false,
    useLocalWhisper: false,
    ...overrides.settings,
  };
  const context = {
    alwaysListeningOutputInFlightRef: { current: false },
    forceStoppedRef: { current: !!overrides.forceStopped },
    pushForceStoppedRef: { current: !!overrides.forceStopped },
    dismissDictationError: () => {},
    t: (key) => key,
    expandSnippets: (text) => text,
    getSettings: () => settings,
    handleSpokenTranscriptCommand: async (text) => ({ text }),
    setTranscript: () => {},
    onDemoEventRef: { current: () => {} },
    demoKindRef: { current: "dictation" },
    performance: { now: () => 0 },
    localStorage: { getItem: () => "true" },
    onAssistantCommandRef: { current: (payload) => calls.assistant.push(payload) },
    toast: (entry) => calls.toasts.push(entry),
    isAccessibilitySkipped: () => false,
    dictationSubmissionIdRef: { current: "sub-1" },
    logger: { warn() {}, info() {}, error() {} },
    speakFeedback: async () => {},
    scheduleAlwaysListeningRestart: () => {},
    showDictationError: (entry) =>
      calls.toasts.push({ presentation: "dictation-error", ...entry }),
    audioManagerRef: {
      current: {
        shouldUseStreaming: () => false,
        warmupStreamingConnection: () => {},
        saveTranscription: async (text, rawText, meta) => {
          calls.saveTranscription.push({ text, rawText, meta });
          return overrides.saveTranscriptionResult !== undefined
            ? overrides.saveTranscriptionResult
            : true;
        },
        safePaste: async (text, options) => {
          calls.safePaste.push({ text, options });
          return overrides.pasteSucceeds !== false;
        },
      },
    },
    window: {
      electronAPI: {
        hideDictationPreview: () => {},
        completeDictationPreview: (payload) => calls.completePreview.push(payload),
        reportHandsFreePipeline: () => {},
        replaceSelectedText: async (...args) => {
          calls.replaceSelectedText.push(args);
          return { success: true };
        },
        writeClipboard: async (text) => {
          calls.clipboardWrites.push(text);
          if (overrides.clipboardThrows) throw new Error("clipboard unavailable");
          if (overrides.clipboardReturnsUndefined) return undefined;
          return { success: overrides.clipboardSucceeds !== false };
        },
        notifyLimitReached: () => {},
      },
    },
  };
  const fn = vm.runInNewContext(`(${extractOnTranscriptionComplete()})`, context);
  return { fn, calls };
}

function buildStartHarness({ canStart, forceStopped = false } = {}) {
  const audioManager = {
    resumeAfterCaptureSafety: async () => true,
    getState: () => ({ isRecording: true }),
    prepareMicCapture: () => {},
    setVoiceAgentRequested: () => {},
    setAssistantSelectionContext: () => {},
    setTranslationRequested: () => {},
    sttConfig: { success: true },
    shouldUseStreaming: () => false,
    startRecording: async () => true,
  };
  const calls = { toasts: [] };
  const context = {
    appServicesShuttingDownRef: { current: false },
    startLockRef: { current: false },
    stopRequestedDuringStartRef: { current: false },
    forceStoppedRef: { current: forceStopped },
    pushForceStoppedRef: { current: forceStopped },
    previewCommandTextRef: { current: "" },
    pendingSpokenCommandRef: { current: null },
    autoStopRequestedRef: { current: false },
    dictationSubmissionIdRef: { current: null },
    lastStartOptionsRef: { current: {} },
    preparationGenerationRef: { current: 0 },
    reportedLifecycleRef: { current: null },
    demoKindRef: { current: "dictation" },
    getAssistantSelectionContextRef: { current: () => null },
    audioManagerRef: { current: audioManager },
    usePolicyStore: { getState: () => ({}) },
    isTranscriptionContextAllowed: () => true,
    isManagedTranscriptionActive: () => false,
    isAgentAllowed: () => true,
    isScreenContextAllowed: () => true,
    getSettings: () => ({ pauseMediaOnDictation: false, voiceAgentScreenContext: false }),
    canStartDictation: () => canStart,
    getOnboardingDemoKind: () => "dictation",
    waitForVisualFrames: async () => {},
    clearHandsFreeAutoStop: () => {},
    clearAlwaysListeningRestart: () => {},
    reportLifecycle: () => {},
    dismissDictationError: () => {},
    logger: { warn() {}, info() {} },
    playStartCue: async () => {},
    playStopCue: async () => {},
    toast: (entry) => calls.toasts.push(entry),
    t: (key) => key,
    crypto: { randomUUID: () => "test-uuid" },
    window: {
      electronAPI: {
        captureDictationTarget: async () => {},
        unregisterCancelHotkey: () => {},
        registerCancelHotkey: () => {},
        pauseMediaPlayback: () => {},
        getSttConfig: async () => ({ success: false }),
      },
    },
    setIsStopping: () => {},
    setIsPreparing: () => {},
    setIsAssistantVoice: () => {},
  };
  const fn = vm.runInNewContext(`(${extractPerformStartRecording()})`, context);
  return { fn, context };
}

test("a forced-stopped ordinary transcript is never pasted; it is saved and clipboard-recovered", async () => {
  const { fn, calls } = buildCompletionHarness({ forceStopped: true });
  await fn({
    success: true,
    text: "hello world",
    rawText: "hello world",
    clientTranscriptionId: "id-1",
    source: "openai",
  });
  assert.deepEqual(calls.safePaste, []);
  assert.deepEqual(calls.completePreview, []);
  assert.equal(calls.saveTranscription.length, 1);
  assert.equal(calls.saveTranscription[0].text, "hello world");
  assert.deepEqual(calls.clipboardWrites, ["hello world"]);
  const errorToast = calls.toasts.find((entry) => entry.presentation === "dictation-error");
  assert.ok(errorToast, "a recoverable error card must be shown");
  assert.equal(errorToast.description, "hooks.audioRecording.pushForceStopped.description");
  assert.equal(errorToast.transcript, "hello world");
});

test("autoPaste being enabled does not override a forced stop", async () => {
  const { fn, calls } = buildCompletionHarness({
    forceStopped: true,
    settings: { autoPasteEnabled: true, keepTranscriptionInClipboard: true },
  });
  await fn({ success: true, text: "typed text", rawText: "typed text", source: "openai" });
  assert.deepEqual(calls.safePaste, []);
  assert.deepEqual(calls.clipboardWrites, ["typed text"]);
});

test("a forced-stopped assistant-routed transcript never reaches the assistant handler", async () => {
  const { fn, calls } = buildCompletionHarness({ forceStopped: true });
  await fn({
    success: true,
    text: "command ask assistant",
    rawText: "command ask assistant",
    source: "openai",
    assistantConversation: { transcript: "ask assistant", screenContext: null, selectedContext: null },
  });
  assert.deepEqual(calls.assistant, []);
  assert.equal(calls.saveTranscription.length, 1);
});

test("a forced-stopped selection-edit transcript never calls replaceSelectedText", async () => {
  const { fn, calls } = buildCompletionHarness({
    forceStopped: true,
    settings: { autoPasteEnabled: true },
  });
  await fn({
    success: true,
    text: "replacement text",
    rawText: "replacement text",
    source: "openai",
    selectionEdit: { sessionId: "sel-1" },
  });
  assert.deepEqual(calls.replaceSelectedText, []);
  assert.equal(calls.saveTranscription.length, 1);
});

test("a clipboard write that throws during forced-stop recovery still saves history and never claims a copy", async () => {
  const { fn, calls } = buildCompletionHarness({ forceStopped: true, clipboardThrows: true });
  await fn({ success: true, text: "text a", rawText: "text a", source: "openai" });
  assert.equal(calls.saveTranscription.length, 1);
  const errorToast = calls.toasts[calls.toasts.length - 1];
  assert.equal(
    errorToast.description,
    "hooks.audioRecording.pushForceStopped.descriptionClipboardFailed"
  );
});

test("a clipboard bridge response with no success field is not described as a copy success", async () => {
  const { fn, calls } = buildCompletionHarness({
    forceStopped: true,
    clipboardReturnsUndefined: true,
  });
  await fn({ success: true, text: "text c", rawText: "text c", source: "openai" });
  assert.equal(calls.saveTranscription.length, 1);
  const errorToast = calls.toasts[calls.toasts.length - 1];
  assert.equal(
    errorToast.description,
    "hooks.audioRecording.pushForceStopped.descriptionClipboardFailed"
  );
  assert.equal(errorToast.transcript, "text c");
});

test("a clipboard bridge response reporting failure is not described as a copy success", async () => {
  const { fn, calls } = buildCompletionHarness({ forceStopped: true, clipboardSucceeds: false });
  await fn({ success: true, text: "text b", rawText: "text b", source: "openai" });
  assert.equal(calls.saveTranscription.length, 1);
  const errorToast = calls.toasts[calls.toasts.length - 1];
  assert.equal(
    errorToast.description,
    "hooks.audioRecording.pushForceStopped.descriptionClipboardFailed"
  );
});

test("a normal (non-forced) transcription still delivers via safePaste and saves history exactly once", async () => {
  const { fn, calls } = buildCompletionHarness({ settings: { autoPasteEnabled: true } });
  await fn({ success: true, text: "normal text", rawText: "normal text", source: "openai" });
  assert.equal(calls.safePaste.length, 1);
  assert.equal(calls.saveTranscription.length, 1);
  assert.equal(calls.completePreview.length, 1);
});

test("a history save reporting false (retention disabled) does not block normal delivery", async () => {
  const { fn, calls } = buildCompletionHarness({
    settings: { autoPasteEnabled: true },
    saveTranscriptionResult: false,
  });
  await fn({ success: true, text: "retained off", rawText: "retained off", source: "openai" });
  assert.equal(calls.safePaste.length, 1);
  assert.equal(calls.saveTranscription.length, 1);
});

test("a start rejected at the canStartDictation gate preserves a pending forced-stop flag", async () => {
  const { fn, context } = buildStartHarness({ canStart: false, forceStopped: true });
  const result = await fn({});
  assert.equal(result, false);
  assert.equal(
    context.forceStoppedRef.current,
    true,
    "a rejected start must not clear the forced flag"
  );
});

test("an admitted start clears the forced-stop flag before preparation begins", async () => {
  const { fn, context } = buildStartHarness({ canStart: true, forceStopped: true });
  const result = await fn({});
  assert.equal(result, true);
  assert.equal(
    context.forceStoppedRef.current,
    false,
    "an admitted new capture clears the forced flag so the next dictation delivers"
  );
});
