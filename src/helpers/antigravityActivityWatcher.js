const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { UUID } = require("./agentActivity");
const { antigravityActivity, projectAntigravityStep } = require("./antigravityActivity");

class AntigravityActivityWatcher {
  constructor(options = {}) {
    this.fs = options.fs || fs;
    this.directory =
      options.directory || path.join(os.homedir(), ".gemini", "antigravity", "conversations");
    this.activity = options.activity || antigravityActivity;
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

  candidates() {
    return this.fs
      .readdirSync(this.directory, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() && entry.name.endsWith(".db") && UUID.test(entry.name.slice(0, -3))
      )
      .slice(0, 512)
      .map((entry) => {
        const file = path.join(this.directory, entry.name),
          stat = this.fs.statSync(file);
        return { file, id: entry.name.slice(0, -3), stat };
      })
      .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
      .slice(0, 8);
  }

  start() {
    if (this.running) return true;
    try {
      this.initialFiles = new Set(this.candidates().map((item) => item.file));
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
    for (const file of this.files.keys()) if (!live.has(file)) this.files.delete(file);
    for (const item of candidates) this.readFile(item);
  }

  readFile({ file, id, stat }) {
    let database;
    try {
      const identity = `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
      let wal = "";
      try {
        const value = this.fs.statSync(`${file}-wal`);
        wal = `${value.size}:${value.mtimeMs}`;
      } catch {
        /* No active WAL. */
      }
      const stamp = `${stat.size}:${stat.mtimeMs}:${wal}`;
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
        roots[0].source !== 22 ||
        database.prepare("SELECT count(*) AS count FROM parent_references").get().count !== 0
      )
        return;
      // SQL checks lengths before fetching blobs; payloads and file/row counts stay bounded.
      const rows = database
        .prepare(
          `SELECT idx, step_type, status,
        CASE WHEN length(step_payload) <= 262144 THEN step_payload END AS step_payload,
        CASE WHEN length(render_info) <= 65536 THEN render_info END AS render_info
        FROM steps WHERE step_type IN (15,132) ORDER BY idx DESC LIMIT 32`
        )
        .all()
        .reverse();
      const baseline = previous ? previous.identity !== identity : this.initialFiles.has(file);
      const hashes = new Map();
      for (const row of rows) {
        const hash = createHash("sha256").update(String(row.status));
        for (const key of ["step_payload", "render_info"]) if (row[key]) hash.update(row[key]);
        const fingerprint = hash.digest("hex");
        hashes.set(row.idx, fingerprint);
        if (baseline || previous?.hashes.get(row.idx) === fingerprint) continue;
        const record = projectAntigravityStep(row);
        if (record) this.activity.upsert(id, record);
      }
      this.files.set(file, { identity, stamp, hashes });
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
