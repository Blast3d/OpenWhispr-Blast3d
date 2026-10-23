const assert = require("node:assert/strict");
const test = require("node:test");
const { CodexActivity } = require("../../src/helpers/codexActivity");

const metadata = (id = "root", overrides = {}) => ({
  id,
  source: "vscode",
  thread_source: "user",
  cwd: "C:\\projects\\openwhispr",
  timestamp: "2026-10-21T00:00:00.000Z",
  ...overrides,
});
const record = (payload, timestamp = "2026-10-21T01:00:00.000Z") => ({
  type: "response_item",
  timestamp,
  payload,
});
const message = (text, phase = "commentary", extras = {}) =>
  record({
    type: "message",
    role: "assistant",
    phase,
    content: [{ type: "output_text", text }],
    ...extras,
  });
const call = (id, name = "exec", extras = {}) =>
  record({
    type: "custom_tool_call",
    call_id: id,
    name,
    ...extras,
  });
const output = (id, value, extras = {}) =>
  record({
    type: "custom_tool_call_output",
    call_id: id,
    output: value,
    ...extras,
  });

test("public commentary and finals are silent activity; reasoning and other roles are excluded", () => {
  const activity = new CodexActivity();
  const events = [];
  activity.on("changed", (snapshot) => events.push(snapshot));
  for (const entry of [
    record({ type: "reasoning", summary: [{ text: "hidden reasoning" }] }),
    message("hidden channel", "commentary", { channel: "analysis" }),
    message("hidden phase", "analysis"),
    message("missing public phase", undefined, { phase: undefined }),
    message("user content", "commentary", { role: "user" }),
    message("system content", "commentary", { role: "system" }),
    record({ type: "agent_message", content: [{ type: "input_text", text: "agent private" }] }),
  ])
    activity.observe(entry, metadata());
  assert.equal(activity.snapshot().sequence, 0);
  activity.observe(message("Checking the build."), metadata());
  activity.observe(message("Build passed.", "final_answer"), metadata());
  assert.deepEqual(
    activity.snapshot().entries.map(({ kind, text }) => ({ kind, text })),
    [
      { kind: "commentary", text: "Checking the build." },
      { kind: "final", text: "Build passed." },
    ]
  );
  assert.equal(events.length, 2);
});

test("tool results require an allowed tracked call and expose only readable output", () => {
  const activity = new CodexActivity();
  activity.observe(output("untracked", "Never show this"), metadata());
  activity.observe(call("private", "exec", { channel: "analysis" }), metadata());
  activity.observe(output("private", "Never show analysis output"), metadata());
  activity.observe(call("public", "exec", { arguments: "private arguments" }), metadata());
  activity.observe(
    output("public", [
      {
        type: "input_text",
        text: JSON.stringify({ output: "Tests passed", secret: "Do not serialize" }),
      },
      { type: "input_image", image_url: "data:image/png;base64,PRIVATE" },
      { type: "audio", data: "PRIVATE" },
    ]),
    metadata()
  );
  assert.deepEqual(
    activity.snapshot().entries.map(({ text }) => text),
    ["exec started", "Tests passed"]
  );
  assert.equal(activity.snapshot().entries[1].status, "finished");
  activity.observe(call("other", "search"), metadata());
  activity.observe(output("other", "Non-terminal unmarked output"), metadata());
  assert.equal(activity.snapshot().entries.at(-1).text, "search finished");
  activity.observe(call("explicit", "search", { channel: "commentary" }), metadata());
  activity.observe(output("explicit", [{ type: "text", text: "A visible result." }]), metadata());
  assert.equal(activity.snapshot().entries.at(-1).text, "A visible result.");
});

test("tool outputs cannot cross session ownership or regain a rejected channel", () => {
  const activity = new CodexActivity();
  activity.observe(call("same"), metadata("one"));
  activity.observe(output("same", "foreign"), metadata("two"));
  assert.equal(activity.snapshot().selectedSessionId, "one");
  activity.observe(output("same", "hidden", { channel: "analysis" }), metadata("one"));
  assert.equal(activity.snapshot().entries.length, 1);
  activity.observe(output("same", "visible"), metadata("one"));
  assert.equal(activity.snapshot().entries.at(-1).text, "visible");
});

test("subagents, malformed owners, copied metadata and pre-session events are excluded", () => {
  const activity = new CodexActivity();
  const owners = [
    metadata("helper", { source: { subagent: { thread_spawn: { parent_thread_id: "root" } } } }),
    metadata("helper", { thread_source: "subagent" }),
    metadata("helper", { parent_thread_id: "root" }),
    metadata("root", { source: "exec" }),
    metadata(""),
    {},
    null,
  ];
  for (const owner of owners) activity.observe(message("Rejected"), owner);
  activity.observe({ type: "session_meta", payload: metadata("copied") }, metadata());
  activity.observe(
    message("Old", "commentary", { id: "old" }),
    metadata("root", {
      timestamp: "2026-10-22T00:00:00.000Z",
    })
  );
  assert.equal(activity.snapshot().sequence, 0);
});

test("selection isolates sessions and changing it starts a fresh display", () => {
  const activity = new CodexActivity();
  activity.observe(message("One"), metadata("one"));
  activity.observe(message("Two"), metadata("two"));
  assert.equal(activity.snapshot().selectedSessionId, "two");
  assert.deepEqual(
    activity.snapshot().entries.map((entry) => entry.text),
    ["Two"]
  );
  assert.equal(activity.selectSession("missing"), false);
  assert.equal(activity.selectSession("one"), true);
  assert.equal(activity.snapshot().entries.length, 0);
  activity.observe(message("Two new"), metadata("two"));
  assert.equal(activity.snapshot().entries.length, 0);
  activity.observe(message("One new"), metadata("one"));
  assert.equal(activity.snapshot().entries[0].text, "One new");
  activity.selectSession(null);
  activity.observe(message("Two latest"), metadata("two"));
  assert.equal(activity.snapshot().selectedSessionId, "two");
  assert.deepEqual(
    activity.snapshot().entries.map((entry) => entry.text),
    ["Two latest"]
  );
});

test("retained sessions, entries, pending calls and text are bounded", () => {
  const activity = new CodexActivity();
  for (let index = 0; index < 15; index++)
    activity.observe(message(`Session ${index}`), metadata(`root-${index}`));
  assert.equal(activity.snapshot().sessions.length, 8);
  for (let index = 0; index < 220; index++)
    activity.observe(message(`Entry ${index}`), metadata("root-14"));
  assert.equal(activity.snapshot().entries.length, 200);
  // A reply up to 12,000 characters is shown whole; tool output keeps the 2,000 cap.
  const reply = "long readable reply ".repeat(500).trim();
  activity.observe(message(reply), metadata("root-14"));
  assert.equal(activity.snapshot().entries.at(-1).text, reply);
  activity.observe(message("long readable reply ".repeat(700)), metadata("root-14"));
  assert.equal(activity.snapshot().entries.at(-1).text.length, 12000);
  assert.match(activity.snapshot().entries.at(-1).text, /\[truncated\]$/);
  activity.observe(call("call-long"), metadata("root-14"));
  activity.observe(output("call-long", "long tool output ".repeat(300)), metadata("root-14"));
  assert.equal(activity.snapshot().entries.at(-1).status, "finished");
  assert.equal(activity.snapshot().entries.at(-1).text.length, 2000);
  assert.match(activity.snapshot().entries.at(-1).text, /\[truncated\]$/);
  for (let index = 0; index < 70; index++)
    activity.observe(call(`call-${index}`), metadata("root-14"));
  const before = activity.snapshot().sequence;
  activity.observe(output("call-0", "Evicted"), metadata("root-14"));
  assert.equal(activity.snapshot().sequence, before);
  activity.observe(output("call-69", "Retained"), metadata("root-14"));
  assert.equal(activity.snapshot().entries.at(-1).text, "Retained");
});

test("a snapshot keeps the newest long replies whole within its text budget", () => {
  const activity = new CodexActivity();
  // Exactly 11,000 characters, with no edge whitespace for the cleaner to trim.
  const reply = (index) => `${String(index).padStart(2, "0")}${"word ".repeat(2199)}end`;
  for (let index = 0; index < 12; index++)
    activity.observe(message(reply(index), "commentary", { id: `reply-${index}` }), metadata());
  activity.observe(message("Short"), metadata());
  const texts = activity.snapshot().entries.map((entry) => entry.text);
  // 120,000 characters hold the ten newest 11,000-character replies; older ones are cut to 2,000.
  for (let index = 2; index < 12; index++)
    assert.ok(texts[index] === reply(index), `reply ${index} is whole`);
  for (const text of texts.slice(0, 2)) {
    assert.equal(text.length, 2000);
    assert.ok(text.endsWith("\n[truncated]"));
  }
  assert.equal(texts.at(-1), "Short");
  assert.ok(activity.entries[0].text === reply(0), "the retained entry keeps its full text");
});

test("an identity built from reply text is hashed, so long replies do not bloat deduplication", () => {
  const activity = new CodexActivity();
  const long = message("repeated reply ".repeat(700));
  activity.observe(long, metadata());
  activity.observe(long, metadata());
  assert.equal(activity.snapshot().entries.length, 1);
  for (const fingerprint of activity.seen) assert.ok(fingerprint.length < 200);
});

test("deduplication survives clearing and snapshot mutation cannot alter retained state", () => {
  const activity = new CodexActivity();
  const entry = message("Once", "commentary", { id: "message-one" });
  activity.observe(entry, metadata());
  activity.observe(entry, metadata());
  assert.equal(activity.snapshot().entries.length, 1);
  const snapshot = activity.snapshot();
  snapshot.entries[0].text = "Mutated";
  snapshot.sessions[0].label = "Mutated";
  assert.equal(activity.snapshot().entries[0].text, "Once");
  assert.notEqual(activity.snapshot().sessions[0].label, "Mutated");
  activity.clear();
  activity.observe(entry, metadata());
  assert.equal(activity.snapshot().entries.length, 0);
  activity.reset();
  assert.equal(activity.snapshot().sessions.length, 0);
  assert.equal(activity.snapshot().selectedSessionId, null);
});

test("obvious credentials, terminal escapes and binary blobs do not enter the console", () => {
  const activity = new CodexActivity();
  activity.observe(call("safe"), metadata());
  activity.observe(
    output(
      "safe",
      "\u001b[31mred\u001b[0m\nAuthorization: Bearer abc.def.ghi\nAPI_KEY=private-value\nordinary line\n" +
        "a".repeat(400)
    ),
    metadata()
  );
  const text = activity.snapshot().entries.at(-1).text;
  assert.match(text, /red/);
  assert.match(text, /ordinary line/);
  assert.doesNotMatch(text, /abc\.def|private-value|\u001b|a{400}/);
  activity.observe(call("json"), metadata());
  activity.observe(
    output("json", JSON.stringify({ private: { token: "do not serialize" } })),
    metadata()
  );
  assert.equal(activity.snapshot().entries.at(-1).text, "exec finished");
});

test("unknown public-channel markers and invalid tool identifiers fail closed", () => {
  const activity = new CodexActivity();
  for (const entry of [
    null,
    {},
    record(null),
    message("conflicting", "final_answer", { channel: "commentary" }),
    call("bad", "exec", { phase: "analysis" }),
    call("bad", "exec", { channel: "unknown" }),
    call("bad", "exec<script>"),
    call("bad", "exec", { namespace: "../private" }),
    call("bad/foreign", "exec"),
  ])
    activity.observe(entry, metadata());
  assert.equal(activity.snapshot().sequence, 0);
});

test("explicit channels, namespaced terminal calls and stdout envelopes match supported schemas", () => {
  const activity = new CodexActivity();
  activity.observe(
    message("Public channel", undefined, { phase: undefined, channel: "commentary" }),
    metadata()
  );
  activity.observe(
    record({
      type: "function_call",
      name: "exec_command",
      namespace: "functions",
      call_id: "terminal",
    }),
    metadata()
  );
  activity.observe(
    record({
      type: "function_call_output",
      call_id: "terminal",
      output: JSON.stringify({ stdout: "Build succeeded", stderr: "not selected", exit_code: 0 }),
    }),
    metadata()
  );
  assert.equal(activity.snapshot().entries.at(-1).toolName, "functions.exec_command");
  assert.equal(activity.snapshot().entries.at(-1).text, "Build succeeded");
});

test("parallel tool receipts extract only fulfilled output fields and omit arbitrary objects", () => {
  const activity = new CodexActivity();
  activity.observe(call("parallel"), metadata());
  activity.observe(
    output("parallel", [
      {
        type: "input_text",
        text: JSON.stringify([
          { i: 0, status: "fulfilled", value: { output: "First check passed", exit_code: 0 } },
          { i: 1, status: "fulfilled", value: { stdout: "Second check passed" } },
          { i: 2, status: "fulfilled", value: { private: "Do not serialize" } },
          { i: 3, status: "rejected", reason: { secret: "Do not serialize" } },
          { private: "Do not serialize" },
        ]),
      },
    ]),
    metadata()
  );
  assert.equal(activity.snapshot().entries.at(-1).text, "First check passed\nSecond check passed");
});
