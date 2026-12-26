const test = require("node:test");
const assert = require("node:assert/strict");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
const fs = require("node:fs");
const vm = require("node:vm");
const { extractFunctionSource } = require("./harness/functionSource");

test("question readback and automatic focus default on and persist independently", async (t) => {
  const { storage } = installBrowserGlobals(t);
  const vite = await createRendererServer(t, { cachePrefix: "question-preferences-" });
  const { useSettingsStore } = await vite.ssrLoadModule("/stores/settingsStore.ts");
  const settings = useSettingsStore.getState();
  assert.equal(settings.questionReadbackEnabled, true);
  assert.equal(settings.autoFocusQuestions, true);
  settings.setAutoFocusQuestions(false);
  assert.equal(storage.getItem("autoFocusQuestions"), "false");
  assert.equal(useSettingsStore.getState().questionReadbackEnabled, true);
  settings.setQuestionReadbackEnabled(false);
  assert.equal(storage.getItem("questionReadbackEnabled"), "false");
});

test("question opt-outs survive loading saved settings", async (t) => {
  installBrowserGlobals(t, {
    initialStorage: {
      questionReadbackEnabled: "false",
      autoFocusQuestions: "false",
    },
  });
  const vite = await createRendererServer(t, { cachePrefix: "question-preferences-saved-" });
  const { useSettingsStore } = await vite.ssrLoadModule("/stores/settingsStore.ts");
  assert.equal(useSettingsStore.getState().questionReadbackEnabled, false);
  assert.equal(useSettingsStore.getState().autoFocusQuestions, false);
});

test("question prompt identity and replay-silence flags survive inbox normalization", () => {
  const session = new HandsFreeSession();
  const question = session.receive("codex", {
    text: "Which profile? One or two?",
    sessionId: "session",
    responseType: "question",
    questionPrompt: "Which profile?",
    questionCount: 1,
    recovered: true,
    remoteDelivery: true,
  });
  assert.equal(question.questionPrompt, "Which profile?");
  assert.equal(question.questionCount, 1);
  assert.equal(question.recovered, true);
  assert.equal(question.remoteDelivery, true);
  assert.ok(question.text.startsWith("Question for you. Please answer. "));
  assert.equal(session.snapshot().items[0].questionPrompt, question.questionPrompt);
  const answer = session.receive("codex", {
    text: "Finished.",
    sessionId: "session",
    questionPrompt: "spoof",
    questionCount: 1,
  });
  assert.equal(Object.hasOwn(answer, "questionPrompt"), false);
  assert.equal(answer.text, "Finished.");
});

test("question cue is idempotent and never changes the prompt used for answer matching", () => {
  const session = new HandsFreeSession();
  const entry = session.receive("codex", {
    text: "Question for you. Please answer. Which profile?",
    responseType: "question",
    questionPrompt: "Which profile?",
    questionCount: 1,
  });
  assert.equal(entry.text, "Question for you. Please answer. Which profile?");
  assert.equal(entry.questionPrompt, "Which profile?");
});

test("malformed question counts cannot become a single-question focus candidate", () => {
  for (const count of [undefined, 0, -1, 1.5, "1", 11]) {
    const session = new HandsFreeSession();
    const entry = session.receive("codex", {
      text: "Pick one",
      responseType: "question",
      questionPrompt: "Pick one",
      questionCount: count,
    });
    assert.equal(entry.questionCount, 0);
  }
});

test("explicit question voice controls change only their setting and never paste", async () => {
  const hook = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");
  const changes = [];
  const confirmations = [];
  const context = {
    ...(await import("../../src/helpers/spokenCommands.js")),
    pendingSpokenCommandRef: { current: null },
    useSettingsStore: {
      getState: () => ({
        setAutoFocusQuestions: (value) => changes.push(["focus", value]),
        setQuestionReadbackEnabled: (value) => changes.push(["speech", value]),
      }),
    },
    speakFeedback: async (message) => confirmations.push(message),
    window: { electronAPI: { pasteText: () => assert.fail("control must not paste") } },
  };
  const handler = vm.runInNewContext(
    `(${extractFunctionSource(hook, "handleSpokenTranscriptCommand")})`,
    context
  );
  for (const text of [
    "Clanker stop question focus",
    "Clanker start question focus.",
    "Clanker stop questions",
    "Clanker start questions",
  ])
    assert.equal((await handler(text, { handsFreeSpokenCommands: true })).discard, true);
  assert.deepEqual(changes, [
    ["focus", false],
    ["focus", true],
    ["speech", false],
    ["speech", true],
  ]);
  assert.equal(confirmations.length, 4);
});
