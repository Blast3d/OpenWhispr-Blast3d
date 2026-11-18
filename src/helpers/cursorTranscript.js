// Cursor agent transcripts are JSONL under ~/.cursor/projects/*/agent-transcripts.
// Electron-free so the stop hook and the desktop watcher can share the parser.
const { createHash } = require("node:crypto");

function cursorEventId(sessionId, type, value) {
  if (
    typeof sessionId !== "string" ||
    !sessionId.trim() ||
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 512 ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    return "";
  return `cursor-response:${createHash("sha256")
    .update(JSON.stringify([sessionId.trim(), type, value.trim()]))
    .digest("hex")}`;
}

function assistantEventId(entry, sessionId) {
  return cursorEventId(sessionId, "message", entry?.uuid || entry?.message?.id || entry?.id);
}

function collectAssistantText(entry) {
  const isAssistant = entry?.role === "assistant" || entry?.type === "assistant";
  if (!isAssistant) return "";
  const content = entry?.message?.content ?? entry?.content;
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join("\n\n");
}

function isSuccessfulTurnEnd(entry) {
  return entry?.type === "turn_ended" && String(entry.status || "").toLowerCase() === "success";
}

function extractFinalAssistantText(transcriptPath) {
  return extractFinalAssistantReply(transcriptPath).text;
}

function extractFinalAssistantReply(transcriptPath, sessionId) {
  let raw;
  try {
    raw = require("fs").readFileSync(transcriptPath, "utf8");
  } catch {
    return { text: "", sourceEventId: "" };
  }
  return extractFinalAssistantReplyFromContent(raw, sessionId);
}

function extractFinalAssistantTextFromContent(raw) {
  return extractFinalAssistantReplyFromContent(raw).text;
}

function extractFinalAssistantReplyFromContent(raw, sessionId) {
  const lines = String(raw || "").split("\n");
  let newerUser = false;
  let turnId = "";
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry?.role === "user" || entry?.type === "user") newerUser = true;
    if (isSuccessfulTurnEnd(entry) && !turnId) {
      turnId = cursorEventId(sessionId, "generation", entry.generation_id);
    }
    const text = collectAssistantText(entry);
    if (text)
      return {
        text,
        sourceEventId: newerUser ? "" : assistantEventId(entry, sessionId) || turnId,
      };
  }
  return { text: "", sourceEventId: "" };
}

function newContentHasSuccessfulTurnEnd(newContent) {
  for (const line of String(newContent || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      if (isSuccessfulTurnEnd(JSON.parse(trimmed))) return true;
    } catch {
      // Partial line in a write burst; ignore.
    }
  }
  return false;
}

module.exports = {
  cursorEventId,
  assistantEventId,
  collectAssistantText,
  extractFinalAssistantReply,
  extractFinalAssistantReplyFromContent,
  extractFinalAssistantText,
  extractFinalAssistantTextFromContent,
  isSuccessfulTurnEnd,
  newContentHasSuccessfulTurnEnd,
};
