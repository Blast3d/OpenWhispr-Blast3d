const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");

test("the real preview handler waits through incomplete controls and contact message bodies", async () => {
  const parser = await import("../../src/helpers/spokenCommands.js");
  const start = source.indexOf("const handleDictationCommandPreview =");
  const end = source.indexOf("const disposeToggle", start);
  const stops = [];
  const context = {
    ...parser,
    autoStopRequestedRef: { current: false },
    audioManagerRef: { current: { getState: () => ({ isRecording: true }) } },
    appServicesShuttingDownRef: { current: false },
    getSettings: () => ({ handsFreeSpokenCommands: true, spokenCommandPrefixRequired: true }),
    previewCommandTextRef: { current: "" },
    handsFreePausedRef: { current: false },
    pendingSpokenCommandRef: { current: null },
    logger: { info() {} },
    performStopRecording: () => stops.push("stop"),
  };
  vm.runInNewContext(
    source.slice(start, end) + "globalThis.preview = handleDictationCommandPreview;",
    context
  );
  for (const text of [
    "command switch",
    "command switch to",
    "command answer the",
    "command turn off",
  ]) {
    context.preview({ text });
    assert.equal(stops.length, 0, text);
  }
  for (const text of ["command dax", "are", "you free", "tonight"]) {
    context.preview({ text, append: text !== "command dax" });
    assert.equal(stops.length, 0, text);
  }
  assert.equal(context.previewCommandTextRef.current, "command dax are you free tonight");
  context.preview({ text: "command switch to codex" });
  assert.equal(stops.length, 1);
  assert.equal(context.pendingSpokenCommandRef.current.commandText, "switch to codex");
});

test("the real final handler discards incomplete controls and opens repeated contact selections without a body", async () => {
  const parser = await import("../../src/helpers/spokenCommands.js");
  const start = source.indexOf("const handleSpokenTranscriptCommand = useCallback(");
  const end = source.indexOf(
    "}, [setHandsFreePaused, setResponseReadbackActive, speakFeedback, syncDiscordContactReadback])",
    start
  );
  assert.ok(start >= 0 && end > start, "find the real spoken-command callback");
  const callback = source.slice(source.indexOf("async (text, settings)", start), end + 1);
  const pasted = [];
  const feedback = [];
  const context = {
    ...parser,
    pendingSpokenCommandRef: { current: null },
    handsFreePausedRef: { current: false },
    speakFeedback: async (text) => feedback.push(text),
    syncDiscordContactReadback: async () => {},
    logger: { info() {} },
    window: {
      electronAPI: {
        pasteText: async (text, options) => {
          pasted.push([text, options]);
          return { contactSelected: true };
        },
      },
    },
  };
  const handle = vm.runInNewContext(`(${callback})`, context);
  const settings = { handsFreeSpokenCommands: true, spokenCommandPrefixRequired: true };
  for (const text of [
    "command switch to",
    "command answer the",
    "command turn off",
    "command send to",
  ]) {
    assert.equal((await handle(text, settings)).discard, true);
  }
  assert.equal(pasted.length, 0);
  assert.equal(feedback.length, 4);
  assert.equal(
    (await handle("Preach Preacher Command Preacher Command Preacher", settings)).discard,
    true
  );
  assert.equal(pasted.length, 1);
  assert.equal(pasted[0][0], "command message preacher");
  assert.equal(pasted[0][1].spokenCommandOnly, true);
  assert.equal(
    (await handle("command dax are you free tonight", settings)).text,
    "are you free tonight"
  );
});
