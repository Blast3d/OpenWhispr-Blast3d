const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const {
  createRendererServer,
  installBrowserGlobals,
  installHookDom,
} = require("../lib/rendererTestHarness");

async function waitFor(predicate) {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Expected renderer phase not reached");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("actual renderer interrupts ordinary playback, greets, reopens reply capture and resumes saved FIFO", async (t) => {
  let root = null;
  const listeners = {};
  const speech = [];
  const outcomes = [];
  const speechOutcomes = [];
  const callChecks = [];
  let denyFreshCheck = false;
  let pendingFreshCheck;
  let deferFreshCheck = false;
  let activeSpeech;
  let releaseStartupClaim;
  let releaseIdeas;
  let foreground = { text: "Hey Jacob, you're in VS Code Codex.", speakerKind: "codex" };
  let foregroundReads = 0;
  let stops = 0;
  t.after(async () => {
    activeSpeech?.({ success: true, skipped: true });
    if (root) await React.act(async () => root.unmount());
    delete globalThis.__completionPriorityAudio;
  });
  const api = {
    takeStartupGreeting: () =>
      new Promise((resolve) => {
        releaseStartupClaim = resolve;
      }),
    takeStartupIdeas: () =>
      new Promise((resolve) => {
        releaseIdeas = resolve;
      }),
    resolveStartupGreeting: async (ideasOnly) => {
      if (ideasOnly) return { text: "Three researched ideas.", speakerKind: "codex" };
      foregroundReads++;
      return foreground;
    },
    updateCompletionContext: async () => ({}),
    canReadHandsFreeMessage: async () => true,
    canSpeakCompletion: async (id, verifyCall = true) => {
      callChecks.push({ id, verifyCall });
      if (verifyCall && deferFreshCheck)
        return new Promise((resolve) => {
          pendingFreshCheck = resolve;
        });
      return !(verifyCall && denyFreshCheck);
    },
    reportHandsFreeReadback: (entry, status) => outcomes.push([entry.id, status]),
    reportCompletionSpeech: (id, status) => speechOutcomes.push([id, status]),
    speakText: (text, options) => {
      speech.push({ text, options });
      return new Promise((resolve) => {
        activeSpeech = resolve;
      });
    },
    stopSpeech: async () => {
      stops++;
      activeSpeech?.({ success: true, skipped: true });
    },
  };
  for (const event of ["CompletionSpeech", "CompletionConversation", "HandsFreeReadbackReady"])
    api[`on${event}`] = (callback) => {
      listeners[event] = callback;
      return () => {};
    };
  for (const event of [
    "ToggleDictation",
    "ToggleVoiceAgent",
    "ToggleTranslation",
    "StartDictation",
    "PrepareDictation",
    "CancelDictationPreparation",
    "StopDictation",
  ])
    api[`on${event}`] = () => () => {};
  installBrowserGlobals(t, { window: { electronAPI: api } });
  const container = installHookDom(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-completion-priority-",
    noExternal: ["react-i18next"],
    mockModules: {
      "/helpers/audioManager": `export default class FakeAudioManager {
        constructor() { this.state = {}; this.starts = 0; this.sttConfig = {}; globalThis.__completionPriorityAudio = this; }
        getState() { return this.state; }
        setCallbacks(callbacks) { this.callbacks = callbacks; }
        setVoiceAgentRequested() {}
        setAssistantSelectionContext() {}
        setTranslationRequested() {}
        shouldUseStreaming() { return false; }
        startRecording() { this.starts++; this.state.isRecording = true; return Promise.resolve(true); }
        cleanup() {}
      }`,
      "/stores/settingsStore": `const settings = { audioProfile: 'away', readbackVoiceProvider: 'openai', handsFreeSpokenCommands: true, spokenFeedbackEnabled: true, alwaysListeningDictation: true, responseReadbackEnabled: true, discordReadbackEnabled: true, useLocalWhisper: false, snippets: [] }; export const getSettings = () => settings; export const useSettingsStore = { getState: () => settings, subscribe: () => () => {} };`,
      "/stores/policyStore": `export const usePolicyStore = { getState: () => ({ status: 'unmanaged' }), subscribe: () => () => {} };`,
      "/utils/logger": `const noop = () => {}; export default { trace: noop, debug: noop, info: noop, warn: noop, error: noop, fatal: noop, logReasoning: noop };`,
      "react-i18next": `const translate = (key) => key; export const useTranslation = () => ({ t: translate });`,
    },
  });
  const { useAudioRecording } = await vite.ssrLoadModule("/hooks/useAudioRecording.js");
  root = createRoot(container);
  const toast = () => {};
  function Harness() {
    useAudioRecording(toast);
    return null;
  }
  await React.act(async () => root.render(React.createElement(Harness)));
  await waitFor(() => releaseStartupClaim);
  globalThis.__completionPriorityAudio.state.isRecording = true;
  releaseStartupClaim(true);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(speech.length, 0, "the startup greeting must wait for current dictation");
  assert.equal(foregroundReads, 0, "do not inspect focus while the greeting waits");
  foreground = { text: "Hey Jacob, you're in Discord." };
  globalThis.__completionPriorityAudio.state.isRecording = false;
  await waitFor(() => speech.length === 1);
  const startup = speech.shift();
  assert.equal(startup.text, "Hey Jacob, you're in Discord.");
  assert.equal(startup.options.speakerKind, undefined);
  assert.equal(foregroundReads, 1);
  assert.equal(startup.options.interrupt, false);
  assert.equal(startup.options.readbackVoiceProvider, "openai");
  assert.equal(startup.options.announcement, "startup");
  assert.deepEqual(outcomes, []);
  activeSpeech({ success: true });

  globalThis.__completionPriorityAudio.state.isRecording = true;
  releaseIdeas(true);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(speech.length, 0, "research must wait for dictation to finish");
  globalThis.__completionPriorityAudio.state.isRecording = false;
  await waitFor(() => speech.length === 1);
  const ideas = speech.shift();
  assert.equal(ideas.text, "Three researched ideas.");
  assert.equal(ideas.options.announcement, "startup");
  assert.equal(ideas.options.queue, true);
  activeSpeech({ success: true });

  const mic = globalThis.__completionPriorityAudio;
  const oldStarts = mic.starts;
  listeners.CompletionConversation({ id: "pickup", active: true, ringing: true });
  listeners.CompletionConversation({ id: "pickup", active: true, listeningForHello: true });
  await React.act(async () => waitFor(() => mic.starts > oldStarts));
  assert.equal(mic.state.isRecording, true, "the phone microphone must open for hello");
  assert.equal(speech.length, 0, "a visible peer must stay silent");
  mic.state.isRecording = false;
  listeners.CompletionConversation({ id: "pickup", active: false });
  const pickupStarts = mic.starts;

  listeners.HandsFreeReadbackReady({ id: "first", text: "Ordinary long answer", kind: "codex" });
  listeners.HandsFreeReadbackReady({ id: "second", text: "Next answer", kind: "codex" });
  await waitFor(() => speech.length === 1);
  listeners.CompletionConversation({ id: "call", active: true });
  const intro = "Hey Jake, it's Clanker. Your project's done. Should I read the update?";
  listeners.CompletionSpeech({ id: "greeting", text: intro, phase: "greeting" });
  await waitFor(() => speech.length === 2);
  assert.equal(stops, 1);
  assert.equal(speech[1].text, intro);
  assert.equal(speech[1].options.queue, false);
  assert.equal(speech[1].options.interrupt, true);
  assert.equal(speech[1].options.backend, "piper-only");
  assert.ok(callChecks.some((check) => check.id === "greeting" && check.verifyCall === false));
  assert.equal(callChecks.filter((check) => check.id === "greeting" && check.verifyCall).length, 1);
  activeSpeech({ success: true });
  await waitFor(() => speechOutcomes.length === 1);
  assert.deepEqual(speechOutcomes, [["greeting", "read"]]);
  assert.equal(
    outcomes.some(([id, status]) => id === "first" && status === "skipped"),
    false
  );
  await React.act(async () => waitFor(() => mic.starts > pickupStarts));
  assert.equal(
    speech.length,
    2,
    `ordinary playback must stay held while the user answers: ${speech.map((s) => s.text).join(" / ")}`
  );
  globalThis.__completionPriorityAudio.state.isRecording = false;
  listeners.CompletionConversation({ id: "call", active: false });
  await waitFor(() => speech.length === 3);
  assert.equal(speech[2].text, "Ordinary long answer");
  activeSpeech({ success: true });
  await waitFor(() => speech.length === 4);
  assert.equal(speech[3].text, "Next answer");
  activeSpeech({ success: true });
  await waitFor(() => outcomes.some(([id, status]) => id === "second" && status === "read"));
  denyFreshCheck = true;
  globalThis.__completionPriorityAudio.state.isRecording = false;
  listeners.CompletionSpeech({ id: "lost-call", text: "Must not play", phase: "greeting" });
  await waitFor(() =>
    speechOutcomes.some(([id, status]) => id === "lost-call" && status === "skipped")
  );
  assert.equal(
    speech.length,
    4,
    "a cheap active-lease check cannot replace final call verification"
  );
  denyFreshCheck = false;
  deferFreshCheck = true;
  globalThis.__completionPriorityAudio.state.isRecording = false;
  listeners.CompletionSpeech({
    id: "capture-race",
    text: "Must preserve capture",
    phase: "greeting",
  });
  await waitFor(() => pendingFreshCheck);
  await globalThis.__completionPriorityAudio.startRecording();
  pendingFreshCheck(true);
  await waitFor(() =>
    speechOutcomes.some(([id, status]) => id === "capture-race" && status === "skipped")
  );
  assert.equal(
    speech.length,
    4,
    "manual capture starting during the final check must block speech"
  );
  assert.equal(globalThis.__completionPriorityAudio.state.isRecording, true);
});
