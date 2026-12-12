const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/helpers/spokenCommands.js");

test("bare routing keeps ordinary send endings and their previews as dictation", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const text of [
    "I've already sent it.",
    "Did you send the email?",
    "I need to send an",
    "Please send now",
  ]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: false });
    assert.equal(command, null, text);
    assert.equal(shouldStopForSpokenPreviewCommand(command), false, text);
  }
});

test("optional bare routing still accepts app targets and explicit contact routing verbs", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  for (const text of [
    "send notepad",
    "sent to code",
    "send to dax",
    "switch to manny",
    "set target to manny",
    "switch totepad",
    "save this send to visual studio code",
  ]) {
    assert.equal(
      resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: false })?.type,
      "autoSubmit",
      text
    );
    assert.equal(
      resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true }),
      null,
      text
    );
  }
});

test("an explicit initial recipient keeps a body that ends in a bare routing phrase", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const spokenCommandPrefixRequired of [false, true]) {
    for (const body of ["did you send it", "please send codex", "switch to manny"]) {
      for (const recipient of ["dax", "relay"]) {
        const command = resolveSpokenTranscriptCommand(`Clanker ${recipient}, ${body}`, {
          spokenCommandPrefixRequired,
        });
        assert.equal(command?.type, "autoSubmit");
        assert.equal(
          command.commandText,
          recipient === "relay" ? "switch to relay" : "message dax"
        );
        assert.equal(command.body, body);
        if (recipient === "dax") assert.equal(shouldStopForSpokenPreviewCommand(command), false);
      }
    }
  }
});

test("noun uses of command stay dictation across contacts, controls and fragments", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const spokenCommandPrefixRequired of [false, true]) {
    for (const text of [
      "Rerun the npm command again.",
      "Try the git command again.",
      "Rerun the build command again.",
      "Command palette shows nothing",
      "Command line needs a restart",
      "Command prompt is open",
      "Is that command done?",
      "What's the command status?",
      "What's the command switch to code?",
      "I ran the npm Clanker send to dax.",
      "I ran the command. Continue.",
      "What was the command, Dax?",
    ]) {
      const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired });
      assert.equal(command, null, text);
      assert.equal(shouldStopForSpokenPreviewCommand(command), false, text);
    }
  }
});

test("noun disambiguation preserves deliberate trailing, repeated and new-sentence commands", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  for (const [text, type, body] of [
    ["check this Clanker send to visual studio code", "autoSubmit", "check this"],
    ["Use the latest design. Clanker send now", "finish", "Use the latest design"],
    ["Did you hear that. Clanker Manny", "autoSubmit", ""],
    ["This is an answer Clanker answer question", "answerQuestion", "This is an answer"],
    ["Clanker dax Clanker manny", "autoSubmit", ""],
    ["Clanker clear target", "autoSubmit", ""],
    ["Clanker away audio", "audioProfile", ""],
    ["Clanker status", "channelStatus", ""],
    [
      "Command palette shows nothing. Clanker clear target",
      "autoSubmit",
      "Command palette shows nothing",
    ],
  ]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true });
    assert.equal(command?.type, type, text);
    assert.equal(command.body, body, text);
  }
});

test("malformed built-in controls do not become short contact messages", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  for (const text of [
    "Clanker notification off",
    "Clanker notifications of",
    "Clanker clear targets",
    "Clanker away mod",
    "Clanker home mod",
    "Clanker busy now",
    "Clanker call when dun",
    "Clanker commands later",
    "Clanker im dun",
    "Clanker i'm dun",
    "Clanker autosubmit later",
  ]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true });
    assert.equal(command?.type, "unrecognizedCommand", text);
    assert.equal(command.contactMessage, undefined, text);
  }
  for (const alias of ["notification", "clear", "away", "palette", "line"]) {
    const command = resolveSpokenTranscriptCommand(`Clanker message ${alias} are you free`);
    assert.equal(command?.commandText, `message ${alias}`);
    assert.equal(command.body, "are you free");
    assert.equal(command.contactMessage, true);
  }
});
