const fs = require("fs");
const os = require("os");
const path = require("path");
const debugLogger = require("./debugLogger");
const { broadcastToWindows } = require("./windowBroadcast");
const { truncateForSpeech } = require("./responseReadback");
const {
  collectAssistantText,
  isSuccessfulTurnEnd,
  assistantEventId,
  cursorEventId,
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
  const normalized = String(relativePath || "")
    .replace(/\\/g, "/")
    .toLowerCase();
  const parts = normalized.split("/");
  // A subagent completion is not the final answer for the selected chat.
  return parts.length === 4 && parts[1] === "agent-transcripts" && parts[3] === `${parts[2]}.jsonl`;
}

class CursorReadbackWatcher {
  constructor() {
    this.watcher = null;
    this.reader = new IncrementalJsonlReader({ maxFiles: 2048 });
    this.pendingTimers = new Map();
    this.startedAt = 0;
  }

  _primeExistingTranscripts(projectsDir) {
    const directories = (dir) => {
      try {
        return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
      } catch {
        return [];
      }
    };
    for (const project of directories(projectsDir)) {
      const transcriptsDir = path.join(projectsDir, project.name, "agent-transcripts");
      for (const session of directories(transcriptsDir)) {
        const file = path.join(transcriptsDir, session.name, `${session.name}.jsonl`);
        if (fs.existsSync(file)) this.reader.poll(file, () => {});
      }
    }
  }

  start() {
    if (process.platform !== "win32" || this.watcher) return;

    const projectsDir = getProjectsDir();
    if (!fs.existsSync(projectsDir)) {
      debugLogger.debug(
        "Cursor readback watcher skipped: no projects dir",
        { projectsDir },
        "clipboard"
      );
      return;
    }

    try {
      this.startedAt = Date.now();
      // Snapshot existing sessions at EOF before any new reply is appended.
      // The shared reader intentionally ignores a file on first observation.
      this._primeExistingTranscripts(projectsDir);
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
    this.startedAt = 0;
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
    let fromStart = false;
    if (this.startedAt && !this.reader.files.has(filePath)) {
      try {
        fromStart = fs.statSync(filePath).birthtimeMs >= this.startedAt;
      } catch {
        return;
      }
    }
    const result = this.reader.poll(
      filePath,
      (line, state) => {
        let entry;
        try {
          entry = JSON.parse(line);
        } catch {
          return;
        }
        if (entry?.role === "user" || entry?.type === "user") {
          state.assistantText = "";
          state.assistantEventId = "";
        }
        const text = collectAssistantText(entry);
        if (text) {
          state.assistantEventId = assistantEventId(entry, path.basename(filePath, ".jsonl"));
          state.assistantText = truncateForSpeech(text).slice(0, 12000);
          state.fullAssistantText = text.length <= 100000 ? text : null;
          state.completionTextTooLong = text.length > 100000;
        }
        if (entry?.type !== "turn_ended") return;
        const spokenText = state.assistantText;
        const fullText = state.fullAssistantText;
        const completionTextTooLong = state.completionTextTooLong;
        const sourceEventId =
          state.assistantEventId ||
          cursorEventId(path.basename(filePath, ".jsonl"), "generation", entry.generation_id);
        state.assistantText = "";
        state.assistantEventId = "";
        state.fullAssistantText = null;
        state.completionTextTooLong = false;
        if (!isSuccessfulTurnEnd(entry) || !spokenText) return;
        debugLogger.info(
          "Cursor response ready for readback",
          { textLength: spokenText.length },
          "clipboard"
        );
        broadcastToWindows("cursor-response-ready", {
          text: spokenText,
          ...(fullText ? { fullText } : {}),
          ...(completionTextTooLong ? { completionTextTooLong: true } : {}),
          ...(sourceEventId ? { sourceEventId } : {}),
          sessionId: path.basename(filePath, ".jsonl"),
          project: path.basename(path.dirname(path.dirname(path.dirname(filePath)))),
        });
      },
      { fromStart }
    );
    if (result.hasMore) {
      this.pendingTimers.set(
        filePath,
        setTimeout(() => this._readNewContent(filePath), 200)
      );
    }
  }
}

module.exports = new CursorReadbackWatcher();
