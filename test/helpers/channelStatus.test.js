const test = require("node:test");
const assert = require("node:assert/strict");

const { describeCurrentChannel, describeCurrentChannelFromEnv } = require("../../src/helpers/channelStatus");

test("reports no target when auto-send is off", () => {
  assert.deepEqual(describeCurrentChannel({ autoSubmitEnabled: "false" }), {
    kind: "none",
    spoken: "No auto-send target.",
  });
});

test("names Cursor distinctly from VS Code agents", () => {
  assert.equal(
    describeCurrentChannel({
      autoSubmitEnabled: "true",
      mode: "cursor-agent-chat",
      exes: ["cursor.exe"],
    }).spoken,
    "You're in Cursor."
  );
  assert.equal(
    describeCurrentChannel({
      autoSubmitEnabled: "true",
      mode: "vscode-codex-chat",
      exes: ["code.exe"],
    }).spoken,
    "You're in VS Code Codex."
  );
  assert.equal(
    describeCurrentChannel({
      autoSubmitEnabled: "true",
      mode: "vscode-claude-code",
      exes: ["code.exe"],
    }).spoken,
    "You're in VS Code Claude Code."
  );
});

test("names the last opened Discord contact", () => {
  assert.equal(
    describeCurrentChannel({
      autoSubmitEnabled: "true",
      exes: ["discord.exe"],
      discordContactAlias: "preacher",
      discordContactDisplayName: "PreacherStreamin",
    }).spoken,
    "You're in Discord, chatting with PreacherStreamin."
  );
  assert.equal(
    describeCurrentChannel({
      autoSubmitEnabled: "true",
      exes: ["discord.exe"],
    }).spoken,
    "You're in Discord."
  );
});

test("reads the live auto-send env", () => {
  const result = describeCurrentChannelFromEnv({
    OPENWHISPR_AUTO_SUBMIT_VSCODE: "true",
    OPENWHISPR_AUTO_SUBMIT_TARGET_MODE: "cursor-agent-chat",
    OPENWHISPR_AUTO_SUBMIT_TARGET_EXES: "cursor.exe",
  });
  assert.equal(result.kind, "cursor");
  assert.equal(result.spoken, "You're in Cursor.");
});

test("stale Cursor mode does not override a Discord exe paste target", () => {
  const result = describeCurrentChannel({
    autoSubmitEnabled: "true",
    mode: "cursor-agent-chat",
    exes: ["discord.exe"],
    discordContactAlias: "preacher",
    discordContactDisplayName: "PreacherStreamin",
  });
  assert.equal(result.kind, "discord");
  assert.equal(result.spoken, "You're in Discord, chatting with PreacherStreamin.");
});
test("names Hermes as the direct local target", () => {
  assert.deepEqual(
    describeCurrentChannel({ autoSubmitEnabled: "true", mode: "hermes-cli", exes: [] }),
    { kind: "hermes", spoken: "You're sending to Hermes." }
  );
});

test("names the Orchestrator target without a window executable", () => {
  assert.deepEqual(
    describeCurrentChannel({ autoSubmitEnabled: "true", mode: "orchestrator", exes: [] }),
    { kind: "orchestrator", spoken: "You're sending to Orchestrator." }
  );
});

test("names the Relay target without a window executable", () => {
  assert.deepEqual(
    describeCurrentChannel({ autoSubmitEnabled: "true", mode: "relay", exes: [] }),
    { kind: "relay", spoken: "You're sending to Relay." }
  );
});
