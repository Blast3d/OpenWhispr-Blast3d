const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/helpers/spokenCommands.js");

test("answer question requires a deliberate command prefix and stops preview", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const text of [
    "command answer question",
    "Command: answer the question.",
    "command answer question, thanks",
    "command answered question",
    "Command question Command answered question",
  ]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: false });
    assert.equal(command.type, "answerQuestion");
    assert.equal(command.commandText, "answer question");
    assert.equal(command.body, text.startsWith("Command question ") ? "Command question" : "");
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
  const command = resolveSpokenTranscriptCommand("This is an answer command answer question");
  assert.equal(command.type, "answerQuestion");
  assert.equal(command.body, "This is an answer");
});

test("recognizes command switch to Discord", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command switch to Discord", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "switch to discord");
  assert.equal(result.body, "");
});

test("recognizes the explicit Orchestrator target", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command switch to orchestrator", {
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
      "command Relay",
      "Command relay.",
      "COMMAND: RELAY!",
      "command switch to Relay",
      "command switch to the relay",
      "command send to relay",
      "command relay, thanks",
      "command Cogo",
      "COMMAND: COGO!",
      "command switch to Cogo",
      "command switch to the cogo",
      "command send to cogo",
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
  const result = resolveSpokenTranscriptCommand("command Relay, what's on my calendar today?", {});
  assert.deepEqual(result, {
    type: "autoSubmit",
    commandText: "switch to relay",
    body: "what's on my calendar today",
    prefixed: true,
  });
  const trailing = resolveSpokenTranscriptCommand("Book the table command relay", {});
  assert.equal(trailing.commandText, "switch to relay");
  assert.equal(trailing.body, "Book the table");
  assert.deepEqual(
    resolveSpokenTranscriptCommand("command Cogo, what's on my calendar today?", {}),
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
    for (const prefix of ["command ", ""]) {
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
  const result = resolveSpokenTranscriptCommand("check this command send to visual studio code", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result.commandText, "send to visual studio code");
  assert.equal(result.body, "check this");
});

test("splits command message alias and body", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command message manny hey are you free tonight", {
    spokenCommandPrefixRequired: true,
  });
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
  assert.equal(result.contactMessage, true);
});

test("recognizes a short approved-contact message without truncating its streaming body", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command dax are you free tonight", {
    spokenCommandPrefixRequired: true,
  });

  assert.equal(result?.type, "autoSubmit");
  assert.equal(result?.commandText, "message dax");
  assert.equal(result?.body, "are you free tonight");
  assert.equal(result?.contactMessage, true);
  assert.equal(shouldStopForSpokenPreviewCommand(result), false);
});

test("keeps the short approved-contact selection command open for a possible message", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command dax", {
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
    const command = resolveSpokenTranscriptCommand(`command ${fragment}`, {
      spokenCommandPrefixRequired: true,
    });
    assert.equal(command?.type, "incompleteCommand", fragment);
    assert.equal(shouldStopForSpokenPreviewCommand(command), false, fragment);
  }
});

test("complete controls still resolve after their incomplete streaming fragments", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const [text, type] of [
    ["command switch to codex", "autoSubmit"],
    ["command send to dax", "autoSubmit"],
    ["command answer the question", "answerQuestion"],
    ["command turn off readback", "stopReadback"],
    ["command turn on response read back", "startReadback"],
    ["command stop taking dictation", "pause"],
    ["command continue dictation", "unpause"],
    ["command resume", "unpause"],
    ["command who am i talking to", "channelStatus"],
    ["command auto send", "autoSubmit"],
    ["command send now", "finish"],
    ["command switch home", "audioProfile"],
  ]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true });
    assert.equal(command?.type, type, text);
    assert.equal(shouldStopForSpokenPreviewCommand(command), true, text);
  }
});

test("trailing and repeated contact selections never turn preceding fragments into a message", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const text of [
    "Preach Preacher Command Preacher Command Preacher",
    "command preacher command preacher",
    "a misheard fragment, Command: manny.",
    "command dax command manny",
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
  for (const prefix of ["command dax", "command message dax"]) {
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
  const command = resolveSpokenTranscriptCommand("command message switch please check this", {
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

test("recognizes command where am I as a channel-status query", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand("command where am I", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "channelStatus");
  assert.equal(result.body, "");
});

test("stops immediately when a complete channel-status command is previewed", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  const command = resolveSpokenTranscriptCommand("command where am I", {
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
  const result = resolveSpokenTranscriptCommand("command where am I, thank you", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "channelStatus");
  assert.equal(result.body, "");
});

test("ignores a trailing courtesy fragment after an explicit send", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const result = resolveSpokenTranscriptCommand(
    "Please use the latest design. Command send now, thanks.",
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
  const result = resolveSpokenTranscriptCommand("command message manny thank you", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(result?.type, "autoSubmit");
  assert.equal(result?.body, "thank you");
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
    resolveSpokenTranscriptCommand("command switch to away audio", {
      spokenCommandPrefixRequired: true,
    })?.profile,
    "away"
  );
  assert.equal(
    resolveSpokenTranscriptCommand("command switch to home audio", {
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

// Misheard commands, from real debug-log transcripts (October 11, 2026). The
// recognizer renders "Notepad" as "totepad"/"Nopad", "Claude Code" as "Clot Code"
// or "CL code" and "Codex" as "dex". These used to fall through to the Discord
// contact path ("switch", "open" are not people).
test("a reserved control word is never a Discord contact name", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const text of [
    "Command Switch tod cod",
    "Command open claw code",
    "command open the file",
    "Command send them the file tonight",
    "command set up the meeting",
    "Command stop that please now",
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
  const command = resolveSpokenTranscriptCommand("a misheard fragment, Command: switch.", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(command?.type, "incompleteCommand");
});

test("real contact names still select and message normally", async () => {
  const { resolveSpokenTranscriptCommand } = await load();
  const message = resolveSpokenTranscriptCommand("command dax are you free tonight", {});
  assert.equal(message?.commandText, "message dax");
  assert.equal(message.contactMessage, true);
  const selection = resolveSpokenTranscriptCommand("Okay. Command Manny", {});
  assert.equal(selection?.commandText, "message manny");
  assert.equal(selection.contactMessage, true);
  const explicit = resolveSpokenTranscriptCommand("command message switch please check this", {});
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
  for (const text of ["Did you hear that. Command Manny", "Got the last one! Command: Manny"]) {
    const command = resolveSpokenTranscriptCommand(text, {});
    assert.equal(command?.commandText, "message manny", text);
  }
});

test("misheard Notepad, Codex and Claude Code names reach their targets", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  const cases = [
    ["Command switch to dex", "switch to dex"],
    ["Command switch to Nopad", "switch to nopad"],
    ["Command switch to note pad", "switch to note pad"],
    ["Command switch totepad", "switch to totepad"],
    ["Command switch totepad.", "switch to totepad"],
    ["Command Switch Totepad Note", null],
    ["Command: Switch to Clot Code", "switch to clot code"],
    ["Command switch to clot", "switch to clot"],
    ["Command switch to claw code", "switch to claw code"],
    ["Switch to CL code", "switch to cl code"],
    ["command switch to cl code", "switch to cl code"],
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
      "Command switch todex",
      "Command: switch  todex.",
      "command switch todex, thank you",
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
    const message = resolveSpokenTranscriptCommand("command message dax command switch todex", {
      spokenCommandPrefixRequired,
    });
    assert.equal(message.commandText, "message dax");
    assert.equal(message.body, "command switch todex");
  }
});

test("the confirmed tod code mishearing selects Claude Code only with a command prefix", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const spokenCommandPrefixRequired of [false, true]) {
    for (const [text, body] of [
      ["Command switch tod code", ""],
      ["Command: switch tod code.", ""],
      ["command switch  tod   code", ""],
      ["command switch tod code, thank you", ""],
      ["Review the diff. Command switch tod code.", "Review the diff"],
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
    for (const text of ["command switch tod cod", "command switch to tod code"]) {
      const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired });
      assert.equal(command?.type, "unrecognizedCommand", text);
      assert.equal(command.contactMessage, undefined, text);
      assert.equal(shouldStopForSpokenPreviewCommand(command), false, text);
    }
    const message = resolveSpokenTranscriptCommand("command message dax command switch tod code", {
      spokenCommandPrefixRequired,
    });
    assert.equal(message.commandText, "message dax");
    assert.equal(message.body, "command switch tod code");
    assert.equal(message.contactMessage, true);
    assert.equal(
      resolveSpokenTranscriptCommand("command switch to code", { spokenCommandPrefixRequired })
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

test("recognizes command open, focus and switch forms for Antigravity without hijacking dictation", async () => {
  const { resolveSpokenTranscriptCommand, shouldStopForSpokenPreviewCommand } = await load();
  for (const text of [
    "command open antigravity",
    "Command: open anti gravity.",
    "command focus antigravity",
    "command focus on anti-gravity",
    "command open and focus antigravity",
    "command launch antigravity",
    "command switch to antigravity",
    "command switch to anti gravity",
    "command switch to anti-gravity",
    "command switch to VS Code Antigravity",
    "command focus visual studio code anti gravity",
  ]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true });
    assert.equal(command?.type, "autoSubmit", text);
    assert.equal(command?.commandText, "switch to antigravity", text);
    assert.equal(command?.body, "", text);
    assert.equal(command?.contactMessage, undefined, text);
    assert.equal(shouldStopForSpokenPreviewCommand(command), false, text);
  }
  for (const text of ["command switch to antigravity desktop", "command open anti-gravity desktop"]) {
    const command = resolveSpokenTranscriptCommand(text, { spokenCommandPrefixRequired: true });
    assert.equal(command?.commandText, "switch to antigravity desktop", text);
    assert.equal(shouldStopForSpokenPreviewCommand(command), true, text);
  }
  for (const preview of ["command switch to VS", "command switch to VS Code"]) {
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
  for (const partial of ["command open", "command open anti", "command switch to anti"]) {
    const command = resolveSpokenTranscriptCommand(partial, { spokenCommandPrefixRequired: true });
    assert.equal(command?.type, "incompleteCommand", partial);
    assert.equal(shouldStopForSpokenPreviewCommand(command), false, partial);
  }
});
