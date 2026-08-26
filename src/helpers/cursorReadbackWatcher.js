const fs = require("fs");
const os = require("os");
const path = require("path");
const debugLogger = require("./debugLogger");
const { broadcastToWindows } = require("./windowBroadcast");
const { truncateForSpeech } = require("./responseReadback");
const {
  extractFinalAssistantTextFromContent,
  newContentHasSuccessfulTurnEnd,
} = require("./cursorTranscript");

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
    this.fileOffsets = new Map();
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
    this.fileOffsets.clear();
  }

  _onChange(projectsDir, filename) {
    if (!isTranscriptFile(filename)) return;
    const filePath = path.join(projectsDir, filename);

    clearTimeout(this.pendingTimers.get(filePath));
    this.pendingTimers.set(
      filePath,
      setTimeout(() => this._readNewContent(filePath), 200)
    );
  }

  _readNewContent(filePath) {
    this.pendingTimers.delete(filePath);
    let content;
    try {
      content = fs.readFileSync(filePath, "utf8");
    } catch {
      return;
    }

    const previousOffset = this.fileOffsets.get(filePath);
    if (previousOffset === undefined) {
      this.fileOffsets.set(filePath, content.length);
      return;
    }
    if (content.length <= previousOffset) {
      this.fileOffsets.set(filePath, content.length);
      return;
    }

    const newContent = content.slice(previousOffset);
    this.fileOffsets.set(filePath, content.length);
    if (!newContentHasSuccessfulTurnEnd(newContent)) return;

    const text = extractFinalAssistantTextFromContent(content);
    if (!text) return;
    const spokenText = truncateForSpeech(text);
    if (!spokenText) return;
    debugLogger.info("Cursor response ready for readback", { textLength: spokenText.length }, "clipboard");
    broadcastToWindows("cursor-response-ready", { text: spokenText });
  }
}

module.exports = new CursorReadbackWatcher();
