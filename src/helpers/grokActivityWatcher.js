const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { IncrementalJsonlReader } = require("./incrementalJsonlReader");
const { UUID } = require("./agentActivity");
const { grokActivity } = require("./grokActivity");

class GrokActivityWatcher {
  constructor(options = {}) {
    this.fs = options.fs || fs;
    this.directory = path.resolve(
      options.directory || path.join(os.homedir(), ".grok", "sessions")
    );
    this.activity = options.activity || grokActivity;
    this.reader = new IncrementalJsonlReader({
      fs: this.fs,
      maxFiles: 32,
      maxLineBytes: 256 * 1024,
    });
    this.delayMs = options.delayMs ?? 150;
    this.watcher = null;
    this.timers = new Map();
    this.running = false;
    this.generation = 0;
    this.startedAt = 0;
  }

  start() {
    if (this.running) return true;
    const generation = ++this.generation;
    this.startedAt = performance.timeOrigin + performance.now();
    this.running = true;
    try {
      this.watcher = this.fs.watch(
        this.directory,
        { recursive: true, persistent: false },
        (_event, filename) => this.onChange(filename, generation)
      );
      this.watcher.on("error", () => {
        if (this.running && generation === this.generation) this.stop();
      });
      this.baselineRecent(generation);
      return true;
    } catch {
      this.stop();
      return false;
    }
  }

  baselineRecent(generation) {
    const recent = [];
    let inspected = 0;
    const projects = this.fs
      .readdirSync(this.directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({
        entry,
        modified: this.fs.statSync(path.join(this.directory, entry.name)).mtimeMs,
      }))
      .sort((a, b) => b.modified - a.modified)
      .slice(0, 512);
    for (const { entry: project } of projects) {
      if (!project.isDirectory()) continue;
      for (const session of this.fs.readdirSync(path.join(this.directory, project.name), {
        withFileTypes: true,
      })) {
        if (++inspected > 1024) break;
        if (!session.isDirectory() || !UUID.test(session.name)) continue;
        const file = path.join(this.directory, project.name, session.name, "updates.jsonl");
        try {
          const stat = this.fs.statSync(file);
          if (stat.birthtimeMs < this.startedAt)
            recent.push({ file, id: session.name, modified: stat.mtimeMs });
        } catch {
          /* Session setup is incomplete. */
        }
      }
      if (inspected > 1024) break;
    }
    recent.sort((a, b) => b.modified - a.modified);
    for (const item of recent.slice(0, 32)) this.readFile(item, generation);
  }

  resolveFile(filename) {
    if (typeof filename !== "string" || filename.length > 1024) return null;
    const parts = filename.split(/[\\/]/);
    if (
      parts.length !== 3 ||
      !parts[0] ||
      [".", ".."].includes(parts[0]) ||
      /[:\x00]/.test(parts[0]) ||
      !UUID.test(parts[1]) ||
      parts[2] !== "updates.jsonl"
    )
      return null;
    const file = path.resolve(this.directory, ...parts);
    const relative = path.relative(this.directory, file);
    if (relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
    return { file, id: parts[1] };
  }

  onChange(filename, generation = this.generation) {
    if (!this.running || generation !== this.generation) return;
    // A new CLI session may write its metadata after its first public update.
    const observed =
      typeof filename === "string"
        ? filename.replace(/(^|[\\/])summary\.json$/, "$1updates.jsonl")
        : filename;
    const resolved = this.resolveFile(observed);
    if (!resolved) return;
    clearTimeout(this.timers.get(resolved.file));
    this.timers.delete(resolved.file);
    while (this.timers.size >= 32) {
      const oldest = this.timers.keys().next().value;
      clearTimeout(this.timers.get(oldest));
      this.timers.delete(oldest);
    }
    const timer = setTimeout(() => {
      this.timers.delete(resolved.file);
      this.readFile(resolved, generation);
    }, this.delayMs);
    timer.unref?.();
    this.timers.set(resolved.file, timer);
  }

  readFile({ file, id }, generation = this.generation) {
    if (!this.running || generation !== this.generation) return;
    let fd;
    try {
      fd = this.fs.openSync(path.join(path.dirname(file), "summary.json"), "r");
      const buffer = Buffer.alloc(65537),
        length = this.fs.readSync(fd, buffer, 0, buffer.length, 0);
      if (length > 65536) return;
      const summary = JSON.parse(buffer.toString("utf8", 0, length));
      if (
        summary.info?.id !== id ||
        typeof summary.info.cwd !== "string" ||
        ![undefined, null, "interactive", "headless"].includes(summary.session_kind) ||
        summary.parent_session_id != null ||
        summary.info.parent_session_id != null
      )
        return;
      const known = this.reader.files.has(file);
      const fromStart = !known && this.fs.statSync(file).birthtimeMs >= this.startedAt;
      const result = this.reader.poll(
        file,
        (line) => {
          if (!this.running || generation !== this.generation) return;
          try {
            this.activity.observe(JSON.parse(line), id, summary.info.cwd);
          } catch {
            /* Invalid display record. */
          }
        },
        { fromStart }
      );
      if (result.hasMore) this.onChange(path.relative(this.directory, file), generation);
    } catch {
      // Incomplete metadata, rotated files and unsupported records are display-only failures.
    } finally {
      if (fd !== undefined) this.fs.closeSync(fd);
    }
  }

  stop() {
    this.running = false;
    this.generation += 1;
    this.watcher?.close();
    this.watcher = null;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.reader.clear();
    this.activity.reset();
  }
}

module.exports = new GrokActivityWatcher();
module.exports.GrokActivityWatcher = GrokActivityWatcher;
