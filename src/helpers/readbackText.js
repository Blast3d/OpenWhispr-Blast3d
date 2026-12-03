// Match the existing per-message inbox/archive budget. Normal final answers
// remain complete; exceptionally large replies explain where to find the rest.
const MAX_READBACK_CHARS = 12000;
const READBACK_LIMIT_NOTICE =
  "Readback limit reached. The rest of this reply is available in the source app.";
// Targets whose watcher or hook can report a verified helper (subagent or
// dispatched worker) separately from the lead's own reply.
const HELPER_READBACK_KINDS = new Set(["codex", "claude-code", "antigravity"]);

function boundReadbackText(text) {
  const value = typeof text === "string" ? text.trim() : "";
  if (value.length <= MAX_READBACK_CHARS) return value;

  const prefix = value
    .slice(0, MAX_READBACK_CHARS - READBACK_LIMIT_NOTICE.length - 2)
    .replace(/\s+\S*$/, "")
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  return `${prefix}${/[.!?]$/.test(prefix) ? " " : ". "}${READBACK_LIMIT_NOTICE}`;
}

module.exports = { MAX_READBACK_CHARS, HELPER_READBACK_KINDS, boundReadbackText };
