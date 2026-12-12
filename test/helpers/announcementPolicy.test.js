const test = require("node:test");
const assert = require("node:assert/strict");
const { announcementVoice } = require("../../src/helpers/announcementPolicy");
const {
  describeStartupGreeting,
  rotateStartupIdeas,
} = require("../../src/helpers/startupGreeting");
const { describeCurrentChannel } = require("../../src/helpers/channelStatus");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const feedback = { readbackVoiceProvider: "openai", announcement: "feedback" };

test("canned focus, switch, notification and profile phrases are eligible in OpenAI mode", () => {
  for (const text of [
    "Paused.",
    "Listening resumed.",
    "Nothing to send.",
    "Replaced selection.",
    "You're sending to Orchestrator.",
    "You're in VS Code Codex.",
    "Question readback on.",
    "Automatic question focus off.",
    "Home audio active.",
    "Opening Memory in VS Code.",
    "Codex selected and its composer focused.",
    "Auto-send target set to Cursor",
  ]) {
    assert.ok(announcementVoice(text, feedback), text);
  }
  for (const [mode, kind] of [
    ["vscode-codex-chat", "codex"],
    ["vscode-claude-code", "claude-code"],
    ["vscode-antigravity", "antigravity"],
  ]) {
    const { spoken } = describeCurrentChannel({ autoSubmitEnabled: "true", mode });
    assert.equal(announcementVoice(spoken, feedback).speakerKind, kind);
  }
});

test("private, dynamic, queued replies, helpers and completions cannot take the status route", () => {
  for (const text of [
    "Paused",
    "Paused. ",
    " Paused.",
    "Paused.\n",
    "Paused.\nSecret",
    "Paused.\u2028x",
    "You're sending to Alice.",
    "You're in VS Code Codex. Hello",
    "Auto-send target set to Bob",
    "You're in Discord, chatting with someone.",
    "You're sending to Cogo. Workroom.",
    "Orchestrator asked: Hello.",
    "Question readback maybe.",
    "Sent: buy milk",
    "",
    "Pau\u200bsed.",
    42,
  ]) {
    assert.equal(announcementVoice(text, feedback), null, JSON.stringify(text));
  }
  for (const override of [
    { speakerRole: "helper" },
    { remoteDelivery: true },
    { backend: "piper-only" },
    { announcement: "completion" },
    { readbackVoiceProvider: "piper" },
    { queue: true },
  ]) {
    assert.equal(announcementVoice("Paused.", { ...feedback, ...override }), null);
  }
});

test("complete rotating startup text requires a matching main-process greeting and trusted model", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "announcement-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ideas = await rotateStartupIdeas(dir);
  const startup = describeStartupGreeting(ideas, {
    exeName: "code.exe",
    extension: "openai.chatgpt",
    model: "gpt-6.3-astra",
  });
  const options = { ...feedback, announcement: "startup", queue: true };
  assert.ok(startup.text.length > 200);
  assert.deepEqual(announcementVoice(startup.text, options, startup), {
    speakerKind: "codex",
    speakerModel: "gpt-6.3-astra",
  });
  for (const [model, expected] of [
    ["GPT-6.3 Astra Ultra", "gpt-6.3-astra"],
    ["GPT-6.3 Sol Ultra", undefined],
    ["GPT-6.3 Astra beta", undefined],
    [{}, undefined],
  ]) {
    assert.equal(
      announcementVoice(startup.text, options, { ...startup, model }).speakerModel,
      expected
    );
  }
  assert.equal(announcementVoice(startup.text, options), null);
  assert.equal(announcementVoice(startup.text + " suffix", options, startup), null);
  assert.equal(
    announcementVoice(startup.text, { ...options, readbackVoiceProvider: "piper" }, startup),
    null
  );
  assert.equal(
    announcementVoice(startup.text, options, { ...startup, model: "gpt-6.3-astra-extra" })
      .speakerModel,
    undefined
  );
});

test("queued question notices admit only built-in notices", () => {
  const options = { ...feedback, announcement: "question-notice", queue: true };
  const notice = "I couldn't select the question's answer box. Please open the question panel.";
  assert.equal(announcementVoice(notice, options).speakerKind, "codex");
  assert.equal(announcementVoice(notice + " extra", options), null);
  assert.equal(announcementVoice(notice, feedback), null);
  assert.equal(announcementVoice("Paused.", options), null);
});
