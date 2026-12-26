const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/helpers/spokenCommands.js");

test("answer question requires a deliberate command prefix and stops preview", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const text of [
    "Clanker answer question",
    "Clanker: answer the question.",
    "Clanker answer question, thanks",
    "Clanker answered question",
    "Clanker question Clanker answered question",
  ]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: false });
    assert.equal(command.type, "answerQuestion");
    assert.equal(command.commandText, "answer question");
    assert.equal(command.body, text.startsWith("Clanker question ") ? "Clanker question" : "");
    assert.equal(shouldStopForSpokenPreviewCommand(command), true);
  }
  for (const text of [
    "answer question",
    "answer the question",
    "please answer the question",
    "answered question",
  ]) {
    assert.equal(
      resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: false }),
      null
    );
  }
});

test("answer question preserves preceding text as a body for the focus-only handler to discard", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const command = resolveSpokenTranscriptCommand("This is an answer Clanker answer question");
  assert.equal(command.type, "answerQuestion");
  assert.equal(command.body, "This is an answer");
});

test("recognizes Clanker switch to Discord", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker switch to Discord", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "switch to discord");
  assert.equal(result.body, "");
});

test("recognizes the explicit Orchestrator target", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker switch to orchestrator", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result?.commandText, "switch to orchestrator");
});

test("Cogo and legacy Relay commands select the dot and stop for the next utterance", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const settings of [
    { spokenCommandPrefixRequired: true },
    { spokenCommandPrefixRequired: false },
  ]) {
    for (const text of [
      "Clanker Relay",
      "Clanker relay.",
      "CLANKER: RELAY!",
      "Clanker switch to Relay",
      "Clanker switch to the relay",
      "Clanker send to relay",
      "Clanker relay, thanks",
      "Clanker Cogo",
      "CLANKER: COGO!",
      "Clanker switch to Cogo",
      "Clanker switch to the cogo",
      "Clanker send to cogo",
    ]) {
      const result = resolveSpokenTranscriptCommand(text, settings);
      assert.equal(result?.type, "autoSubmit", text);
      assert.equal(
        result?.commandText.replace(/^switch to the /, "switch to "),
        text.includes("send to") ? "send to relay" : "switch to relay",
        text
      );
      assert.equal(result?.body, "", text);
      assert.equal(result?.contactMessage, undefined, text);
      assert.equal(shouldStopForSpokenPreviewCommand(result), true, text);
    }
  }
});

test("an inline message for Cogo or Relay uses the ChatGPT route", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker Relay, what's on my calendar today?", {});
  assert.deepEqual(result, {
    type: "autoSubmit",
    commandText: "switch to relay",
    body: "what's on my calendar today",
    prefixed: true,
  });
  const trailing = resolveSpokenTranscriptCommand("Book the table Clanker relay", {});
  assert.equal(trailing.commandText, "switch to relay");
  assert.equal(trailing.body, "Book the table");
  assert.deepEqual(
    resolveSpokenTranscriptCommand("Clanker Cogo, what's on my calendar today?", {}),
    result
  );
});

test("ordinary dictated mentions of Cogo and Relay stay dictation", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  for (const text of [
    "I'll relay the message to the team",
    "Relay",
    "relay",
    "please relay this",
    "we should switch to relay",
    "send relay",
    "the relay race starts at noon",
    "commander relay",
    "Cogo",
    "send cogo",
    "switch to cogo",
    "send to the cogo",
    "we should switch to cogo",
  ]) {
    assert.equal(
      resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: false }),
      null,
      text
    );
  }
  // Other bare targets keep their existing prefix-free behavior.
  for (const alias of ["team-cogo", "cogo-team"]) {
    for (const prefix of ["Clanker ", ""]) {
      const text = prefix + "switch to " + alias;
      assert.equal(
        resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: false })?.commandText,
        "switch to " + alias
      );
    }
  }
  assert.equal(
    resolveSpokenTranscriptCommand("switch to codex", { spokenCommandPrefixRequired: false })
      ?.commandText,
    "switch to codex"
  );
});

test("recognizes Clanker switch to an approved-contact alias", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker switch to Manny", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "switch to manny");
});

test("keeps multi-word VS Code targets instead of eating the first word as an alias", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("check this Clanker send to visual studio code", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "send to visual studio code");
  assert.equal(result.body, "check this");
});

test("splits Clanker message alias and body", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker message manny hey are you free tonight", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "message manny");
  assert.equal(result.body, "hey are you free tonight");
});

test("allows Clanker message alias with no body", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker message manny", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "message manny");
  assert.equal(result.body, "");
  assert.equal(result.contactMessage, true);
});

test("recognizes a short approved-contact message without truncating its streaming body", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker dax are you free tonight", {
    spokenCommandPrefixRequired: true,
  });

  assert.equal(result?.type, "autoSubmit");
  assert.equal(result?.commandText, "message dax");
  assert.equal(result?.body, "are you free tonight");
  assert.equal(result?.contactMessage, true);
  assert.equal(shouldStopForSpokenPreviewCommand(result), false);
});

test("keeps the short approved-contact selection Clanker open for a possible message", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker dax", {
    spokenCommandPrefixRequired: true,
  });

  assert.equal(result?.commandText, "message dax");
  assert.equal(result?.body, "");
  assert.equal(shouldStopForSpokenPreviewCommand(result), false);
});

test("unfinished control phrases neither become contact messages nor stop preview", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const fragment of [
    "switch",
    "switch to",
    "switch to the",
    "switch target to",
    "set to",
    "set target to",
    "set auto send to",
    "set autosend target to",
    "send",
    "send to",
    "send to the",
    "sent to",
    "auto send to",
    "autosend to",
    "answer",
    "answer the",
    "stop",
    "stop taking",
    "mute",
    "continue",
    "start",
    "start taking",
    "turn",
    "turn off",
    "turn off response",
    "turn off read",
    "turn on reading",
    "resume response",
    "stop auto",
    "message",
    "where am",
    "what channel am",
    "who am i talking",
    "current",
    "channel",
    "send and",
    "I'm",
  ]) {
    const command = resolveSpokenTranscriptCommand(`Clanker ${fragment}`, {
      spokenCommandPrefixRequired: true,
    });
    assert.equal(command?.type, "incompleteCommand", fragment);
    assert.equal(shouldStopForSpokenPreviewCommand(command), false, fragment);
  }
});

test("complete controls still resolve after their incomplete streaming fragments", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const [text, type] of [
    ["Clanker switch to codex", "autoSubmit"],
    ["Clanker send to dax", "autoSubmit"],
    ["Clanker answer the question", "answerQuestion"],
    ["Clanker turn off readback", "stopReadback"],
    ["Clanker turn on response read back", "startReadback"],
    ["Clanker stop taking dictation", "pause"],
    ["Clanker continue dictation", "unpause"],
    ["Clanker resume dictation", "unpause"],
    ["Clanker who am i talking to", "channelStatus"],
    ["Clanker auto send", "autoSubmit"],
    ["Clanker send now", "finish"],
    ["Clanker switch home", "audioProfile"],
  ]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true });
    assert.equal(command?.type, type, text);
    assert.equal(shouldStopForSpokenPreviewCommand(command), true, text);
  }
});

test("trailing and repeated contact selections never turn preceding fragments into a message", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const text of [
    "Preach Preacher Clanker Preacher Clanker Preacher",
    "Clanker preacher Clanker preacher",
    "a misheard fragment, Clanker: manny.",
    "Clanker dax Clanker manny",
  ]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true });
    assert.equal(command?.type, "autoSubmit", text);
    assert.match(command.commandText, /^message (?:preacher|manny)$/);
    assert.equal(command.body, "", text);
    assert.equal(command.contactMessage, true, text);
    assert.equal(shouldStopForSpokenPreviewCommand(command), false, text);
  }
  assert.equal(
    resolveSpokenTranscriptCommand("Preach Preacher", { spokenCommandPrefixRequired: true }),
    null
  );
});

test("contact message previews keep accumulating a real multiword message", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const prefix of ["Clanker dax", "Clanker message dax"]) {
    for (const body of ["", "are", "are you", "are you free", "are you free tonight"]) {
      const command = resolveSpokenTranscriptCommand(`${prefix} ${body}`, {
        spokenCommandPrefixRequired: true,
      });
      assert.equal(command?.commandText, "message dax");
      assert.equal(command.body, body);
      assert.equal(shouldStopForSpokenPreviewCommand(command), false);
    }
  }
});

test("explicit contact messages can use a reserved control word as a contact alias", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const command = resolveSpokenTranscriptCommand("Clanker message switch please check this", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(command?.commandText, "message switch");
  assert.equal(command.body, "please check this");
});

test("does not treat unprefixed contact switches as commands when a prefix is required", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("switch to manny", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result, null);
});

test("recognizes Clanker where am I as a channel-status query", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker where am I", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "channelStatus");
  assert.equal(result.body, "");
});

test("stops immediately when a complete channel-status command is previewed", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  const command = resolveSpokenTranscriptCommand("Clanker where am I", {
    spokenCommandPrefixRequired: true,
  });

  assert.equal(shouldStopForSpokenPreviewCommand(command), true);
});

test("does not stop for an incomplete command prefix", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  const command = resolveSpokenTranscriptCommand("command", {
    spokenCommandPrefixRequired: true,
  });

  assert.equal(shouldStopForSpokenPreviewCommand(command), false);
});

test("ignores a trailing thank-you fragment after a command", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker where am I, thank you", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "channelStatus");
  assert.equal(result.body, "");
});

test("ignores a trailing courtesy fragment after an explicit send", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand(
    "Please use the latest design. Clanker send now, thanks.",
    { spokenCommandPrefixRequired: true }
  );
  assert.equal(result?.type, "finish");
  assert.equal(result?.body, "Please use the latest design");
});

test("does not treat ordinary thanks as a command", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Thanks for confirming, please.", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result, null);
});

test("preserves thank-you as a message-command body", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker message manny thank you", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result?.body, "thank you");
});

test("recognizes Clanker what channel am I in", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker what channel am I in", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "channelStatus");
});

test("recognizes Clanker who am I talking to", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker who am I talking to", {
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

test("recognizes Clanker stop readback", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker stop readback", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "stopReadback");
  assert.equal(result.body, "");
});

test("recognizes explicit send even when send now is mistranscribed", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand(
    "This is an explicit send test. Clanker commands and now.",
    { spokenCommandPrefixRequired: true }
  );
  assert.equal(result?.type, "finish");
  assert.equal(result?.body, "This is an explicit send test");
});

test("recognizes deliberate home and away audio profile commands", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  assert.equal(
    resolveSpokenTranscriptCommand("Clanker switch to away audio", {
      spokenCommandPrefixRequired: true,
    })?.profile,
    "away"
  );
  assert.equal(
    resolveSpokenTranscriptCommand("Clanker switch to home audio", {
      spokenCommandPrefixRequired: true,
    })?.profile,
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

test("recognizes Clanker start readback", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("Clanker start readback", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "startReadback");
});
test("recognizes Hermes as a direct spoken target", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("write a quick summary Clanker send to Hermes", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result?.commandText, "send to hermes");
  assert.equal(result?.body, "write a quick summary");
});

// Misheard commands, from real debug-log transcripts (October 11, 2026). The
// recognizer renders "Notepad" as "totepad"/"Nopad", "Claude Code" as "Clot Code"
// or "CL code" and "Codex" as "dex". These used to fall through to the Discord
// contact path ("switch", "open" are not people).
test("a reserved control word is never a Discord contact name", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const text of [
    "Clanker Switch tod cod",
    "Clanker open claw code",
    "Clanker open the file",
    "Clanker send them the file tonight",
    "Clanker set up the meeting",
    "Clanker stop that please now",
  ]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true });
    assert.equal(command?.type, "unrecognizedCommand", text);
    assert.equal(command.contactMessage, undefined, text);
    assert.equal(command.body, "", text);
    assert.equal(command.prefixed, true, text);
    assert.equal(shouldStopForSpokenPreviewCommand(command), false, text);
  }
});

test("a reserved control word as a trailing selection is not a contact either", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const command = resolveSpokenTranscriptCommand("a misheard fragment, Clanker: switch.", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(command?.type, "incompleteCommand");
});

test("real contact names still select and message normally", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const message = resolveSpokenTranscriptCommand("Clanker dax are you free tonight", {});
  assert.equal(message?.commandText, "message dax");
  assert.equal(message.contactMessage, true);
  const selection = resolveSpokenTranscriptCommand("Okay. Clanker Manny", {});
  assert.equal(selection?.commandText, "message manny");
  assert.equal(selection.contactMessage, true);
  const explicit = resolveSpokenTranscriptCommand("Clanker message switch please check this", {});
  assert.equal(explicit?.commandText, "message switch");
});

test("the word command inside an ordinary sentence does not select a contact", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  for (const text of [
    "Did you capture that last command, Claude?",
    "Uh, did you capture that last command Claude",
    "What was the command, Dax?",
    "I don't think that command Manny",
    "Run this command, Claude",
    "Did it hear my command Claude",
  ]) {
    assert.equal(resolveSpokenTranscriptCommand(text, {}), null, text);
  }
  // A new sentence that starts with the word is still a deliberate command.
  for (const text of ["Did you hear that. Clanker Manny", "Got the last one! Clanker: Manny"]) {
    const command = resolveSpokenTranscriptCommand(text, {});
    assert.equal(command?.commandText, "message manny", text);
  }
});

test("misheard Notepad, Codex and Claude Code names reach their targets", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  const cases = [
    ["Clanker switch to dex", "switch to dex"],
    ["Clanker switch to Nopad", "switch to nopad"],
    ["Clanker switch to note pad", "switch to note pad"],
    ["Clanker switch totepad", "switch to totepad"],
    ["Clanker switch totepad.", "switch to totepad"],
    ["Clanker Switch Totepad Note", null],
    ["Clanker: Switch to Clot Code", "switch to clot code"],
    ["Clanker switch to clot", "switch to clot"],
    ["Clanker switch to claw code", "switch to claw code"],
    ["Switch to CL code", "switch to cl code"],
    ["Clanker switch to cl code", "switch to cl code"],
  ];
  for (const [text, commandText] of cases) {
    const command = resolveSpokenTranscriptCommand(text, {});
    if (commandText === null) {
      assert.notEqual(command?.contactMessage, true, text);
      continue;
    }
    assert.equal(command?.type, "autoSubmit", text);
    assert.equal(command.commandText, commandText, text);
    assert.equal(command.contactMessage, undefined, text);
    assert.equal(shouldStopForSpokenPreviewCommand(command), true, text);
  }
});

test("the confirmed todex mishearing selects Codex only with a command prefix", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const spokenCommandPrefixRequired of [false, true]) {
    for (const text of [
      "Clanker switch todex",
      "Clanker: switch  todex.",
      "Clanker switch todex, thank you",
    ]) {
      const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired });
      assert.equal(command?.type, "autoSubmit", text);
      assert.equal(command.commandText, "switch to codex", text);
      assert.equal(command.contactMessage, undefined, text);
      assert.equal(shouldStopForSpokenPreviewCommand(command), true, text);
    }
    for (const text of [
      "switch todex",
      "We should switch todex",
      "Explain the command switch todex",
    ]) {
      assert.equal(
        resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired }),
        null,
        text
      );
    }
    const message = resolveSpokenTranscriptCommand("Clanker message dax Clanker switch todex", {
      spokenCommandPrefixRequired,
    });
    assert.equal(message.commandText, "message dax");
    assert.equal(message.body, "Clanker switch todex");
  }
});

test("the confirmed tod code mishearing selects Claude Code only with a command prefix", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const spokenCommandPrefixRequired of [false, true]) {
    for (const [text, body] of [
      ["Clanker switch tod code", ""],
      ["Clanker: switch tod code.", ""],
      ["Clanker switch  tod   code", ""],
      ["Clanker switch tod code, thank you", ""],
      ["Review the diff. Clanker switch tod code.", "Review the diff"],
    ]) {
      const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired });
      assert.equal(command?.type, "autoSubmit", text);
      assert.equal(command.commandText, "switch to claude code", text);
      assert.equal(command.body, body, text);
      assert.equal(command.prefixed, true, text);
      assert.equal(command.contactMessage, undefined, text);
      assert.equal(shouldStopForSpokenPreviewCommand(command), true, text);
    }
  }
});

test("the tod code correction preserves dictation, contacts and the plain Code target", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const spokenCommandPrefixRequired of [false, true]) {
    for (const text of [
      "switch tod code",
      "We should switch tod code",
      "Explain the command switch tod code",
      "I said that command switch tod code",
    ]) {
      const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired });
      assert.equal(command, null, text);
      assert.equal(shouldStopForSpokenPreviewCommand(command), false, text);
    }
    for (const text of ["Clanker switch tod cod", "Clanker switch to tod code"]) {
      const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired });
      assert.equal(command?.type, "unrecognizedCommand", text);
      assert.equal(command.contactMessage, undefined, text);
      assert.equal(shouldStopForSpokenPreviewCommand(command), false, text);
    }
    const message = resolveSpokenTranscriptCommand("Clanker message dax Clanker switch tod code", {
      spokenCommandPrefixRequired,
    });
    assert.equal(message.commandText, "message dax");
    assert.equal(message.body, "Clanker switch tod code");
    assert.equal(message.contactMessage, true);
    assert.equal(
      resolveSpokenTranscriptCommand("Clanker switch to code", { spokenCommandPrefixRequired })
        .commandText,
      "switch to code"
    );
  }
});

test("the new misheard names are targets only after a deliberate verb", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  for (const text of ["I went to the claw machine", "we need a clot of cheese", "totepad", "dex"]) {
    assert.equal(resolveSpokenTranscriptCommand(text, {}), null, text);
  }
});

test("the main process knows every misheard alias the parser accepts", () => {
  const source = require("node:fs").readFileSync(
    require.resolve("../../src/helpers/ipcHandlers.js"),
    "utf8"
  );
  const table = source.slice(source.indexOf("const AUTO_SUBMIT_TARGETS = {"));
  const entries = table.slice(0, table.indexOf("\n};"));
  const targetOf = (alias) =>
    entries.match(new RegExp(`^\\s+"?${alias}"?:\\s*([A-Z_]+),?\\s*$`, "m"))?.[1];
  for (const alias of ["dex"])
    assert.equal(targetOf(alias), "VSCODE_CODEX_AUTO_SUBMIT_TARGET", alias);
  for (const alias of ["claude code", "clot", "clot code", "claw", "claw code", "cl code"]) {
    assert.equal(targetOf(alias), "VSCODE_CLAUDE_CODE_AUTO_SUBMIT_TARGET", alias);
  }
  for (const alias of ["nopad", "totepad", "note pad"]) {
    assert.match(entries, new RegExp(`^\\s+"?${alias}"?:\\s*\\{ label: "Notepad"`, "m"), alias);
  }
  assert.equal(targetOf("antigravity"), "ANTIGRAVITY_AUTO_SUBMIT_TARGET");
});

test("recognizes Clanker open, focus and switch forms for Antigravity without hijacking dictation", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const text of [
    "Clanker open antigravity",
    "Clanker: open anti gravity.",
    "Clanker focus antigravity",
    "Clanker focus on anti-gravity",
    "Clanker open and focus antigravity",
    "Clanker launch antigravity",
    "Clanker switch to antigravity",
    "Clanker switch to anti gravity",
    "Clanker switch to anti-gravity",
    "Clanker switch to VS Code Antigravity",
    "Clanker focus visual studio code anti gravity",
  ]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true });
    assert.equal(command?.type, "autoSubmit", text);
    assert.equal(command?.commandText, "switch to antigravity", text);
    assert.equal(command?.body, "", text);
    assert.equal(command?.contactMessage, undefined, text);
    assert.equal(shouldStopForSpokenPreviewCommand(command), false, text);
  }
  for (const text of ["Clanker switch to antigravity desktop", "Clanker open anti-gravity desktop"]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true });
    assert.equal(command?.commandText, "switch to antigravity desktop", text);
    assert.equal(shouldStopForSpokenPreviewCommand(command), true, text);
  }
  for (const preview of ["Clanker switch to VS", "Clanker switch to VS Code"]) {
    const command = resolveSpokenTranscriptCommand(preview, { spokenCommandPrefixRequired: true });
    assert.equal(shouldStopForSpokenPreviewCommand(command), false, preview);
  }
  for (const text of [
    "open antigravity",
    "let's open antigravity",
    "focus on antigravity",
    "launch antigravity now",
  ]) {
    assert.equal(
      resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: false }),
      null,
      text
    );
  }
  for (const partial of ["Clanker open", "Clanker open anti", "Clanker switch to anti"]) {
    const command = resolveSpokenTranscriptCommand(partial, { spokenCommandPrefixRequired: true });
    assert.equal(command?.type, "incompleteCommand", partial);
    assert.equal(shouldStopForSpokenPreviewCommand(command), false, partial);
  }
});
