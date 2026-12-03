const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const debugLogger = require("./debugLogger");
const { truncateForSpeech } = require("./responseReadback");
const { UUID } = require("./agentActivity");
const {
  antigravityActivity,
  projectAntigravityStep,
  toolTimestamp,
} = require("./antigravityActivity");

class AntigravityActivityWatcher {
  constructor(options = {}) {
    this.fs = options.fs || fs;
    this.directory =
      options.directory || path.join(os.homedir(), ".gemini", "antigravity", "conversations");
    this.activity = options.activity || antigravityActivity;
    this.onResponse =
      options.onResponse ||
      ((payload) => {
        if (!process.versions?.electron) return;
        require("./windowBroadcast").broadcastToWindows("antigravity-response-ready", payload);
      });
    this.openDatabase =
      options.openDatabase ||
      ((file) => {
        const Database = require("better-sqlite3");
        return new Database(file, { readonly: true, fileMustExist: true, timeout: 25 });
      });
    this.intervalMs = options.intervalMs ?? 750;
    this.files = new Map();
    this.initialFiles = new Set();
    this.timer = null;
    this.running = false;
  }

  databaseEntries() {
    return this.fs
      .readdirSync(this.directory, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() && entry.name.endsWith(".db") && UUID.test(entry.name.slice(0, -3))
      );
  }

  candidates() {
    return this.databaseEntries()
      .flatMap((entry) => {
        const file = path.join(this.directory, entry.name);
        let stat;
        try {
          stat = this.fs.statSync(file, { throwIfNoEntry: false });
        } catch {
          return [];
        }
        if (!stat) return [];
        let wal;
        try {
          wal = this.fs.statSync(`${file}-wal`);
        } catch {
          /* No active WAL. */
        }
        const modified = Math.max(stat.mtimeMs, wal?.mtimeMs || 0);
        return { file, id: entry.name.slice(0, -3), stat, wal, modified };
      })
      .sort((a, b) => b.modified - a.modified)
      .slice(0, 8)
      .reverse();
  }

  start() {
    if (this.running) return true;
    try {
      this.initialFiles = new Set(
        this.databaseEntries().map((item) => path.join(this.directory, item.name))
      );
    } catch {
      return false;
    }
    this.running = true;
    this.poll();
    this.timer = setInterval(() => this.poll(), this.intervalMs);
    this.timer.unref?.();
    return true;
  }

  poll() {
    if (!this.running) return;
    let candidates;
    try {
      candidates = this.candidates();
    } catch {
      return;
    }
    const live = new Set(candidates.map((item) => item.file));
    for (const file of this.files.keys()) {
      if (live.has(file)) continue;
      this.files.delete(file);
      this.initialFiles.add(file);
    }
    for (const item of candidates) this.readFile(item);
  }

  readFile({ file, id, stat, wal }) {
    let database;
    try {
      const identity = `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
      const stamp = `${stat.size}:${stat.mtimeMs}:${wal?.size || 0}:${wal?.mtimeMs || 0}`;
      const previous = this.files.get(file);
      if (previous?.identity === identity && previous.stamp === stamp) return;
      database = this.openDatabase(file);
      database.exec("BEGIN");
      const roots = database
        .prepare("SELECT cascade_id, source FROM trajectory_meta LIMIT 2")
        .all();
      if (
        roots.length !== 1 ||
        roots[0].cascade_id !== id ||
        // Accept both Antigravity Desktop (1) and Antigravity in VS Code (22) root trajectories.
        ![1, 22].includes(roots[0].source) ||
        database.prepare("SELECT count(*) AS count FROM parent_references").get().count !== 0
      ) {
        this.files.set(file, {
          identity,
          stamp,
          hashes: new Map(),
          spokenSteps: new Set(),
          ignored: true,
        });
        this.initialFiles.delete(file);
        return;
      }
      // SQL checks lengths before fetching blobs; payloads and file/row counts stay bounded.
      const rows = database
        .prepare(
          `SELECT idx, step_type, status, render_info IS NULL AS render_info_missing,
        CASE WHEN length(step_payload) <= 262144 THEN step_payload END AS step_payload,
        CASE WHEN length(render_info) <= 65536 THEN render_info END AS render_info
        FROM steps WHERE step_type IN (15,132) ORDER BY idx DESC LIMIT 32`
        )
        .all()
        .reverse();
      const baseline = previous ? previous.identity !== identity : this.initialFiles.has(file);
      const hashes = new Map();
      const spokenSteps =
        baseline || !previous?.spokenSteps ? new Set() : new Set(previous.spokenSteps);
      for (const row of rows) {
        const hash = createHash("sha256").update(`${row.status}:${row.render_info_missing}`);
        for (const key of ["step_payload", "render_info"]) if (row[key]) hash.update(row[key]);
        const fingerprint = hash.digest("hex");
        hashes.set(row.idx, fingerprint);
        if (baseline) {
          if (row.step_type === 15 && row.status === 3) spokenSteps.add(row.idx);
          if (!previous && row.step_type === 132) {
            const when = toolTimestamp(row);
            const age = Date.now() - when;
            if (when && age >= 0 && age < 15 * 60 * 1000) {
              const record = projectAntigravityStep(row);
              if (record)
                this.activity.upsert(id, { ...record, timestamp: new Date(when).toISOString() });
            }
          }
          continue;
        }
        if (previous?.hashes.get(row.idx) === fingerprint) continue;
        const record = projectAntigravityStep(row);
        if (!record) continue;
        this.activity.upsert(id, record);
        if (record.kind === "final" && !spokenSteps.has(row.idx)) {
          spokenSteps.add(row.idx);
          const spokenText = truncateForSpeech(record.text);
          if (spokenText) {
            debugLogger.info(
              "Antigravity response ready for readback",
              { sessionId: id, stepIdx: row.idx, textLength: spokenText.length },
              "clipboard"
            );
            this.onResponse({
              text: spokenText,
              ...(record.text.length <= 100000
                ? { fullText: record.text }
                : { completionTextTooLong: true }),
              sourceEventId: `antigravity:${id}:step.${row.idx}`,
              sessionId: id,
            });
          }
        }
      }
      this.files.set(file, { identity, stamp, hashes, spokenSteps });
      this.initialFiles.delete(file);
    } catch {
      // Busy, missing, or changed schemas are retried on the next poll, without touching the producer.
    } finally {
      if (database) {
        try {
          database.exec("ROLLBACK");
        } catch {
          /* A failed BEGIN has no transaction. */
        }
        try {
          database.close();
        } catch {
          /* Display cleanup must not affect the producer. */
        }
      }
    }
  }

  stop() {
    this.running = false;
    clearInterval(this.timer);
    this.timer = null;
    this.files.clear();
    this.initialFiles.clear();
    this.activity.reset();
  }
}

module.exports = new AntigravityActivityWatcher();
module.exports.AntigravityActivityWatcher = AntigravityActivityWatcher;
