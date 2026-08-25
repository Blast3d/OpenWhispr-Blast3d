const fs = require("fs");
const os = require("os");
const path = require("path");
const debugLogger = require("./debugLogger");
const { broadcastToWindows } = require("./windowBroadcast");

// Codex CLI (the engine behind VS Code's "Codex" chat panel) writes every
// session to a JSONL rollout file under ~/.codex/sessions/**, and appends a
// `task_complete` event with the exact final answer (`last_agent_message`)
// the instant a turn finishes — no "is it done yet" guessing required. This
// watches that directory and broadcasts the text the same way the Claude
// Code Stop hook does, instead of scraping the VS Code accessibility tree
// (which never reliably found Codex's own "done" signal).
//
// Codex sessions from any project show up here, not just ones OpenWhispr
// dispatched — same tradeoff as the Claude Code hook readback.

function getSessionsDir() {
  return path.join(os.homedir(), ".codex", "sessions");
}

class CodexReadbackWatcher {
  constructor() {
    this.watcher = null;
    this.fileOffsets = new Map();
    this.pendingTimers = new Map();
  }

  start() {
    if (process.platform !== "win32" || this.watcher) return;

    const sessionsDir = getSessionsDir();
    if (!fs.existsSync(sessionsDir)) {
      debugLogger.debug("Codex readback watcher skipped: no sessions dir", { sessionsDir }, "clipboard");
      return;
    }

    try {
      this.watcher = fs.watch(
        sessionsDir,
        { recursive: true, persistent: false },
        (_eventType, filename) => this._onChange(sessionsDir, filename)
      );
      this.watcher.on("error", (error) => {
        debugLogger.warn("Codex readback watcher error", { error: error.message }, "clipboard");
      });
      debugLogger.info("Codex readback watcher started", { sessionsDir }, "clipboard");
    } catch (error) {
      debugLogger.warn(
        "Codex readback watcher unavailable (recursive fs.watch unsupported)",
        { error: error.message },
        "clipboard"
      );
      this.watcher = null;
    }
  }

  stop() {
    this.watcher?.close();
    this.watcher = null;
    for (const timer of this.pendingTimers.values()) clearTimeout(timer);
    this.pendingTimers.clear();
    this.fileOffsets.clear();
  }

  _onChange(sessionsDir, filename) {
    if (!filename || !filename.toLowerCase().endsWith(".jsonl")) return;
    const filePath = path.join(sessionsDir, filename);

    // fs.watch fires multiple events per write burst; coalesce them.
    clearTimeout(this.pendingTimers.get(filePath));
    this.pendingTimers.set(
      filePath,
      setTimeout(() => this._readNewContent(filePath), 150)
    );
  }

  _readNewContent(filePath) {
    this.pendingTimers.delete(filePath);
    let content;
    try {
      content = fs.readFileSync(filePath, "utf8");
    } catch {
      return; // File renamed/removed between the event and this read.
    }

    const previousOffset = this.fileOffsets.get(filePath);
    if (previousOffset === undefined) {
      // First time seeing this file — skip whatever it already contains so
      // a restart doesn't replay old sessions, and only react going forward.
      this.fileOffsets.set(filePath, content.length);
      return;
    }
    if (content.length <= previousOffset) {
      // Truncated/rotated rather than appended to; resync from the current end.
      this.fileOffsets.set(filePath, content.length);
      return;
    }

    const newContent = content.slice(previousOffset);
    this.fileOffsets.set(filePath, content.length);

    for (const line of newContent.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== "event_msg" || entry.payload?.type !== "task_complete") continue;
      const text = String(entry.payload.last_agent_message || "").trim();
      if (!text) continue;
      debugLogger.info("Codex response ready for readback", { textLength: text.length }, "clipboard");
      broadcastToWindows("codex-response-ready", { text });
    }
  }
}

module.exports = new CodexReadbackWatcher();
