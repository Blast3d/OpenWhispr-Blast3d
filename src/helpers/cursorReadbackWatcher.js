const fs = require("fs");
const os = require("os");
const path = require("path");
const debugLogger = require("./debugLogger");
const { broadcastToWindows } = require("./windowBroadcast");
const { truncateForSpeech } = require("./responseReadback");
const {
  collectAssistantText,
  isSuccessfulTurnEnd,
} = require("./cursorTranscript");
const { IncrementalJsonlReader } = require("./incrementalJsonlReader");

// Cursor writes every agent chat to JSONL under
// ~/.cursor/projects/<project>/agent-transcripts/<id>/<id>.jsonl and appends
// `{ "type": "turn_ended", "status": "success" }` when a turn finishes.
// Watching that is the same event-driven pattern as Codex's session
// transcripts — it does not depend on Cursor loading a stop hook.

function getProjectsDir() {
  return path.join(os.homedir(), ".cursor", "projects");
}

function isTranscriptFile(relativePath) {
  const normalized = String(relativePath || "").replace(/\\/g, "/").toLowerCase();
  return normalized.includes("agent-transcripts/") && normalized.endsWith(".jsonl");
}

class CursorReadbackWatcher {
  constructor() {
    this.watcher = null;
    this.reader = new IncrementalJsonlReader();
    this.pendingTimers = new Map();
  }

  start() {
    if (process.platform !== "win32" || this.watcher) return;

    const projectsDir = getProjectsDir();
    if (!fs.existsSync(projectsDir)) {
      debugLogger.debug("Cursor readback watcher skipped: no projects dir", { projectsDir }, "clipboard");
      return;
    }

    try {
      this.watcher = fs.watch(
        projectsDir,
        { recursive: true, persistent: false },
        (_eventType, filename) => this._onChange(projectsDir, filename)
      );
      this.watcher.on("error", (error) => {
        debugLogger.warn("Cursor readback watcher error", { error: error.message }, "clipboard");
      });
      debugLogger.info("Cursor readback watcher started", { projectsDir }, "clipboard");
    } catch (error) {
      debugLogger.warn(
        "Cursor readback watcher unavailable (recursive fs.watch unsupported)",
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
    this.reader.clear();
  }

  _onChange(projectsDir, filename) {
    if (!isTranscriptFile(filename)) return;
    const filePath = path.join(projectsDir, filename);

    clearTimeout(this.pendingTimers.get(filePath));
    this.pendingTimers.delete(filePath);
    if (this.pendingTimers.size >= this.reader.maxFiles) {
      const oldest = this.pendingTimers.keys().next().value;
      clearTimeout(this.pendingTimers.get(oldest));
      this.pendingTimers.delete(oldest);
    }
    this.pendingTimers.set(
      filePath,
      setTimeout(() => this._readNewContent(filePath), 200)
    );
  }

  _readNewContent(filePath) {
    this.pendingTimers.delete(filePath);
    const result = this.reader.poll(filePath, (line, state) => {
      let entry;
      try { entry = JSON.parse(line); } catch { return; }
      if (entry?.role === "user" || entry?.type === "user") state.assistantText = "";
      const text = collectAssistantText(entry);
      if (text) state.assistantText = truncateForSpeech(text).slice(0, 12000);
      if (entry?.type !== "turn_ended") return;
      const spokenText = state.assistantText;
      state.assistantText = "";
      if (!isSuccessfulTurnEnd(entry) || !spokenText) return;
      debugLogger.info("Cursor response ready for readback", { textLength: spokenText.length }, "clipboard");
      broadcastToWindows("cursor-response-ready", {
        text: spokenText,
        sessionId: path.basename(filePath, ".jsonl"),
        project: path.basename(path.dirname(path.dirname(path.dirname(filePath)))),
      });
    });
    if (result.hasMore) {
      this.pendingTimers.set(filePath, setTimeout(() => this._readNewContent(filePath), 200));
    }
  }
}

module.exports = new CursorReadbackWatcher();
