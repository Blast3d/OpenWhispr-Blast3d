const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { extractFunctionSource } = require("./harness/functionSource");

// Exercise the actual method with a synthetic IPC boundary: never paste into
// the running app or change the user's clipboard during this regression test.
function setup(pasteText) {
  const source = fs.readFileSync(require.resolve("../../src/helpers/audioManager"), "utf8");
  const start = source.indexOf("  async safePaste(");
  const end = source.indexOf("\n  async saveTranscription(", start);
  const notices = [];
  const warnings = [];
  const manager = vm.runInNewContext(`({${source.slice(start, end)}})`, {
    window: { electronAPI: { pasteText } },
    logger: { warn: (...args) => warnings.push(args) },
  });
  manager.onError = (notice) => notices.push(notice);
  return { manager, notices, warnings };
}

test("held question paste preserves recovery instructions without blaming permissions or retrying", async () => {
  let calls = 0;
  const message =
    "Question answer routing needs to be selected again. Say Clanker answer question to retry, or Clanker switch to Codex to resume normal chat. Your text is on the clipboard.";
  const { manager, notices, warnings } = setup(async () => {
    calls++;
    throw new Error(message);
  });
  assert.equal(await manager.safePaste("a private draft"), false);
  assert.equal(calls, 1);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].description, message);
  assert.doesNotMatch(notices[0].description, /accessibility permissions/i);
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(JSON.stringify(warnings), /a private draft/);
});

test("declined and duplicate sends retain their specific explanation", async () => {
  for (const duplicate of [false, true]) {
    const { manager, notices } = setup(async () => ({
      success: false,
      duplicate,
      message: "Fixture send declined",
    }));
    assert.equal(await manager.safePaste("fixture"), false);
    assert.equal(notices[0].description, "Fixture send declined");
    assert.equal(notices[0].title, duplicate ? "Duplicate send stopped" : "Paste Error");
    assert.equal(notices[0].variant, duplicate ? "default" : undefined);
  }
});

test("successful paste produces no error notice or warning", async () => {
  const { manager, notices, warnings } = setup(async () => ({ success: true }));
  assert.equal(await manager.safePaste("fixture"), true);
  assert.equal(notices.length, 0);
  assert.equal(warnings.length, 0);
});

test("a held question answer carries its typed failure into renderer feedback", async () => {
  const { manager, notices } = setup(async () => ({
    success: false,
    blocked: true,
    code: "QUESTION_ANSWER_HELD",
    message: "Please review the question card before trying again.",
  }));
  assert.equal(await manager.safePaste("fixture"), false);
  assert.equal(notices[0].code, "QUESTION_ANSWER_HELD");
});

test("only a typed question failure speaks a concise serialized notice and honors opt-outs", async () => {
  const source = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");
  for (const mode of ["on", "ordinary", "off", "paused", "shutdown", "muted", "reject"]) {
    const spoken = [];
    const warnings = [];
    const context = {
      setIsPreparing() {},
      setIsStopping() {},
      onDemoEventRef: { current: null },
      demoKindRef: { current: "dictation" },
      window: { electronAPI: {} },
      t() {},
      getRecordingErrorTitle: () => "Paste Error",
      getRecordingErrorDescription: () => "Fixture failure",
      getSettings: () => ({
        handsFreeSpokenCommands: true,
        spokenFeedbackEnabled: mode !== "muted",
        questionReadbackEnabled: mode !== "off",
      }),
      handsFreePausedRef: { current: mode === "paused" },
      appServicesShuttingDownRef: { current: mode === "shutdown" },
      speakFeedback: async (...args) => {
        spoken.push(args);
        if (mode === "reject") throw new Error("fixture speech unavailable");
      },
      logger: { warn: (...args) => warnings.push(args) },
      showDictationError() {},
      toast() {},
    };
    const callback = vm.runInNewContext(`(${extractFunctionSource(source, "onError")})`, context);
    await callback({
      title: "Paste Error",
      code: mode === "ordinary" ? "PASTE_ERROR" : "QUESTION_ANSWER_HELD",
    });
    await new Promise(setImmediate);
    assert.equal(spoken.length, ["on", "reject"].includes(mode) ? 1 : 0, mode);
    if (spoken.length) {
      assert.match(spoken[0][0], /check the question panel/i);
      assert.equal(spoken[0][2].queue, true);
      assert.equal(spoken[0][2].interrupt, false);
    }
    assert.equal(warnings.length, mode === "reject" ? 1 : 0);
  }
});

test("paste completion waits for held-answer feedback before listening can rearm", async () => {
  const { manager } = setup(async () => ({ success: false, code: "QUESTION_ANSWER_HELD" }));
  let release;
  manager.onError = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  let finished = false;
  const pending = manager.safePaste("fixture").then(() => {
    finished = true;
  });
  await new Promise(setImmediate);
  assert.equal(finished, false);
  release();
  await pending;
  assert.equal(finished, true);
});
