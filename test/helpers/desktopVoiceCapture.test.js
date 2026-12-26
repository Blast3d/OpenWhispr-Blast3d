const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const React = require("react");
const { createRoot } = require("react-dom/client");
const { extractFunctionSource } = require("./harness/functionSource");
const { loadAudioManager } = require("./harness/audioManager");
const {
  createRendererServer,
  installBrowserGlobals,
  installHookDom,
} = require("../lib/rendererTestHarness");

const phrase = "Clanker, desktop click Options";

test("the mounted hook prepares from both preview sources and acts only on a raw final", async (t) => {
  let root;
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
  });
  const calls = [];
  const passedThrough = [];
  const feedback = [];
  let preview;
  const { storage } = installBrowserGlobals(t, {
    initialStorage: { onboardingCompleted: "true" },
    window: {
      electronAPI: {
        onToggleDictation: () => () => {},
        onDictationCommandPreview: (callback) => {
          preview = callback;
        },
        desktopVoice: async (request) => {
          calls.push(request);
          if (request.body === "click unavailable") throw new Error("worker offline");
          return { ok: true, message: "Generic feedback" };
        },
        speakText: async (text) => feedback.push(text),
        answerCompletionAvailability: (text) => {
          passedThrough.push(text);
          return { consumed: true };
        },
        pasteText: () => assert.fail("desktop phrase must not reach paste or contact routing"),
      },
    },
  });
  const container = installHookDom(t);
  const settings = (globalThis.__desktopSettings = {
    handsFreeSpokenCommands: true,
    audioProfile: "home",
    spokenFeedbackEnabled: true,
  });
  t.after(() => {
    delete globalThis.__desktopSettings;
    delete globalThis.__desktopManager;
  });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-desktop-hook-",
    noExternal: ["react-i18next"],
    mockModules: {
      "/helpers/audioManager": `
        export default class Manager {
          constructor() { globalThis.__desktopManager = this; this.sttConfig = {}; }
          setCallbacks(callbacks) { this.callbacks = callbacks; }
          getState() { return { isRecording: this.recording }; }
          setVoiceAgentRequested() {}
          setAssistantSelectionContext() {}
          setTranslationRequested() {}
          shouldUseStreaming() { return false; }
          startRecording() { this.recording = true; return true; }
          cancelRecording() { this.recording = false; return true; }
          cleanup() {}
        }`,
      "/stores/settingsStore": `
        export const getSettings = () => globalThis.__desktopSettings;
        export const useSettingsStore = { subscribe: () => () => {}, getState: getSettings };`,
      "/stores/policyStore": `
        export const usePolicyStore = {
          getState: () => ({status: "unmanaged"}), subscribe: () => () => {}
        };`,
      "/utils/logger": "export default { debug() {}, info() {}, warn() {}, error() {} };",
      "/utils/visualFrame": "export const waitForVisualFrames = async () => {};",
      "/utils/dictationCues": "export function playStartCue() {} export function playStopCue() {}",
      "react-i18next": "const t = key => key; export const useTranslation = () => ({t});",
    },
  });
  const { useAudioRecording } = await vite.ssrLoadModule("/hooks/useAudioRecording.js");
  const toast = () => {};
  let api;
  function Harness() {
    api = useAudioRecording(toast);
    return null;
  }
  root = createRoot(container);
  await React.act(async () => root.render(React.createElement(Harness)));
  const manager = globalThis.__desktopManager;
  const start = () =>
    React.act(async () => {
      await api.startRecording();
      assert.equal(manager.recording, true);
    });
  const finish = (rawText, extra = {}) =>
    React.act(async () => {
      manager.recording = false;
      await manager.callbacks.onTranscriptionComplete({
        success: true,
        text: rawText,
        rawText,
        ...extra,
      });
    });
  await start();
  preview({ text: "Clanker, desktop" });
  preview({ text: "click Settings", append: true });
  preview({ text: "Clanker, desktop click Settings" });
  assert.deepEqual(
    calls.map((c) => c.kind),
    ["preview", "preview"]
  );
  await finish(phrase, { text: "Clanker message Sam send it" });
  await finish(phrase);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].kind, "execute");
  assert.equal(calls[2].body, "click Options");
  assert.deepEqual(feedback, []);
  assert.ok(calls[0].captureId);
  assert.ok(calls.every((c) => c.captureId === calls[0].captureId));

  await start();
  manager.streamingFinalText = "Clanker desktop";
  await React.act(async () => manager.callbacks.onStreamingCommit("Clanker desktop"));
  await React.act(async () => manager.callbacks.onPartialTranscript("click Options"));
  assert.equal(calls.at(-1).body, "click Options");
  assert.notEqual(calls.at(-1).captureId, calls[0].captureId);
  await finish(phrase, { desktopCaptureId: calls[0].captureId });
  assert.equal(calls.at(-1).kind, "preview");
  manager.recording = true;
  manager.streamingFinalText = "";
  await React.act(async () => manager.callbacks.onPartialTranscript("Clanker message Sam"));
  assert.equal(calls.at(-1).kind, "cancel");
  await finish("Clanker message Sam");

  await start();
  preview({ text: phrase });
  await React.act(async () => {
    await api.cancelRecording();
  });
  assert.equal(calls.at(-1).kind, "cancel");
  await finish(phrase);
  for (const text of [
    "Clicker desktop, show controls.",
    "Clinker desktop show controls.",
    "Flanker desktop show controls.",
  ]) {
    const before = calls.length;
    await start();
    await finish(text);
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1).kind, "execute");
    assert.equal(calls.at(-1).body, "show controls");
  }
  const count = calls.length;
  for (const text of [
    "Plank her deskop click Options",
    "Planker desktop click Options",
    "Clicker desktop click number one",
    "Clinker desktop click number one",
    "Flanker desktop click number one",
    "Clinker desktop show controls then send to Code",
    "Clicker desktop, show controls then click Options",
    "Clicker desktop, type hello into Search",
    "Clicker desktop, show controls. Clanker send to Code",
  ]) {
    await start();
    preview({ text });
    await finish(text, { text: phrase });
    assert.equal(feedback.at(-1), "Please repeat the full desktop command.");
    assert.equal(calls.length, count);
  }
  for (const overrides of [
    { warning: "salvaged" },
    { unconfirmedTranscript: true },
    { assistantConversation: { transcript: phrase } },
    { selectionEdit: { sessionId: "s1" } },
    { rawText: "ordinary text" },
    { rawText: undefined },
  ]) {
    await start();
    await finish(phrase, overrides);
  }
  settings.audioProfile = "away";
  await start();
  preview({ text: phrase });
  await finish(phrase);
  settings.audioProfile = "home";
  storage.removeItem("onboardingCompleted");
  await start();
  preview({ text: phrase });
  await finish(phrase);
  assert.equal(calls.length, count);
  storage.setItem("onboardingCompleted", "true");
  await start();
  await finish("Clanker desktop click unavailable");
  assert.equal(calls.at(-1).kind, "execute");
  assert.equal(feedback.at(-1), "Desktop control is unavailable.");
  assert.deepEqual(passedThrough, []);
  await start();
  await finish("ordinary text");
  settings.handsFreeSpokenCommands = false;
  await start();
  preview({ text: phrase });
  await finish(phrase);
  await start();
  await finish("Planker desktop");
  assert.deepEqual(passedThrough, ["ordinary text", phrase, "Planker desktop"]);
  assert.equal(calls.length, count + 1);
});

test("late acknowledgements and cancelled execution stay with the original capture", async () => {
  const { createDesktopVoiceCapture } = await import("../../src/helpers/desktopVoiceCapture.js");
  const sent = [];
  const pending = [];
  const capture = createDesktopVoiceCapture({
    commandsEnabled: () => true,
    allowed: () => true,
    send: ({ kind, captureId }) => {
      sent.push([kind, captureId]);
      return new Promise((resolve) => pending.push(resolve));
    },
  });
  capture.begin("one");
  capture.preview("Clanker desktop show controls");
  capture.preview("Clanker desktop hide controls");
  pending[0]({ ok: true });
  await Promise.resolve();
  assert.ok(!capture.fastEndpoint(performance.now() + 1000));
  pending[1]({ ok: true });
  await Promise.resolve();
  assert.ok(capture.fastEndpoint(performance.now() + 1000));
  const result = {
    success: true,
    rawText: "Clanker desktop hide controls",
    desktopCaptureId: "one",
  };
  const first = capture.finish(result);
  assert.ok(capture.finish(result).discard);
  capture.begin("two");
  pending[2]({ ok: true });
  pending[3]({ ok: true });
  assert.ok((await first).discard);
  assert.ok(capture.finish(result).discard);
  assert.equal(capture.id, "two");
  assert.deepEqual(sent, [
    ["preview", "one"],
    ["preview", "one"],
    ["execute", "one"],
    ["cancel", "one"],
  ]);
});

test("the actual silence poll shortens only stable closed phrases after voice stops", async () => {
  const { createDesktopVoiceCapture } = await import("../../src/helpers/desktopVoiceCapture.js");
  const source = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");
  const pollSource = extractFunctionSource(source, "startHandsFreeAutoStop");
  for (const [body, expectedQuiet, enabled = true] of [
    ["Clanker desktop show controls", 450],
    ["Clanker desktop hide controls", 450],
    ["Clanker desktop stop", 450],
    ["Clanker desktop scroll up", 750],
    ["Clanker desktop click number two", 750],
    ["Clanker desktop point to 12", 750],
    ["Clanker desktop focus number 3", 750],
    ["Clanker desktop show controls", 2400, false],
    ["Clanker desktop click number two then scroll up", 2400],
    [phrase, 2400],
    ["Clanker desktop scroll up then click Options", 2400],
    ["Clanker desktop type hello into Search", 2400],
    ["ordinary text", 2400],
  ]) {
    const capture = createDesktopVoiceCapture({
      commandsEnabled: () => true,
      allowed: () => true,
      send: async () => ({ ok: enabled }),
    });
    capture.begin("timing");
    const beforePreview = performance.now();
    capture.preview(body);
    assert.ok(!capture.fastEndpoint(performance.now() + 500), "no acknowledgement yet");
    await Promise.resolve();
    assert.ok(!capture.fastEndpoint(beforePreview + 100), "preview is still unstable");
    // Use whole virtual milliseconds so subtracting timestamps at the exact
    // quiet threshold cannot round down and add a spurious meter tick.
    let now = Math.ceil(performance.now());
    let level = 0.05;
    let poll;
    let stoppedAt;
    const manager = {
      desktopVoiceCapture: capture,
      getState: () => ({ isRecording: true }),
      getRecordingAudioLevel: () => level,
    };
    const ctx = {
      performance: { now: () => now },
      getSettings: () => ({ handsFreeSpokenCommands: true }),
      lastStartOptionsRef: { current: {} },
      audioManagerRef: { current: manager },
      clearHandsFreeAutoStop() {},
      captureSafetyReason: () => null,
      setInterval: (fn) => {
        poll = fn;
        return 1;
      },
      performStopRecording: () => {
        stoppedAt = now;
      },
      logger: { info() {} },
      window: {},
    };
    for (const name of [
      "autoStopInterval",
      "autoStopRecordingStartedAt",
      "autoStopSpeechStarted",
      "autoStopLastVoiceAt",
      "autoStopRequested",
      "appServicesShuttingDown",
    ]) {
      ctx[name + "Ref"] = { current: null };
    }
    vm.runInNewContext(
      source.match(/const HANDS_FREE_AUTO_STOP_.*;/g).join("\n") + "\n(" + pollSource + ")()",
      ctx
    );
    now += 1500;
    poll();
    now += 1500;
    poll();
    assert.equal(stoppedAt, undefined);
    const lastVoice = now;
    level = 0;
    for (let tick = 0; tick < 20; tick++) {
      now += 150;
      poll();
    }
    assert.equal(Math.round(stoppedAt - lastVoice), expectedQuiet, body);
  }
});

test("cleanup bypass and partial fallback metadata survive real transcription routes", async (t) => {
  const { window, createManager } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-desktop-stt-",
    settingsKey: "__desktopSttSettings",
    settings: {
      useCleanupModel: true,
      cleanupCloudMode: "openwhispr",
      handsFreeSpokenCommands: true,
    },
  });
  const results = [];
  let cleanups = 0;
  window.dispatchEvent = () => {};
  window.electronAPI.cloudStreamingUsage = async () => ({ success: true });
  window.electronAPI.cloudTranscribe = async () => ({ success: true, text: phrase });
  window.electronAPI.cloudReason = async () => {
    cleanups++;
    return { success: true, text: "oops" };
  };
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  t.after(() => delete navigator.onLine);
  const manager = createManager({
    onTranscriptionComplete: (result) => results.push(result),
    getEffectiveSttLanguage: () => "en",
    isDictionaryEcho: () => false,
    getWhisperPrompt: () => null,
    isReasoningAvailable: async () => {
      cleanups++;
      return false;
    },
    finalizeChineseScript: async (text) => text,
    streamingCleanupFns: [],
    micRecovery: { stop() {} },
    finishStreamingFallbackSegment: async () => {},
    mergeRecordedSegments: async () => null,
    awaitStreamingTextSettled: async () => {},
    getStreamingProvider: () => ({
      awaitsFinalTranscript: true,
      stop: async () => ({ success: true }),
    }),
    getStreamingProviderName: () => "openai-realtime",
    shouldUseStreaming: () => false,
  });
  for (const raw of [
    "Clicker desktop, show controls.",
    "Clinker desktop show controls.",
    "Flanker desktop show controls.",
    "Clinker desktop click number two.",
  ]) {
    assert.equal(await manager.processTranscriptionCore(raw, "openai"), raw);
  }
  const local = await manager.processWithLocalParakeet(null, undefined, { streamedText: phrase });
  assert.equal(local.rawText, phrase);
  const cloud = await manager.processWithOpenWhisprCloud(new Blob(["fixture"]));
  assert.equal(cloud.rawText, phrase);
  for (const [committed, partial] of [
    [phrase, ""],
    ["", phrase],
    [phrase, "actually wait"],
  ]) {
    manager.streamingFinalText = committed;
    manager.streamingPartialText = partial;
    await manager._finalizeStreamingRecording(null);
  }
  assert.deepEqual(
    results.map((r) => r.rawText),
    [phrase, phrase, phrase]
  );
  assert.deepEqual(
    results.map((r) => !!r.unconfirmedTranscript),
    [false, true, true]
  );
  const truncated = await manager.readTranscriptionStream(
    new Response(
      'data: {"type":"transcript.text.delta","delta":"Clanker desktop click Options"}\n\n'
    )
  );
  assert.equal(truncated.unconfirmedTranscript, true);
  assert.equal(cleanups, 0);
});
