const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const { extractFunctionSource } = require("./harness/functionSource");

const source = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");

test("the real preview handler waits through incomplete controls and contact message bodies", async () => {
  const parser = await import("../../src/helpers/spokenCommands.js");
  const callback = extractFunctionSource(source, "handleDictationCommandPreview");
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
  context.preview = vm.runInNewContext(`(${callback})`, context);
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
  const callback = extractFunctionSource(source, "handleSpokenTranscriptCommand");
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
          return { success: true, contactSelected: true };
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

test("the raw tod code preview and final handlers dispatch the canonical Claude Code switch", async () => {
  const parser = await import("../../src/helpers/spokenCommands.js");
  const settings = { handsFreeSpokenCommands: true, spokenCommandPrefixRequired: true };
  const stops = [];
  const commands = [];
  const feedback = [];
  const context = {
    ...parser,
    autoStopRequestedRef: { current: false },
    audioManagerRef: { current: { getState: () => ({ isRecording: true }) } },
    appServicesShuttingDownRef: { current: false },
    getSettings: () => settings,
    previewCommandTextRef: { current: "" },
    handsFreePausedRef: { current: false },
    pendingSpokenCommandRef: { current: null },
    logger: { info() {} },
    performStopRecording: () => stops.push("stop"),
    speakFeedback: async (text) => feedback.push(text),
    syncDiscordContactReadback: async () => assert.fail("Claude is not a contact"),
    window: {
      electronAPI: {
        pasteText: async (text, options) => {
          commands.push([text, options]);
          return { success: true, autoSubmitCommand: true, message: "Now sending to Claude Code." };
        },
      },
    },
  };
  const preview = vm.runInNewContext(
    `(${extractFunctionSource(source, "handleDictationCommandPreview")})`,
    context
  );
  const handle = vm.runInNewContext(
    `(${extractFunctionSource(source, "handleSpokenTranscriptCommand")})`,
    context
  );
  preview({ text: "Command switch" });
  preview({ text: "tod", append: true });
  assert.equal(stops.length, 0);
  preview({ text: "code", append: true });
  assert.equal(stops.length, 1);
  assert.equal(context.pendingSpokenCommandRef.current.commandText, "switch to claude code");
  assert.equal(
    (await handle("Command switch to code", settings, "Command switch tod code")).discard,
    true
  );
  assert.equal(commands.length, 1);
  assert.equal(commands[0][0], "command switch to claude code");
  assert.equal(commands[0][1].spokenCommandOnly, true);
  assert.equal(context.pendingSpokenCommandRef.current, null);
  assert.deepEqual(feedback, ["Now sending to Claude Code."]);
});

test("raw final commands keep their target without a preview and preserve matching cleaned bodies", async () => {
  const parser = await import("../../src/helpers/spokenCommands.js");
  const commands = [];
  const context = {
    ...parser,
    pendingSpokenCommandRef: { current: null },
    handsFreePausedRef: { current: false },
    speakFeedback: async () => {},
    logger: { info() {} },
    window: {
      electronAPI: {
        pasteText: async (text) => {
          commands.push(text);
          return { success: true, autoSubmitCommand: true };
        },
      },
    },
  };
  const handle = vm.runInNewContext(
    `(${extractFunctionSource(source, "handleSpokenTranscriptCommand")})`,
    context
  );
  const settings = { handsFreeSpokenCommands: true, spokenCommandPrefixRequired: true };
  assert.equal(
    (await handle("Command switch to code", settings, "Command switch tod code")).discard,
    true
  );
  assert.deepEqual(commands, ["command switch to claude code"]);
  const body = await handle(
    "Inspect the renderer. Command switch to claude code",
    settings,
    "inspect uh the renderer command switch to claude code"
  );
  assert.equal(body.text, "Inspect the renderer");
  const ordinary = await handle(
    "Command switch to code",
    settings,
    "We should discuss the command syntax"
  );
  assert.equal(ordinary.text, "Command switch to code");
  assert.equal(commands.length, 2, "cleanup cannot create a control command");
});

test("a failed target switch cannot release a message body", async () => {
  const parser = await import("../../src/helpers/spokenCommands.js");
  for (const response of [
    undefined,
    {},
    { success: false, targetSelected: true, autoSubmitCommand: true },
  ]) {
    const handle = vm.runInNewContext(
      `(${extractFunctionSource(source, "handleSpokenTranscriptCommand")})`,
      {
        ...parser,
        pendingSpokenCommandRef: { current: null },
        handsFreePausedRef: { current: false },
        speakFeedback: async () => {},
        syncDiscordContactReadback: async () => {},
        logger: { info() {} },
        window: { electronAPI: { pasteText: async () => response } },
      }
    );
    const result = await handle("command dax recover this message", {
      handsFreeSpokenCommands: true,
      spokenCommandPrefixRequired: true,
    });
    assert.equal(result.discard, true);
    assert.equal(result.text, undefined);
  }
});
