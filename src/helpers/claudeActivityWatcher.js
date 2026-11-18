const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { IncrementalJsonlReader } = require("./incrementalJsonlReader");
const { claudeActivity } = require("./claudeActivity");
const { claudeAcknowledgment } = require("./acknowledgmentReadback");

const SESSION_FILE = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}\.jsonl$/i;

class ClaudeActivityWatcher {
  constructor(options = {}) {
    this.fs = options.fs || fs;
    this.activity = options.activity || claudeActivity;
    this.sessionsDir = path.resolve(
      options.sessionsDir || path.join(os.homedir(), ".claude", "projects")
    );
    this.platform = options.platform || process.platform;
    this.reader = options.reader || new IncrementalJsonlReader({ fs: this.fs, maxFiles: 2048 });
    this.delayMs = options.delayMs ?? 150;
    this.onError = options.onError || (() => {});
    this.onAcknowledgment =
      options.onAcknowledgment ||
      ((payload) =>
        require("./windowBroadcast").broadcastToWindows("claude-code-response-ready", payload));
    this.watcher = null;
    this.pendingTimers = new Map();
    this.running = false;
    this.generation = 0;
    this.stopped = true;
    this.retryTimer = null;
    this.retryDelayMs = 5000;
  }

  report(error) {
    try {
      this.onError(error);
    } catch {
      // A display error handler cannot affect the source agent or app shutdown.
    }
  }

  start() {
    if (this.running) return true;
    if (this.platform !== "win32") return false;
    this.stopped = false;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    try {
      if (!this.fs.existsSync(this.sessionsDir)) {
        this.scheduleStartRetry();
        return false;
      }
      const generation = ++this.generation;
      this.running = true;
      this.watcher = this.fs.watch(
        this.sessionsDir,
        { recursive: true, persistent: false },
        (_event, filename) => this.onChange(filename, generation)
      );
      this.watcher.on("error", (error) => {
        if (generation !== this.generation || !this.running) return;
        this.report(error);
        this.closeWatcher();
        this.scheduleStartRetry();
      });
      this.retryDelayMs = 5000;
      // Resume retained offsets after an outage without scanning old conversations.
      for (const file of this.reader.files.keys())
        this.onChange(path.relative(this.sessionsDir, file), generation);
      return true;
    } catch (error) {
      this.report(error);
      this.closeWatcher();
      this.scheduleStartRetry();
      return false;
    }
  }

  scheduleStartRetry() {
    if (this.stopped || this.retryTimer) return;
    const delayMs = this.retryDelayMs;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.stopped) this.start();
    }, delayMs);
    this.retryTimer.unref?.();
    this.retryDelayMs = Math.min(delayMs * 2, 60000);
  }

  closeWatcher() {
    this.running = false;
    this.generation += 1;
    const watcher = this.watcher;
    this.watcher = null;
    try {
      watcher?.close();
    } catch (error) {
      this.report(error);
    }
    for (const timer of this.pendingTimers.values()) clearTimeout(timer);
    this.pendingTimers.clear();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.retryDelayMs = 5000;
    this.closeWatcher();
    this.reader.clear();
    try {
      this.activity.reset();
    } catch (error) {
      this.report(error);
    }
  }

  resolveFile(filename) {
    if (typeof filename !== "string" || filename.length > 1024) return null;
    const parts = filename.split(/[\\/]/);
    if (
      parts.length !== 2 ||
      !parts[0] ||
      parts[0] === "." ||
      parts[0] === ".." ||
      /[:\x00]/.test(parts[0]) ||
      !SESSION_FILE.test(parts[1])
    )
      return null;
    const file = path.resolve(this.sessionsDir, parts[0], parts[1]);
    const relative = path.relative(this.sessionsDir, file);
    if (relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
    return { file, sessionId: parts[1].slice(0, -6) };
  }

  onChange(filename, generation = this.generation) {
    if (!this.running || generation !== this.generation) return;
    if (filename == null) {
      for (const file of this.reader.files.keys())
        this.onChange(path.relative(this.sessionsDir, file), generation);
      return;
    }
    const resolved = this.resolveFile(filename);
    if (!resolved) return;
    this.schedule(resolved, generation);
  }

  schedule(resolved, generation) {
    const { file } = resolved;
    clearTimeout(this.pendingTimers.get(file));
    this.pendingTimers.delete(file);
    while (this.pendingTimers.size >= this.reader.maxFiles) {
      const oldest = this.pendingTimers.keys().next().value;
      clearTimeout(this.pendingTimers.get(oldest));
      this.pendingTimers.delete(oldest);
    }
    const timer = setTimeout(() => {
      if (this.pendingTimers.get(file) !== timer) return;
      this.pendingTimers.delete(file);
      this.readFile(resolved, generation);
    }, this.delayMs);
    timer.unref?.();
    this.pendingTimers.set(file, timer);
  }

  readFile(resolved, generation = this.generation) {
    if (!this.running || generation !== this.generation) return;
    const previousState = this.reader.files.get(resolved.file);
    let currentState;
    try {
      const result = this.reader.poll(resolved.file, (line, state) => {
        if (!this.running || generation !== this.generation) return;
        currentState = state;
        let entry;
        try {
          entry = JSON.parse(line);
        } catch {
          return;
        }
        try {
          this.activity.observe(entry, resolved.sessionId);
        } catch (error) {
          this.report(error);
        }
        try {
          const acknowledgment = claudeAcknowledgment(entry, state, resolved.sessionId);
          if (acknowledgment) this.onAcknowledgment(acknowledgment);
        } catch (error) {
          this.report(error);
        }
      });
      currentState ||= result.state;
      // A replaced/truncated file starts a fresh EOF baseline. A later result
      // must not acquire a tool call retained from the previous file lifetime.
      if (currentState !== previousState) this.activity.discardPendingSession?.(resolved.sessionId);
      if (result.hasMore && this.running && generation === this.generation)
        this.schedule(resolved, generation);
    } catch (error) {
      this.report(error);
    }
  }
}

const claudeActivityWatcher = new ClaudeActivityWatcher();
module.exports = claudeActivityWatcher;
module.exports.ClaudeActivityWatcher = ClaudeActivityWatcher;
module.exports.claudeActivityWatcher = claudeActivityWatcher;
