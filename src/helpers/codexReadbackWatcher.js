const fs = require("fs");
const os = require("os");
const path = require("path");
const debugLogger = require("./debugLogger");
const { broadcastToWindows } = require("./windowBroadcast");
const { truncateForSpeech } = require("./responseReadback");
const { shouldSpeakCodexMessage } = require("./codexReadbackFilter");

// Codex CLI (the engine behind VS Code's "Codex" chat panel) writes every
// session to a JSONL rollout file under ~/.codex/sessions/**, and appends a
// `task_complete` event with the exact final answer (`last_agent_message`)
// the instant a turn finishes - no "is it done yet" guessing required. This
// watches that directory and broadcasts the text the same way the Claude
// Code Stop hook does, instead of scraping the VS Code accessibility tree
// (which never reliably found Codex's own "done" signal).
//
// Codex sessions from any project show up here, not just ones OpenWhispr
// dispatched - same tradeoff as the Claude Code hook readback.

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
    // The watcher must never announce a response that finished before
    // OpenWhispr started.  Establish a baseline on its first event rather
    // than inspecting the existing transcript tail.  Later events will read
    // only content appended during this OpenWhispr session.
    if (previousOffset === undefined) {
      this.fileOffsets.set(filePath, content.length);
      return;
    }
    const readFrom = previousOffset;
    if (content.length <= readFrom) {
      // Truncated/rotated rather than appended to; resync from the current end.
      this.fileOffsets.set(filePath, content.length);
      return;
    }

    const newContent = content.slice(readFrom);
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
      // Not every session under ~/.codex/sessions is a conversation: Codex's
      // command-approval evaluator emits final "answers" that are raw JSON
      // policy decisions, one per approved command. Reading those aloud is
      // where the repeated "risk level low" punctuation chatter came from.
      if (!shouldSpeakCodexMessage(text)) {
        debugLogger.debug(
          "Codex response skipped as machine output",
          { textLength: text.length, preview: text.slice(0, 60) },
          "clipboard"
        );
        continue;
      }
      const spokenText = truncateForSpeech(text);
      if (!spokenText) continue;
      debugLogger.info("Codex response ready for readback", { textLength: spokenText.length }, "clipboard");
      broadcastToWindows("codex-response-ready", { text: spokenText });
    }
  }
}

module.exports = new CodexReadbackWatcher();

