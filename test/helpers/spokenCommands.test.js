const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/helpers/spokenCommands.js");

test("recognizes command switch to Discord", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command switch to Discord", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "switch to discord");
  assert.equal(result.body, "");
});

test("recognizes command switch to an approved-contact alias", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command switch to Manny", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "switch to manny");
});

test("keeps multi-word VS Code targets instead of eating the first word as an alias", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand(
    "check this command send to visual studio code",
    { spokenCommandPrefixRequired: true }
  );
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "send to visual studio code");
  assert.equal(result.body, "check this");
});

test("splits command message alias and body", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand(
    "command message manny hey are you free tonight",
    { spokenCommandPrefixRequired: true }
  );
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "message manny");
  assert.equal(result.body, "hey are you free tonight");
});

test("allows command message alias with no body", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command message manny", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "message manny");
  assert.equal(result.body, "");
});

test("does not treat unprefixed contact switches as commands when a prefix is required", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("switch to manny", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result, null);
});

test("recognizes command where am I as a channel-status query", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command where am I", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "channelStatus");
  assert.equal(result.body, "");
});

test("recognizes command what channel am I in", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command what channel am I in", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "channelStatus");
});

test("recognizes command who am I talking to", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command who am I talking to", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "channelStatus");
});

test("does not treat unprefixed where am I as a command when a prefix is required", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("where am I", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result, null);
});


test("recognizes command stop readback", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command stop readback", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "stopReadback");
  assert.equal(result.body, "");
});

test("recognizes explicit send even when send now is mistranscribed", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand(
    "This is an explicit send test. Command commands and now.",
    { spokenCommandPrefixRequired: true }
  );
  assert.equal(result?.type, "finish");
  assert.equal(result?.body, "This is an explicit send test");
});

test("recognizes deliberate home and away audio profile commands", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  assert.equal(
    resolveSpokenTranscriptCommand("command switch to away audio", { spokenCommandPrefixRequired: true })?.profile,
    "away"
  );
  assert.equal(
    resolveSpokenTranscriptCommand("command switch to home audio", { spokenCommandPrefixRequired: true })?.profile,
    "home"
  );
});

test("recognizes Q stop readback as a cue-word command", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Q stop readback", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "stopReadback");
  assert.equal(result.prefixed, "cue");
});

test("recognizes cue start readback as a cue-word command", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("cue start readback", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "startReadback");
  assert.equal(result.prefixed, "cue");
});

test("recognizes command start readback", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command start readback", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "startReadback");
});
test("recognizes Hermes as a direct spoken target", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("write a quick summary command send to Hermes", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result?.commandText, "send to hermes");
  assert.equal(result?.body, "write a quick summary");
});
