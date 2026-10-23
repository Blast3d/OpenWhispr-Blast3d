const assert = require("node:assert/strict");
const test = require("node:test");
const { ClaudeActivity } = require("../../src/helpers/claudeActivity");
const { CodexActivity } = require("../../src/helpers/codexActivity");

const sessionId = "11111111-1111-1111-1111-111111111111";
const otherId = "22222222-2222-2222-2222-222222222222";
let serial = 0;
const entry = (content, overrides = {}) => ({
  type: "assistant",
  entrypoint: "claude-vscode",
  isSidechain: false,
  sessionId,
  cwd: "C:\\projects\\openwhispr",
  timestamp: "2026-10-21T23:00:00.000Z",
  uuid: `00000000-0000-0000-0000-${String(++serial).padStart(12, "0")}`,
  message: { role: "assistant", content },
  ...overrides,
});
const text = (value, overrides) => entry([{ type: "text", text: value }], overrides);
const call = (id, overrides) =>
  entry(
    [{ type: "tool_use", id, name: "Bash", input: { command: "PRIVATE ARGUMENT" } }],
    overrides
  );
const result = (id, content, overrides = {}) =>
  entry([], {
    type: "user",
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] },
    ...overrides,
  });

test("real Claude VS Code records project only visible text and named tools", () => {
  const activity = new ClaudeActivity();
  activity.observe(
    entry([
      { type: "thinking", thinking: "HIDDEN REASONING", signature: "PRIVATE SIGNATURE" },
      { type: "redacted_thinking", data: "PRIVATE DATA" },
      { type: "text", text: "Checking the build." },
      { type: "tool_use", id: "toolu_one", name: "Bash", input: { command: "PRIVATE COMMAND" } },
    ]),
    sessionId
  );
  assert.deepEqual(
    activity.snapshot().entries.map(({ kind, text }) => ({ kind, text })),
    [
      { kind: "commentary", text: "Checking the build." },
      { kind: "tool", text: "Bash started" },
    ]
  );
  assert.match(activity.snapshot().sessions[0].label, /^Claude Code · openwhispr/);
  assert.doesNotMatch(JSON.stringify(activity.snapshot()), /HIDDEN|PRIVATE/);
  assert.equal(new CodexActivity().snapshot().entries.length, 0);
});

test("tool results require a matching same-session call and known readable content", () => {
  const activity = new ClaudeActivity();
  activity.observe(result("unknown", "Not displayed"), sessionId);
  activity.observe(call("toolu_one"), sessionId);
  activity.observe(result("toolu_one", "Foreign result", { sessionId: otherId }), otherId);
  activity.observe(
    result("toolu_one", [
      { type: "text", text: "Build passed" },
      { type: "image", source: { data: "PRIVATE IMAGE" } },
      { type: "thinking", thinking: "PRIVATE REASONING" },
      { arbitrary: "PRIVATE OBJECT" },
    ]),
    sessionId
  );
  assert.deepEqual(
    activity.snapshot().entries.map((item) => item.text),
    ["Bash started", "Build passed"]
  );
  activity.observe(result("toolu_one", "Duplicate output"), sessionId);
  assert.equal(activity.snapshot().entries.length, 2);
});

test("CLI, subagent, mismatched owner, malformed metadata and non-display record types fail closed", () => {
  const activity = new ClaudeActivity();
  for (const candidate of [
    text("CLI", { entrypoint: "cli" }),
    text("No entrypoint", { entrypoint: undefined }),
    text("Sidechain", { isSidechain: true }),
    text("Missing sidechain", { isSidechain: undefined }),
    text("Foreign", { sessionId: otherId }),
    text("Bad uuid", { uuid: "not-a-uuid" }),
    text("Bad timestamp", { timestamp: "not-a-date" }),
    text("API", { type: "api-request" }),
    text("Attachment", { type: "attachment" }),
    text("Snapshot", { type: "snapshot" }),
    text("User", {
      type: "user",
      message: { role: "user", content: [{ type: "text", text: "PRIVATE USER" }] },
    }),
    text("System", {
      message: { role: "system", content: [{ type: "text", text: "PRIVATE SYSTEM" }] },
    }),
    text("String content", { message: { role: "assistant", content: "Not a supported block" } }),
    null,
    {},
  ])
    assert.equal(activity.observe(candidate, sessionId), false);
  assert.equal(activity.observe(text("No expected owner")), false);
  assert.equal(activity.snapshot().sequence, 0);
});

test("ordinary user text and arbitrary objects are never serialized as tool output", () => {
  const activity = new ClaudeActivity();
  activity.observe(call("toolu_private"), sessionId);
  activity.observe(result("toolu_private", { arbitrary: "PRIVATE OBJECT" }), sessionId);
  activity.observe(text("PRIVATE USER", { type: "user" }), sessionId);
  assert.deepEqual(
    activity.snapshot().entries.map((item) => item.text),
    ["Bash started", "Bash finished"]
  );
});

test("sessions and control state remain independent and changing selection starts a fresh feed", () => {
  const activity = new ClaudeActivity();
  activity.observe(text("One"), sessionId);
  activity.observe(text("Two", { sessionId: otherId }), otherId);
  assert.equal(activity.snapshot().selectedSessionId, otherId);
  assert.equal(activity.selectSession(sessionId), true);
  activity.observe(text("Not selected", { sessionId: otherId }), otherId);
  activity.observe(text("Selected"), sessionId);
  assert.deepEqual(
    activity.snapshot().entries.map((item) => item.text),
    ["Selected"]
  );
  activity.selectSession(null);
  assert.equal(activity.snapshot().autoSelect, true);
  const snapshot = activity.snapshot();
  snapshot.sessions[0].label = "Mutated";
  assert.notEqual(activity.snapshot().sessions[0].label, "Mutated");
});

test("entries, text, pending calls and deduplication remain bounded and credentials are redacted", () => {
  const activity = new ClaudeActivity();
  for (let index = 0; index < 230; index++) activity.observe(text(`Entry ${index}`), sessionId);
  assert.equal(activity.snapshot().entries.length, 200);
  // A reply up to 12,000 characters is shown whole; tool output keeps the 2,000 cap.
  const reply = "long visible content ".repeat(500).trim();
  activity.observe(text(reply), sessionId);
  assert.equal(activity.snapshot().entries.at(-1).text, reply);
  activity.observe(text("long visible content ".repeat(700)), sessionId);
  assert.equal(activity.snapshot().entries.at(-1).text.length, 12000);
  assert.match(activity.snapshot().entries.at(-1).text, /\[truncated\]$/);
  activity.observe(call("toolu_long"), sessionId);
  activity.observe(result("toolu_long", "long tool output ".repeat(300)), sessionId);
  assert.equal(activity.snapshot().entries.at(-1).status, "finished");
  assert.equal(activity.snapshot().entries.at(-1).text.length, 2000);
  assert.match(activity.snapshot().entries.at(-1).text, /\[truncated\]$/);
  activity.observe(
    text(
      "\u001b[31mVisible\u001b[0m\nAuthorization: Bearer secret\nAPI_KEY=secret\n" + "b".repeat(400)
    ),
    sessionId
  );
  assert.doesNotMatch(activity.snapshot().entries.at(-1).text, /secret|\u001b|b{400}/);
  for (let index = 0; index < 70; index++) activity.observe(call(`toolu_${index}`), sessionId);
  assert.equal(activity.pendingCalls.size, 64);
  const before = activity.snapshot().sequence;
  assert.equal(activity.observe(result("toolu_0", "Expired"), sessionId), false);
  assert.equal(activity.snapshot().sequence, before);
  const same = text("Once");
  activity.observe(same, sessionId);
  activity.clear();
  activity.observe(same, sessionId);
  assert.equal(activity.snapshot().entries.length, 0);
  activity.discardPendingSession(sessionId);
  assert.equal(activity.pendingCalls.size, 0);
  activity.reset();
  assert.equal(activity.snapshot().sessions.length, 0);
});
