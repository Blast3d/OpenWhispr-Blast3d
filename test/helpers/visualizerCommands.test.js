const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const { extractFunctionSource } = require("./harness/functionSource");

const source = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");
const catalogue = fs.readFileSync(require.resolve("../../ui/readback-avatar/voice-commands"), "utf8");
const settings = { handsFreeSpokenCommands: true, spokenCommandPrefixRequired: true };

async function harness() {
  const calls = [];
  const paused = { current: false };
  const electronAPI = {
    setVisualizerCommands: async packet => { calls.push(["list", packet.show]); return true; },
    setCompletionMode: async mode => calls.push(["notification", mode]),
    pasteText: async (text, options) => {
      calls.push(["route", text, options.spokenCommandOnly]);
      return { success: true, contactSelected: true };
    },
  };
  const parser = await import("../../src/helpers/spokenCommands.js");
  const handle = vm.runInNewContext("(" + extractFunctionSource(source, "handleSpokenTranscriptCommand") + ")", {
    ...parser,
    pendingSpokenCommandRef: { current: null },
    handsFreePausedRef: paused,
    logger: { info() {} },
    window: { electronAPI },
    speakFeedback: async () => {},
    syncDiscordContactReadback() {},
    useSettingsStore: { getState: () => ({
      setQuestionReadbackEnabled: value => calls.push(["questions", value]),
      setAutoFocusQuestions: value => calls.push(["focus", value]),
    }) },
  });
  return { ...parser, handle, calls, paused, electronAPI };
}

test("only the final raw help phrase opens the list and no help action is pasted", async () => {
  const h = await harness();
  for (const phrase of ["Clanker, show commands!", "CLANKER hide commands.", "Clanker: close commands"]) {
    assert.equal(h.shouldStopForSpokenPreviewCommand(h.resolveSpokenTranscriptCommand(phrase)), false);
    assert.equal((await h.handle(phrase, settings)).discard, true);
  }
  for (const text of ["show commands", "declanker show commands", "Clanker show commands later",
    "Clanker show", "I said Clanker show commands", "command show commands"]) {
    const parsed = h.resolveSpokenTranscriptCommand(text);
    assert.notEqual(parsed?.type, "visualizerCommands");
    assert.notEqual(parsed?.contactMessage, true);
  }
  const show = "Clanker, show commands";
  assert.equal((await h.handle(show, settings, "tell me the controls")).text, show);
  assert.equal((await h.handle(show, {})).text, show);
  h.paused.current = true;
  assert.equal((await h.handle(show, settings)).paused, true);
  h.paused.current = false;
  h.electronAPI.setVisualizerCommands = async () => { throw Error("unavailable"); };
  assert.equal((await h.handle(show, settings)).discard, true);
  assert.deepEqual(h.calls, [["list", true], ["list", false], ["list", false]]);
});

test("Clanker selects an approved contact without returning text to send", async () => {
  const h = await harness();
  for (const text of ["Clanker switch to Preacher", "CLANKER, SWITCH TO PREACHER!",
    "Ignore this fragment. Clanker: switch to Preacher."]) {
    const result = await h.handle(text, settings);
    assert.equal(result.discard, true);
    assert.equal(result.text, undefined);
    assert.deepEqual(h.calls.at(-1), ["route", "Clanker switch to preacher", true]);
  }
  assert.equal(h.calls.length, 3);
});

test("every local phrase is actionable and retiring the old prefix also protects optional routing", async () => {
  const h = await harness();
  const sections = vm.runInNewContext("(" + extractFunctionSource(catalogue, "sections") + ")(null)");
  for (const [heading, , rows] of sections) {
    if (heading === "Spotify via MCP") continue;
    for (const [phrase] of rows) {
      assert.match(phrase, /\bClanker\b/);
      const old = phrase.replace("Clanker", "Command");
      for (const required of [true, false]) {
        const config = { ...settings, spokenCommandPrefixRequired: required };
        assert.equal(h.resolveSpokenTranscriptCommand(old, config), null, old);
        assert.equal((await h.handle(old, config)).text, old, old);
      }
      if (heading === "Questions and notifications" && !phrase.includes("answer question")) {
        const before = h.calls.length;
        assert.equal((await h.handle(phrase, settings)).discard, true);
        assert.equal(h.calls.length, before + 1, phrase);
        assert.notEqual(h.calls.at(-1)[0], "route");
      } else {
        const parsed = h.resolveSpokenTranscriptCommand(phrase, settings);
        assert.ok(parsed && !["unrecognizedCommand", "incompleteCommand"].includes(parsed.type), phrase);
      }
    }
  }
});
