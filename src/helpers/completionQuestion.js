const { fullAwayReadback } = require("./awayReadback");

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
  const numbered = fullAwayReadback();
  let prompt = "";
  for (const [index, question] of args.questions.entries()) {
    if (!question || typeof question !== "object") return null;
    const title = question.question ?? question.title;
    if (typeof title !== "string" || !title.trim()) return null;
    if (!prompt) prompt = title.trim();
    parts.push(
      numbered && args.questions.length > 1
        ? `Question ${index + 1} of ${args.questions.length}. ${title.trim()}`
        : title.trim()
    );
    if (Array.isArray(question.options)) {
      let choice = 0;
      for (const option of question.options) {
        const label = typeof option === "string" ? option : option?.label;
        if (typeof label !== "string" || !label.trim()) continue;
        parts.push(numbered ? `Choice ${++choice}. ${label.trim()}` : `- ${label}`);
      }
    }
    parts.push("");
  }
  const text = parts.join("\n").trim();
  if (text.length > 100000) return null;
  return { id: payload.call_id, text, prompt, count: args.questions.length };
}

// The async question tool acknowledges receipt immediately. The answer chosen
// in the client arrives later as its own user event, identified by call and index.
function answeredCodexQuestion(entry) {
  const message = entry?.payload?.message;
  if (entry?.type !== "event_msg" || entry.payload.type !== "user_message" ||
      typeof message !== "string" || message.length > 200000) return null;
  const body = /^<send_user_message_question_reply>\s*([\s\S]+?)\s*<\/send_user_message_question_reply>$/u.exec(message.trim());
  if (!body) return null;
  try {
    const answers = JSON.parse(body[1]);
    // Automatic answer focus supports exactly one question in a card.
    if (!Array.isArray(answers) || answers.length !== 1) return null;
    const { questionItemId, question, answer } = answers[0];
    if (typeof questionItemId !== "string" || typeof question !== "string" ||
        !question.trim() || typeof answer !== "string" || !answer.trim()) return null;
    const key = JSON.parse(questionItemId);
    if (!Array.isArray(key) || key.length !== 3 || key[0] !== "request_user_input_async" ||
        typeof key[1] !== "string" || !key[1] || key[1].length > 256 || key[2] !== 0) return null;
    return { id: key[1], prompt: question.trim() };
  } catch {
    return null;
  }
}

module.exports = { completionQuestion, answeredCodexQuestion };
