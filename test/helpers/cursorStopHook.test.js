const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  collectAssistantText,
  extractFinalAssistantText,
} = require("../../src/helpers/cursorTranscript");
const { buildReadbackRequest } = require("../../scripts/cursor-stop-hook");

test("Cursor hook uses a stable generation identity when transcripts are unavailable", async () => {
  const payload = {
    status: "completed",
    conversation_id: "session",
    generation_id: "turn-one",
    text: "Done.",
  };
  const options = { findTranscript: () => "" };
  const first = await buildReadbackRequest(payload, options);
  const repeat = await buildReadbackRequest(payload, options);
  const second = await buildReadbackRequest({ ...payload, generation_id: "turn-two" }, options);
  assert.match(first.sourceEventId, /^cursor-response:[a-f0-9]{64}$/);
  assert.equal(repeat.sourceEventId, first.sourceEventId);
  assert.notEqual(second.sourceEventId, first.sourceEventId);
  assert.equal(await buildReadbackRequest({ ...payload, status: "aborted" }, options), null);
});

test("collectAssistantText reads Cursor role/content arrays and skips tool-only entries", () => {
  assert.equal(
    collectAssistantText({
      role: "assistant",
      message: {
        content: [
          { type: "text", text: "You're in Cursor." },
          { type: "tool_use", name: "Read", input: {} },
        ],
      },
    }),
    "You're in Cursor."
  );
  assert.equal(
    collectAssistantText({
      role: "assistant",
      message: { content: [{ type: "tool_use", name: "Read", input: {} }] },
    }),
    ""
  );
});

test("extractFinalAssistantText returns the last text-bearing assistant turn", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-cursor-hook-"));
  const filePath = path.join(dir, "transcript.jsonl");
  fs.writeFileSync(
    filePath,
    [
      JSON.stringify({
        role: "assistant",
        message: { content: [{ type: "text", text: "I'll look at the logs." }] },
      }),
      JSON.stringify({
        role: "assistant",
        message: { content: [{ type: "tool_use", name: "Read", input: {} }] },
      }),
      JSON.stringify({
        role: "assistant",
        message: { content: [{ type: "text", text: "You're in Cursor. Readback is wired." }] },
      }),
      JSON.stringify({ type: "turn_ended", status: "success" }),
    ].join("\n")
  );
  try {
    assert.equal(extractFinalAssistantText(filePath), "You're in Cursor. Readback is wired.");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
