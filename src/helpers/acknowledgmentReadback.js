const crypto = require("node:crypto");
const { toSpokenText } = require("./speechTextSanitizer");
const { shouldSpeakCodexMessage } = require("./codexReadbackFilter");

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

function shortAcknowledgment(text) {
  if (typeof text !== "string" || !shouldSpeakCodexMessage(text)) return "";
  const paragraph = text.trim().split(/\r?\n\s*\r?\n/, 1)[0];
  if (/^(?:`{3,}|~{3,}|#{1,6}\s|[-*+]\s|\d+[.)]\s)/.test(paragraph)) return "";
  const spoken = toSpokenText(paragraph).replace(/\s+/g, " ").trim();
  const first = [...sentences.segment(spoken)][0]?.segment.trim() || "";
  return first.length <= 300 && first.split(/\s+/).length <= 55 ? first : "";
}

function arm(state, requestId) {
  if (state.acknowledgment?.requestId !== requestId)
    state.acknowledgment = { requestId, done: false, messageId: "", text: "", sawText: false };
}

function identity(parts) {
  return crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function payload(kind, metadata, request, text) {
  if (!text) return null;
  return {
    text,
    sessionId: metadata.id,
    project: metadata.cwd || "",
    responseType: "acknowledgment",
    sourceEventId: `ack:${kind}:${identity([metadata.id, request.requestId])}`,
  };
}

function codexAcknowledgment(entry, state) {
  const metadata = state.metadata || {};
  const source = metadata.source;
  if (
    state.metadataHeader?.status !== "complete" ||
    !metadata.id ||
    metadata.thread_source === "subagent" ||
    source === "subagent" ||
    (source && typeof source === "object" && Object.hasOwn(source, "subagent"))
  )
    return null;
  const item = entry?.payload;
  if (entry?.type === "event_msg" && item?.type === "user_message") {
    if (typeof item.message !== "string" || !item.message.trim() || !entry.timestamp) return null;
    if (Date.parse(entry.timestamp) < Date.parse(metadata.timestamp)) return null;
    arm(state, identity([entry.timestamp, item.message]));
    return null;
  }
  const request = state.acknowledgment;
  if (!request || request.done || entry?.type !== "response_item" || !item) return null;
  if (["function_call", "custom_tool_call"].includes(item.type)) {
    request.done = true;
    return null;
  }
  if (item.type !== "message" || item.role !== "assistant") return null;
  const phase = item.channel || item.phase;
  if (["final", "final_answer"].includes(phase)) request.done = true;
  if (phase !== "commentary") return null;
  request.done = true;
  const text = (Array.isArray(item.content) ? item.content : [])
    .filter((block) => block?.type === "output_text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n\n");
  return payload("codex", metadata, request, shortAcknowledgment(text));
}

function claudeAcknowledgment(entry, state, sessionId) {
  if (
    !entry ||
    entry.sessionId !== sessionId ||
    !UUID.test(sessionId) ||
    entry.entrypoint !== "claude-vscode" ||
    entry.isSidechain !== false ||
    entry.isMeta === true ||
    !UUID.test(entry.uuid || "") ||
    !Number.isFinite(Date.parse(entry.timestamp)) ||
    !entry.message
  )
    return null;
  const message = entry.message;
  const blocks = Array.isArray(message.content) ? message.content : [];
  if (entry.type === "user" && message.role === "user") {
    const text =
      typeof message.content === "string"
        ? message.content
        : blocks
            .filter((block) => block?.type === "text")
            .map((block) => block.text || "")
            .join(" ");
    if (text.trim() && !blocks.some((block) => block?.type === "tool_result"))
      arm(state, entry.uuid);
    else if (state.acknowledgment) state.acknowledgment.done = true;
    return null;
  }
  const request = state.acknowledgment;
  if (!request || request.done || entry.type !== "assistant" || message.role !== "assistant")
    return null;
  const messageId = message.id || entry.uuid;
  if (
    message.stop_reason === "end_turn" ||
    (request.messageId && request.messageId !== messageId)
  ) {
    request.done = true;
    return null;
  }
  request.messageId = messageId;
  for (const block of blocks) {
    if (block?.type === "text" && !request.sawText) {
      request.sawText = true;
      request.text = shortAcknowledgment(block.text);
    }
    if (block?.type === "tool_use") {
      request.done = true;
      return payload("claude-code", { id: sessionId, cwd: entry.cwd }, request, request.text);
    }
  }
  return null;
}

module.exports = { codexAcknowledgment, claudeAcknowledgment };
