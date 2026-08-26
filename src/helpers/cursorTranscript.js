// Cursor agent transcripts are JSONL under ~/.cursor/projects/*/agent-transcripts.
// Electron-free so the stop hook and the desktop watcher can share the parser.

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
  let raw;
  try {
    raw = require("fs").readFileSync(transcriptPath, "utf8");
  } catch {
    return "";
  }
  return extractFinalAssistantTextFromContent(raw);
}

function extractFinalAssistantTextFromContent(raw) {
  const lines = String(raw || "").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const text = collectAssistantText(entry);
    if (text) return text;
  }
  return "";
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
  collectAssistantText,
  extractFinalAssistantText,
  extractFinalAssistantTextFromContent,
  isSuccessfulTurnEnd,
  newContentHasSuccessfulTurnEnd,
};
