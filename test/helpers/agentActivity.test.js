const test = require("node:test");
const assert = require("node:assert/strict");
const { AgentActivity } = require("../../src/helpers/agentActivity");
const { projectAntigravityStep } = require("../../src/helpers/antigravityActivity");
const { projectGrokUpdate, GrokActivity } = require("../../src/helpers/grokActivity");

function integer(value) {
  const bytes = [];
  do {
    const next = value % 128;
    value = Math.floor(value / 128);
    bytes.push(next + (value ? 128 : 0));
  } while (value);
  return Buffer.from(bytes);
}
function field(number, value) {
  if (typeof value === "number") return Buffer.concat([integer(number * 8), integer(value)]);
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return Buffer.concat([integer(number * 8 + 2), integer(bytes.length), bytes]);
}
const message = (...values) => Buffer.concat(values);
const uuid = "12345678-1234-1234-1234-123456789abc";

test("Antigravity projects explicit public response only and rejects malformed or hidden records", () => {
  const row = {
    idx: 4,
    step_type: 15,
    step_payload: message(
      field(1, 15),
      field(
        20,
        message(field(1, "Public reply"), field(3, "PRIVATE THOUGHT"), field(16, "PRIVATE RAW"))
      )
    ),
  };
  assert.equal(projectAntigravityStep(row).text, "Public reply");
  assert.equal(projectAntigravityStep(row).kind, "commentary");
  assert.equal(projectAntigravityStep({ ...row, status: 3 }).kind, "final");
  assert.equal(
    projectAntigravityStep({
      ...row,
      status: 3,
      step_payload: message(
        field(1, 15),
        field(20, message(field(1, "Mid-turn commentary"), field(7, "tool_call_blob")))
      ),
    }).kind,
    "commentary"
  );
  assert.equal(projectAntigravityStep({ ...row, step_type: 14 }), null);
  assert.equal(projectAntigravityStep({ ...row, step_payload: Buffer.from([0xff, 0xff]) }), null);
  assert.equal(
    projectAntigravityStep({
      ...row,
      step_payload: message(field(1, 15), field(20, field(3, "PRIVATE ONLY"))),
    }),
    null
  );
  assert.equal(
    projectAntigravityStep({
      idx: 5,
      step_type: 132,
      render_info: message(field(1, "Run checks"), field(2, "Output"), field(4, 1)),
    }),
    null
  );
});

test("Antigravity tool display uses only known rendered fields, with bounded decoding", () => {
  const row = {
    idx: 5,
    step_type: 132,
    render_info: message(
      field(1, "Run checks"),
      field(2, "All checks passed"),
      field(33, "PRIVATE")
    ),
  };
  const item = projectAntigravityStep(row);
  assert.equal(item.toolName, "Run checks");
  assert.equal(item.text, "All checks passed");
  assert.equal(projectAntigravityStep({ ...row, render_info: Buffer.alloc(300000) }), null);
  assert.equal(
    projectAntigravityStep({
      ...row,
      render_info: message(field(1, "x"), field(1, "conflicting title")),
    }),
    null
  );
});

test("VS Code embedded tool displays honor visibility, status and size boundaries", () => {
  const embedded = (display) =>
    message(
      field(1, 132),
      field(
        140,
        message(
          field(1, "PRIVATE ARGUMENT"),
          field(2, message(field(1, "PRIVATE RESULT"), field(3, display)))
        )
      )
    );
  const row = {
    idx: 88,
    step_type: 132,
    status: 2,
    render_info_missing: 1,
    step_payload: embedded(field(1, "Read project files")),
  };
  const result = projectAntigravityStep(row);
  assert.deepEqual(result, {
    id: "step.88",
    kind: "tool",
    toolName: "Read project files",
    text: "Read project files",
    status: "in_progress",
  });
  assert.equal(projectAntigravityStep({ ...row, status: 3 }).status, "finished");
  assert.equal(projectAntigravityStep({ ...row, status: 7 }).status, "failed");
  for (const extra of [
    { render_info_missing: 0 },
    { status: 5 },
    { render_info: field(4, 1) },
    { step_payload: embedded(message(field(1, "hidden"), field(4, 1))) },
    { step_payload: embedded(field(37, "arbitrary private tool name")) },
    { step_payload: embedded(field(1, Buffer.alloc(65537))) },
  ])
    assert.equal(projectAntigravityStep({ ...row, ...extra }), null);
});

test("AG structured public tool blocks decode without searching private or unknown nested fields", () => {
  const row = {
    idx: 6,
    step_type: 132,
    status: 3,
    render_info: message(
      field(5, "PowerShell"),
      field(9, field(1, "Run checks")),
      field(9, field(1, "in project")),
      field(10, field(3, message(field(1, "node checks"), field(4, "Passed"))))
    ),
  };
  const result = projectAntigravityStep(row);
  assert.equal(result.toolName, "PowerShell · Run checks in project");
  assert.equal(result.text, "node checks\nPassed");
  assert.equal(result.status, "finished");
  const response = message(field(1, "Public"), field(3, "PRIVATE ONE"), field(3, "PRIVATE TWO"));
  assert.equal(
    projectAntigravityStep({
      idx: 1,
      step_type: 15,
      step_payload: message(field(1, 15), field(20, response)),
    }).text,
    "Public"
  );
  for (const bytes of [
    Buffer.from([0]),
    Buffer.from([11]),
    Buffer.from([15]),
    Buffer.from([10, 127, 1]),
    Buffer.alloc(11, 255),
    Buffer.from([13, 1, 2, 3]),
  ])
    assert.equal(projectAntigravityStep({ ...row, render_info: bytes }), null);
});

test("Grok ignores thoughts, user input and unknown content but accepts public messages and tool progress", () => {
  const record = (sessionUpdate, extra = {}) => ({
    method: "session/update",
    timestamp: "2026-10-28T23:00:00Z",
    params: {
      sessionId: uuid,
      _meta: { eventId: "e1", promptId: "p1", chunkId: "c1" },
      update: { sessionUpdate, content: { type: "text", text: "Public reply" }, ...extra },
    },
  });
  assert.equal(projectGrokUpdate(record("agent_message_chunk"), uuid).text, "Public reply");
  assert.equal(
    projectGrokUpdate({ ...record("agent_message_chunk"), timestamp: 1793228400000 }, uuid)
      .timestamp,
    new Date(1793228400000).toISOString()
  );
  for (const kind of ["agent_thought_chunk", "user_message_chunk", "unknown"])
    assert.equal(projectGrokUpdate(record(kind), uuid), null);
  assert.equal(projectGrokUpdate(record("agent_message_chunk"), "other"), null);
  const tool = projectGrokUpdate(
    record("tool_call", {
      toolCallId: "t1",
      title: "Run tests",
      status: "in_progress",
      kind: "execute",
    }),
    uuid
  );
  assert.equal(tool.toolName, "Run tests");
  assert.equal(tool.kind, "tool");
  assert.equal(
    projectGrokUpdate(
      record("agent_message_chunk", { content: { type: "image", data: "PRIVATE" } }),
      uuid
    ),
    null
  );
});

test("display store updates one streaming row, isolates feeds and retains clear without stale replay", () => {
  const a = new AgentActivity("AG"),
    b = new AgentActivity("Grok");
  const record = {
    id: "response.1",
    kind: "commentary",
    text: "Hello",
    timestamp: "2026-10-28T23:00:00Z",
  };
  a.upsert(uuid, record);
  a.upsert(uuid, { ...record, text: "Hello world" });
  assert.equal(a.snapshot().entries.length, 1);
  assert.equal(a.snapshot().entries[0].text, "Hello world");
  assert.equal(b.snapshot().entries.length, 0);
  const sequence = a.sequence;
  a.upsert(uuid, { ...record, text: "Hello world" });
  assert.equal(a.sequence, sequence);
  a.clear();
  a.upsert(uuid, { ...record, text: "Hello world" });
  assert.equal(a.snapshot().entries.length, 0);
  a.upsert(uuid, { ...record, id: "response.2", text: "Next reply" });
  assert.equal(a.snapshot().entries.length, 1);
  a.upsert(uuid, { ...record, id: "secret", text: "api_key=secret-value" });
  assert.equal(a.snapshot().entries.at(-1).text, "[Sensitive value omitted]");
  assert.equal(a.selectSession("missing"), false);
});

test("Grok partial tool results reuse their public title and never surface think tools or raw output", () => {
  const activity = new GrokActivity();
  let serial = 0;
  const observe = (update) =>
    activity.observe(
      {
        method: "session/update",
        timestamp: 1793228400000,
        params: { sessionId: uuid, _meta: { eventId: "e" + ++serial }, update },
      },
      uuid
    );
  observe({
    sessionUpdate: "tool_call",
    toolCallId: "tool",
    kind: "execute",
    title: "Run checks",
    status: "in_progress",
  });
  observe({
    sessionUpdate: "tool_call_update",
    toolCallId: "tool",
    status: "completed",
    rawOutput: "PRIVATE RAW",
    content: [{ type: "content", content: { type: "text", text: "Checks passed" } }],
  });
  assert.equal(activity.snapshot().entries.length, 1);
  assert.equal(activity.snapshot().entries[0].toolName, "Run checks");
  assert.equal(activity.snapshot().entries[0].text, "Checks passed");
  assert.equal(activity.snapshot().entries[0].status, "completed");
  observe({
    sessionUpdate: "tool_call",
    toolCallId: "thought",
    kind: "think",
    title: "PRIVATE THOUGHT",
  });
  observe({
    sessionUpdate: "tool_call_update",
    toolCallId: "thought",
    title: "PRIVATE FOLLOWUP",
    status: "completed",
  });
  assert.equal(activity.snapshot().entries.length, 1);
});
