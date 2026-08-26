const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { collectAssistantText, extractFinalAssistantText } = require("../../src/helpers/cursorTranscript");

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
    assert.equal(
      extractFinalAssistantText(filePath),
      "You're in Cursor. Readback is wired."
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
