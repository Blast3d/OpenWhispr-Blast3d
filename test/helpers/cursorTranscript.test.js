const test = require("node:test");
const assert = require("node:assert/strict");

const {
  collectAssistantText,
  extractFinalAssistantTextFromContent,
  newContentHasSuccessfulTurnEnd,
  extractFinalAssistantReplyFromContent,
  cursorEventId,
} = require("../../src/helpers/cursorTranscript");

test("Cursor generation fallback agrees with a successful turn marker and does not borrow an older turn", () => {
  const lines = [
    { role: "assistant", content: "Done." },
    { type: "turn_ended", status: "success", generation_id: "turn-one" },
  ];
  const raw = () => lines.map(JSON.stringify).join("\n");
  assert.equal(
    extractFinalAssistantReplyFromContent(raw(), "s").sourceEventId,
    cursorEventId("s", "generation", "turn-one")
  );
  lines.push({ role: "user", content: "Again" });
  assert.equal(extractFinalAssistantReplyFromContent(raw(), "s").sourceEventId, "");
  assert.equal(cursorEventId("s", "message", "bad\nidentity"), "");
  assert.equal(cursorEventId("s", "message", "x".repeat(513)), "");
});

test("collectAssistantText skips tool-only assistant entries", () => {
  assert.equal(
    collectAssistantText({
      role: "assistant",
      message: { content: [{ type: "text", text: "You're in Cursor." }] },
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

test("extracts the last text-bearing assistant turn after turn_ended", () => {
  const content = [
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
      message: {
        content: [
          {
            type: "text",
            text: "Test received. If readback is working, you should hear this now.",
          },
        ],
      },
    }),
    JSON.stringify({ type: "turn_ended", status: "success" }),
  ].join("\n");
  assert.equal(
    extractFinalAssistantTextFromContent(content),
    "Test received. If readback is working, you should hear this now."
  );
  assert.equal(newContentHasSuccessfulTurnEnd('{"type":"turn_ended","status":"success"}\n'), true);
  assert.equal(newContentHasSuccessfulTurnEnd('{"type":"turn_ended","status":"aborted"}\n'), false);
});
