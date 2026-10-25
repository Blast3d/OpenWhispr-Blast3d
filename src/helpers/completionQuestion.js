// Extract only explicit user-question tool calls, never progress, tool output,
// arbitrary assistant prose, approvals, or a helper agent's private questions.
function completionQuestion(entry) {
  const payload = entry?.payload;
  if (
    entry?.type !== "response_item" ||
    payload?.type !== "function_call" ||
    ![
      "request_user_input",
      "functions.request_user_input",
      "request_user_input_async",
      "functions.request_user_input_async",
    ].includes(payload.name) ||
    typeof payload.call_id !== "string" ||
    !payload.call_id ||
    payload.call_id.length > 256
  )
    return null;
  if (typeof payload.arguments === "string" && payload.arguments.length > 200000) return null;
  let args;
  try {
    args =
      typeof payload.arguments === "string" ? JSON.parse(payload.arguments) : payload.arguments;
  } catch {
    return null;
  }
  if (!Array.isArray(args?.questions) || !args.questions.length || args.questions.length > 10)
    return null;
  const parts = [];
  let prompt = "";
  for (const question of args.questions) {
    if (!question || typeof question !== "object") return null;
    const title = question.question ?? question.title;
    if (typeof title !== "string" || !title.trim()) return null;
    if (!prompt) prompt = title.trim();
    parts.push(title.trim());
    if (Array.isArray(question.options)) {
      for (const option of question.options) {
        const label = typeof option === "string" ? option : option?.label;
        if (typeof label === "string") parts.push(`- ${label}`);
      }
    }
    parts.push("");
  }
  const text = parts.join("\n").trim();
  if (text.length > 100000) return null;
  return { id: payload.call_id, text, prompt, count: args.questions.length };
}

module.exports = { completionQuestion };
