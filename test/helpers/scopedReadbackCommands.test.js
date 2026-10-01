const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const load = () => import("../../src/helpers/spokenCommands.js");
const hookSource = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");

function extractSetResponseReadbackActive() {
  const start = hookSource.indexOf("const setResponseReadbackActive = useCallback(");
  const end = hookSource.indexOf("const handleSpokenTranscriptCommand = useCallback(", start);
  const body = hookSource.slice(start, end);
  return `(() => { const useCallback = (fn) => fn; ${body} return setResponseReadbackActive; })()`;
}

function extractHandleSpokenTranscriptCommand() {
  const start = hookSource.indexOf("const handleSpokenTranscriptCommand = useCallback(");
  const end = hookSource.indexOf("}, [setHandsFreePaused", start);
  assert.ok(start >= 0 && end > start, "spoken command callback seam exists");
  const body = hookSource.slice(start, end + 1);
  return body.slice(body.indexOf("async (text, settings)"));
}

test("generic start/stop readback stay agent-only and keep the legacy parse shape", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  const stop = resolveSpokenTranscriptCommand("command stop readback", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(stop.type, "stopReadback");
  assert.equal("channel" in stop, false);
  assert.equal(stop.body, "");
  assert.equal(shouldStopForSpokenPreviewCommand(stop), true);

  const start = resolveSpokenTranscriptCommand("command start readback", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(start.type, "startReadback");
  assert.equal("channel" in start, false);
  assert.equal(shouldStopForSpokenPreviewCommand(start), true);
});

test("scoped agent, discord, and all readback commands parse a channel", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  const cases = [
    ["command start agent readback", "startReadback", "agent"],
    ["command stop agent readback", "stopReadback", "agent"],
    ["command enable discord readback", "startReadback", "discord"],
    ["command disable discord read back", "stopReadback", "discord"],
    ["command turn on all readback", "startReadback", "all"],
    ["command turn off all reading back", "stopReadback", "all"],
    ["command resume agent talking", "startReadback", "agent"],
    ["cue start discord readback", "startReadback", "discord"],
    ["queue stop all readback", "stopReadback", "all"],
  ];
  for (const [text, type, channel] of cases) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true });
    assert.equal(command?.type, type, text);
    assert.equal(command?.channel, channel, text);
    assert.equal(shouldStopForSpokenPreviewCommand(command), true, text);
  }
});

test("unprefixed ordinary phrases stay dictation when a prefix is required", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  for (const text of [
    "start discord readback",
    "stop agent readback",
    "turn off all readback",
    "enable discord readback",
  ]) {
    assert.equal(
      resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true }),
      null,
      text
    );
  }
});

test("incomplete scoped phrases never become contact aliases or stop preview", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const fragment of [
    "stop discord",
    "start agent",
    "turn off all",
    "enable discord",
    "disable agent",
    "resume all",
    "start discord read",
    "stop agent reading",
    "turn on all response",
  ]) {
    const command = resolveSpokenTranscriptCommand(`command ${fragment}`, {
      spokenCommandPrefixRequired: true,
    });
    assert.equal(command?.type, "incompleteCommand", fragment);
    assert.equal(shouldStopForSpokenPreviewCommand(command), false, fragment);
  }
});

test("existing target, finish, home/away, question, and contact parsing still resolve", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  assert.equal(
    resolveSpokenTranscriptCommand("command switch to Discord", {
      spokenCommandPrefixRequired: true,
    })?.type,
    "autoSubmit"
  );
  assert.equal(
    resolveSpokenTranscriptCommand("Please use this. Command send now.", {
      spokenCommandPrefixRequired: true,
    })?.type,
    "finish"
  );
  assert.equal(
    resolveSpokenTranscriptCommand("command switch to away audio", {
      spokenCommandPrefixRequired: true,
    })?.profile,
    "away"
  );
  assert.equal(
    resolveSpokenTranscriptCommand("command answer question", {
      spokenCommandPrefixRequired: true,
    })?.type,
    "answerQuestion"
  );
  const contact = resolveSpokenTranscriptCommand("command dax are you free tonight", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(contact.commandText, "message dax");
  assert.equal(contact.body, "are you free tonight");
});

test("the real helper updates only the requested flags and never stops speech or starts the watcher", async () => {
  const flags = { response: false, discord: false };
  const feedback = [];
  const electronCalls = [];
  const context = {
    useSettingsStore: {
      getState: () => ({
        setResponseReadbackEnabled: (enabled) => {
          flags.response = enabled;
        },
        setDiscordReadbackEnabled: (enabled) => {
          flags.discord = enabled;
        },
      }),
    },
    logger: { info() {} },
    speakFeedback: async (message) => {
      feedback.push(message);
    },
    window: {
      electronAPI: {
        stopSpeech: async () => electronCalls.push("stopSpeech"),
        startDiscordContactReadback: async () => electronCalls.push("startDiscord"),
        stopDiscordContactReadback: async () => electronCalls.push("stopDiscord"),
        pasteText: async () => {
          electronCalls.push("pasteText");
          return {};
        },
      },
    },
  };
  const setActive = vm.runInNewContext(`(${extractSetResponseReadbackActive()})`, context);
  const settings = {
    handsFreeSpokenCommands: true,
    spokenFeedbackEnabled: true,
    responseReadbackEnabled: false,
    discordReadbackEnabled: false,
  };

  await setActive(true, settings);
  assert.equal(flags.response, true);
  assert.equal(flags.discord, false);
  assert.deepEqual(feedback, ["Readback on."]);

  flags.response = false;
  feedback.length = 0;
  await setActive(true, settings, "agent");
  assert.equal(flags.response, true);
  assert.equal(flags.discord, false);
  assert.deepEqual(feedback, ["Agent readback on."]);

  flags.response = true;
  feedback.length = 0;
  await setActive(true, settings, "discord");
  assert.equal(flags.response, true);
  assert.equal(flags.discord, true);
  assert.deepEqual(feedback, ["Discord readback on."]);

  flags.response = false;
  flags.discord = false;
  feedback.length = 0;
  await setActive(true, settings, "all");
  assert.equal(flags.response, true);
  assert.equal(flags.discord, true);
  assert.deepEqual(feedback, ["All readback on."]);

  feedback.length = 0;
  await setActive(false, settings, "discord");
  assert.equal(flags.response, true);
  assert.equal(flags.discord, false);
  assert.deepEqual(feedback, []);

  await setActive(false, settings, "agent");
  assert.equal(flags.response, false);
  assert.equal(flags.discord, false);
  assert.deepEqual(electronCalls, []);
});

test("the real transcript handler discards scoped readback bodies without paste or watcher calls", async () => {
  const parser = await load();
  const flags = { response: false, discord: false };
  const feedback = [];
  const electronCalls = [];
  const context = {
    ...parser,
    pendingSpokenCommandRef: { current: null },
    handsFreePausedRef: { current: false },
    speakFeedback: async (text) => feedback.push(text),
    syncDiscordContactReadback: async () => electronCalls.push("sync"),
    setResponseReadbackActive: async (enabled, _settings, channel) => {
      const scope = channel || "agent";
      if (scope === "all" || scope === "agent") flags.response = enabled;
      if (scope === "all" || scope === "discord") flags.discord = enabled;
      if (enabled) {
        feedback.push(
          !channel
            ? "Readback on."
            : channel === "discord"
              ? "Discord readback on."
              : channel === "all"
                ? "All readback on."
                : "Agent readback on."
        );
      }
    },
    logger: { info() {} },
    window: {
      electronAPI: {
        pasteText: async () => {
          electronCalls.push("pasteText");
          return {};
        },
        stopSpeech: async () => electronCalls.push("stopSpeech"),
        startDiscordContactReadback: async () => electronCalls.push("startDiscord"),
      },
    },
  };
  const handle = vm.runInNewContext(`(${extractHandleSpokenTranscriptCommand()})`, context);
  const settings = { handsFreeSpokenCommands: true, spokenCommandPrefixRequired: true };

  assert.equal((await handle("please note this command start discord readback", settings)).discard, true);
  assert.equal(flags.discord, true);
  assert.equal(flags.response, false);
  assert.deepEqual(feedback, ["Discord readback on."]);

  feedback.length = 0;
  assert.equal((await handle("command stop agent readback", settings)).discard, true);
  assert.equal(flags.response, false);
  assert.equal(flags.discord, true);
  assert.deepEqual(feedback, []);

  assert.equal((await handle("command start all readback", settings)).discard, true);
  assert.equal(flags.response, true);
  assert.equal(flags.discord, true);

  assert.equal((await handle("command stop discord", settings)).discard, true);
  assert.equal(electronCalls.length, 0);
  assert.match(feedback.at(-1), /part of that command/);
});
