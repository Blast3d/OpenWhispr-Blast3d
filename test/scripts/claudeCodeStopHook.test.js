const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  buildReadbackRequest,
  extractFinalAssistantText,
  extractHandbackReport,
  readAgentDescription,
} = require("../../scripts/claude-code-stop-hook");

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-claude-hook-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeTranscript(file, entries) {
  fs.writeFileSync(file, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
}

const assistant = (...content) => ({ type: "assistant", message: { role: "assistant", content } });

test("Stop keeps the supplied final answer when its transcript is unavailable", async () => {
  const request = await buildReadbackRequest({
    hook_event_name: "Stop",
    session_id: "lead-session",
    transcript_path: path.join(os.tmpdir(), "does-not-exist.jsonl"),
    cwd: "C:\\Users\\jacob\\openwhispr",
    last_assistant_message: "  All tests pass.  ",
  });
  assert.deepEqual(request, {
    route: "/v1/readback/claude-code-response",
    body: {
      text: "All tests pass.",
      sessionId: "lead-session",
      project: "C:\\Users\\jacob\\openwhispr",
    },
  });
});

test("Stop falls back to the transcript's last text for versions without the field", async (t) => {
  const transcript = path.join(tempDir(t), "lead-session.jsonl");
  writeTranscript(transcript, [
    assistant({ type: "text", text: "Earlier progress note." }),
    assistant({ type: "text", text: "Final answer." }, { type: "tool_use", name: "Read" }),
    assistant({ type: "tool_use", name: "Bash" }),
  ]);
  assert.equal(extractFinalAssistantText(transcript), "Final answer.");
  const request = await buildReadbackRequest({ transcript_path: transcript });
  assert.equal(request.route, "/v1/readback/claude-code-response");
  assert.equal(request.body.text, "Final answer.");
  assert.equal(request.body.sessionId, "lead-session");
});

test("matching Claude transcript message IDs distinguish identical finals and preserve retries", async (t) => {
  const transcript = path.join(tempDir(t), "lead-session.jsonl");
  const entries = [
    { type: "user", uuid: "request-one" },
    { ...assistant({ type: "text", text: "Done." }), uuid: "reply-one" },
  ];
  writeTranscript(transcript, entries);
  const payload = {
    session_id: "lead",
    transcript_path: transcript,
    last_assistant_message: "Done.",
  };
  const first = await buildReadbackRequest(payload);
  const retry = await buildReadbackRequest(payload);
  assert.match(first.body.sourceEventId, /^claude-code-response:[a-f0-9]{64}$/);
  assert.equal(retry.body.sourceEventId, first.body.sourceEventId);
  entries.push({ type: "user", uuid: "request-two" });
  writeTranscript(transcript, entries);
  assert.equal((await buildReadbackRequest(payload)).body.sourceEventId, undefined);
  entries.push({ ...assistant({ type: "text", text: "Done." }), uuid: "reply-two" });
  writeTranscript(transcript, entries);
  const second = await buildReadbackRequest(payload);
  assert.notEqual(second.body.sourceEventId, first.body.sourceEventId);
  assert.equal(
    (await buildReadbackRequest({ ...payload, last_assistant_message: "Different final." })).body
      .sourceEventId,
    undefined
  );
});

test("Codex completions stay silent in Claude's hook even when final text is supplied", async (t) => {
  const transcript = path.join(tempDir(t), "rollout.jsonl");
  writeTranscript(transcript, [
    { type: "session_meta", payload: { id: "codex-session", source: "vscode" } },
    {
      type: "event_msg",
      payload: { type: "task_complete", last_agent_message: "Read this once in Codex's voice." },
    },
  ]);
  assert.equal(
    await buildReadbackRequest({
      hook_event_name: "Stop",
      session_id: "codex-session",
      transcript_path: transcript,
      last_assistant_message: "Read this once in Codex's voice.",
    }),
    null
  );
});

test("a Codex session path is rejected before its transcript is available", async () => {
  for (const transcript of [
    "C:\\Users\\Example\\.codex\\sessions\\2026\\10\\23\\rollout.jsonl",
    "/home/example/.codex/sessions/2026/10/23/rollout.jsonl",
  ]) {
    assert.equal(
      await buildReadbackRequest({
        hook_event_name: "Stop",
        transcript_path: transcript,
        last_assistant_message: "Heartbeat / test completed.",
      }),
      null
    );
  }
});

test("Codex turn events stay silent when the optional transcript path is absent", async () => {
  assert.equal(
    await buildReadbackRequest({
      hook_event_name: "Stop",
      session_id: "codex-session",
      turn_id: "codex-turn",
      transcript_path: null,
      last_assistant_message: "Heartbeat / test completed.",
    }),
    null
  );
});

test("SubagentStop reports a spawned helper with its task description", async (t) => {
  const dir = tempDir(t);
  const agentTranscript = path.join(dir, "agent-a16c43ea762a4df34.jsonl");
  writeTranscript(agentTranscript, [assistant({ type: "text", text: "Working." })]);
  fs.writeFileSync(
    path.join(dir, "agent-a16c43ea762a4df34.meta.json"),
    JSON.stringify({ agentType: "general-purpose", description: "Brain subsystem code audit" })
  );
  const request = await buildReadbackRequest({
    hook_event_name: "SubagentStop",
    session_id: "lead-session",
    agent_id: "a16c43ea762a4df34",
    agent_type: "general-purpose",
    agent_transcript_path: agentTranscript,
    last_assistant_message: "Found three stale indexes; all are fixed.",
    cwd: "C:\\repo",
  });
  assert.deepEqual(request, {
    route: "/v1/readback/claude-code-helper",
    body: {
      text: "Found three stale indexes; all are fixed.",
      sessionId: "lead-session",
      agentId: "a16c43ea762a4df34",
      agentType: "general-purpose",
      description: "Brain subsystem code audit",
      project: "C:\\repo",
    },
  });
});

test("a SubagentHandback report wins over the subagent's closing text", async (t) => {
  const agentTranscript = path.join(tempDir(t), "agent-b1.jsonl");
  writeTranscript(agentTranscript, [
    assistant({ type: "tool_use", name: "SubagentHandback", input: { message: "Old report." } }),
    assistant(
      { type: "text", text: "Handing back now." },
      { type: "tool_use", name: "SubagentHandback", input: { message: "The full report." } }
    ),
    assistant({ type: "text", text: "Done." }),
  ]);
  assert.equal(extractHandbackReport(agentTranscript), "The full report.");
  const request = await buildReadbackRequest({
    hook_event_name: "SubagentStop",
    session_id: "lead",
    agent_id: "b1",
    agent_type: "Explore",
    agent_transcript_path: agentTranscript,
    last_assistant_message: "Done.",
  });
  assert.equal(request.body.text, "The full report.");
  assert.equal(request.body.description, "", "a missing meta file is not an error");
});

test("internal agents and incomplete subagent events stay silent", async () => {
  const base = {
    hook_event_name: "SubagentStop",
    session_id: "lead",
    agent_id: "c1",
    agent_type: "Explore",
    last_assistant_message: "Report.",
  };
  // Prompt suggestions and side questions fire SubagentStop with no agent type.
  for (const patch of [
    { agent_type: "" },
    { agent_type: undefined },
    { agent_id: " " },
    { session_id: undefined },
    { last_assistant_message: "" },
  ])
    assert.equal(await buildReadbackRequest({ ...base, ...patch }), null);
  assert.equal(await buildReadbackRequest(null), null);
});

test("helper text is bounded and unreadable metadata yields no description", async (t) => {
  const dir = tempDir(t);
  const agentTranscript = path.join(dir, "agent-d1.jsonl");
  fs.writeFileSync(path.join(dir, "agent-d1.meta.json"), "{not json");
  assert.equal(readAgentDescription(agentTranscript), "");
  assert.equal(readAgentDescription(path.join(dir, "notes.txt")), "");
  const request = await buildReadbackRequest({
    hook_event_name: "SubagentStop",
    session_id: "lead",
    agent_id: "d1",
    agent_type: "general-purpose",
    agent_transcript_path: agentTranscript,
    last_assistant_message: "x".repeat(20000),
  });
  assert.equal(request.body.text.length, 16000);
});

test("a handback still being written when the hook starts is not lost", async (t) => {
  const agentTranscript = path.join(tempDir(t), "agent-e1.jsonl");
  writeTranscript(agentTranscript, [assistant({ type: "text", text: "Working." })]);
  const late = setTimeout(() => {
    fs.appendFileSync(
      agentTranscript,
      JSON.stringify(
        assistant({
          type: "tool_use",
          name: "SubagentHandback",
          input: { message: "Late report." },
        })
      ) + "\n"
    );
  }, 100);
  t.after(() => clearTimeout(late));
  const request = await buildReadbackRequest({
    hook_event_name: "SubagentStop",
    session_id: "lead",
    agent_id: "e1",
    agent_type: "general-purpose",
    agent_transcript_path: agentTranscript,
    last_assistant_message: "Done.",
  });
  assert.equal(request.body.text, "Late report.");
});

test("a transcript that appears after the hook starts is still read", async (t) => {
  const transcript = path.join(tempDir(t), "lead-late.jsonl");
  const late = setTimeout(
    () => writeTranscript(transcript, [assistant({ type: "text", text: "Final." })]),
    100
  );
  t.after(() => clearTimeout(late));
  const request = await buildReadbackRequest({
    hook_event_name: "Stop",
    transcript_path: transcript,
  });
  assert.equal(request.body.text, "Final.");
});

test("a subagent without a handback answers promptly from its closing text", async (t) => {
  const agentTranscript = path.join(tempDir(t), "agent-f1.jsonl");
  writeTranscript(agentTranscript, [assistant({ type: "text", text: "Report body." })]);
  const started = Date.now();
  const request = await buildReadbackRequest({
    hook_event_name: "SubagentStop",
    session_id: "lead",
    agent_id: "f1",
    agent_type: "Explore",
    agent_transcript_path: agentTranscript,
    last_assistant_message: "Report body.",
  });
  assert.equal(request.body.text, "Report body.");
  assert.ok(
    Date.now() - started < 1000,
    "a settled transcript needs one poll, not the full budget"
  );
});
