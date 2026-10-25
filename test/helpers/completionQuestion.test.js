const test = require("node:test");
const assert = require("node:assert/strict");
const { completionQuestion } = require("../../src/helpers/completionQuestion");

test("explicit Codex questions preserve choices for Discord", () => {
  const result = completionQuestion({
    type: "response_item",
    payload: {
      type: "function_call",
      name: "request_user_input_async",
      call_id: "call-1",
      arguments: JSON.stringify({ questions: [{ title: "Which one?", options: ["One", "Two"] }] }),
    },
  });
  assert.deepEqual(result, {
    id: "call-1",
    text: "Which one?\n- One\n- Two",
    prompt: "Which one?",
    count: 1,
  });
});
test("plan questions use question text and labels, not implementation metadata", () => {
  const result = completionQuestion({
    type: "response_item",
    payload: {
      type: "function_call",
      name: "functions.request_user_input",
      call_id: "call-2",
      arguments: {
        questions: [
          {
            header: "Choice",
            question: "Continue?",
            options: [{ label: "Proceed", description: "Move on" }],
          },
        ],
      },
    },
  });
  assert.equal(result.text, "Continue?\n- Proceed");
});
test("progress, tool results, malformed calls and unrelated tools are not questions", () => {
  for (const entry of [
    {},
    { type: "event_msg", payload: { type: "agent_message", text: "What next?" } },
    {
      type: "response_item",
      payload: { type: "function_call", name: "exec", call_id: "c", arguments: "{}" },
    },
  ])
    assert.equal(completionQuestion(entry), null);
});

test("malformed question members do not throw out of the transcript watcher", () => {
  assert.equal(
    completionQuestion({
      type: "response_item",
      payload: {
        type: "function_call",
        name: "request_user_input",
        call_id: "q",
        arguments: { questions: [null] },
      },
    }),
    null
  );
});

test("multiple question requests retain the first raw prompt and the field count", () => {
  const result = completionQuestion({
    type: "response_item",
    payload: {
      type: "function_call", name: "request_user_input_async", call_id: "two-fields",
      arguments: { questions: [
        { title: "**Which panel?**", options: ["Left", "Right"] },
        { title: "Which color?", options: ["Blue", "Green"] },
      ] },
    },
  });
  assert.equal(result.prompt, "**Which panel?**");
  assert.equal(result.count, 2);
  assert.match(result.text, /Which panel\?[\s\S]*Which color\?/);
});
