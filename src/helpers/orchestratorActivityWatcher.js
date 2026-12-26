const fs = require("node:fs");
const { orchestratorRoot } = require("./relayTarget");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { codexActivity } = require("./codexActivity");
const { claudeActivity } = require("./claudeActivity");
const { antigravityActivity } = require("./antigravityActivity");
const { grokActivity } = require("./grokActivity");
const { TASK_ID, WORKERS, projectWorkerActivity } = require("./orchestratorActivity");

const RECENT_WORKER_MS = 60 * 60 * 1000;

function runLabel(record) {
  const { run_id: id, run_path: location } = record;
  if (
    !/^[a-zA-Z0-9][\w.-]{0,159}$/.test(id || "") ||
    typeof location !== "string" ||
    !path.isAbsolute(location) ||
    path.basename(location) !== id ||
    path.basename(path.dirname(location)) !== ".orchestration"
  )
    return "";
  return id.replace(/-\d{8}T\d{6}Z-[a-f\d]{8}$/, "").replace(/[-_]+/g, " ");
}

// Match helper_team.py's stage contract without accessing a path from a task.
// Only a child result and its team's synthesis can take part in a handoff.
function helperTeam(raw, record) {
  const output = raw.requested_output;
  const { run_path: run, run_id: id } = record;
  if (typeof output !== "string" || !runLabel(record) || path.resolve(run) !== run) return;
  const binding = raw.orchestration_startup;
  if (binding.run_id !== undefined && binding.run_id !== id) return;
  const team = path.basename(path.dirname(output));
  const stage = path.basename(output, ".json");
  if (
    !/^[a-zA-Z0-9][\w-]{0,47}$/.test(team) ||
    !/^(?:synthesis|child-[a-zA-Z0-9][\w-]{0,47})$/.test(stage) ||
    output !== path.join(run, "helper-teams", team, stage + ".json")
  )
    return;
  const digest = (value) => createHash("sha256").update(value).digest("hex").slice(0, 32);
  if (raw.assignment_id !== "team-" + digest(`${id}/${team}/${stage}`)) return;
  const scope = [run, team];
  if (binding.coordinator !== undefined) {
    const { owner, session, generation } = binding.coordinator || {};
    if (
      typeof owner !== "string" || !owner.trim() ||
      typeof session !== "string" || !session.trim() ||
      !Number.isSafeInteger(generation) || generation < 1
    )
      return;
    scope.push(owner, session, generation);
  }
  return {
    teamId: digest(JSON.stringify(scope)),
    teamRole: stage === "synthesis" ? "synthesis" : "child",
  };
}

class OrchestratorActivityWatcher {
  constructor(options = {}) {
    this.fs = options.fs || fs;
    this.root = path.resolve(options.root || orchestratorRoot());
    this.activities = options.activities || {
      codex: codexActivity,
      claude: claudeActivity,
      gemini: antigravityActivity,
      grok: grokActivity,
    };
    this.intervalMs = options.intervalMs || 1500;
    this.now = options.now || Date.now;
    this.seen = new Map();
    this.records = new Map();
    this.artifacts = new Map();
    this.running = false;
  }

  read(file, limit) {
    // Reject redirected descendants as well as oversized/partial writes.
    if (this.fs.realpathSync(file).toLowerCase() !== path.resolve(file).toLowerCase()) return null;
    const fd = this.fs.openSync(file, "r");
    try {
      const stat = this.fs.fstatSync(fd);
      if (!stat.isFile() || stat.size > limit) return null;
      const buffer = Buffer.alloc(limit + 1);
      const length = this.fs.readSync(fd, buffer, 0, buffer.length, 0);
      if (length > limit) return null;
      return buffer.toString("utf8", 0, length);
    } finally {
      this.fs.closeSync(fd);
    }
  }

  candidates() {
    const directory = path.join(this.root, "runs", "tasks");
    const handle = this.fs.opendirSync(directory);
    const recent = [];
    try {
      for (let count = 0, entry; count < 4096 && (entry = handle.readSync()); count++) {
        if (!entry.isDirectory() || !TASK_ID.test(entry.name)) continue;
        const file = path.join(directory, entry.name, "record.json");
        try {
          const stat = this.fs.statSync(file);
          recent.push({
            id: entry.name,
            file,
            modified: stat.mtimeMs,
            signature: this.signature(stat),
          });
        } catch {
          /* Preparing. */
        }
      }
    } finally {
      handle.closeSync();
    }
    return recent.sort((a, b) => b.modified - a.modified).slice(0, 128);
  }

  start() {
    if (this.running) return false;
    this.startedAt = this.now();
    this.running = true;
    this.poll(true);
    this.timer = setInterval(() => this.poll(), this.intervalMs);
    this.timer.unref?.();
    return true;
  }

  poll(baseline = false) {
    if (!this.running) return;
    let candidates;
    try {
      candidates = this.candidates();
    } catch {
      return;
    }
    const updates = [];
    for (const candidate of candidates) {
      try {
        const update = this.readTask(candidate, baseline);
        if (update) updates.push(update);
      } catch {
        /* Producer writes may still be incomplete. */
      }
    }
    // The last published session is auto-selected. Use actual execution order even when
    // a review rewrote an older record or several workers updated during the same poll.
    updates.sort((a, b) => a.lifecycle.updatedAt.localeCompare(b.lifecycle.updatedAt));
    for (const { worker, sessionId, project, entries, lifecycle } of updates) {
      const activity = this.activities[worker];
      if (!activity) continue;
      for (const entry of entries) {
        if (worker === "codex" || worker === "claude")
          activity.upsertWorker(sessionId, entry, project, lifecycle);
        else activity.upsert(sessionId, entry, project, lifecycle);
      }
    }
  }

  signature(stat) {
    return [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
  }

  readTask({ id, file, signature }, baseline) {
    let cached = this.records.get(id);
    if (!cached || cached.signature !== signature) {
      const raw = JSON.parse(this.read(file, 65536));
      const record = raw && {
        job_id: raw.job_id,
        worker: raw.worker,
        created_at: raw.created_at,
        started_at: raw.started_at,
        ended_at: raw.ended_at,
        run_id: raw.run_id,
        run_path: raw.orchestration_startup?.run_path,
        execution_status: raw.execution_status,
        execution_progress_path: raw.execution_progress_path,
        partial_response_path: raw.partial_response_path,
        orchestration_context: {
          execution_requested: raw.orchestration_context?.execution_requested,
        },
      };
      if (record) record.team = helperTeam(raw, record);
      cached = { signature, record };
      this.records.delete(id);
      this.records.set(id, cached);
      while (this.records.size > 256) {
        const oldest = this.records.keys().next().value;
        this.records.delete(oldest);
        this.artifacts.delete(oldest);
      }
    }
    const record = cached.record;
    if (!record || !WORKERS.has(record.worker) || record.job_id !== id) return;
    const work = path.join(this.root, "runtime", "workspaces", "tasks", id);
    const progressFile = path.join(work, "execution-progress.json");
    const answerFile = path.join(work, "partial-response.txt");
    if (
      record.execution_progress_path !== progressFile ||
      record.partial_response_path !== answerFile
    )
      return;
    const created = Date.parse(record.created_at);
    if (!Number.isFinite(created) || created > this.now()) return;
    const previous = this.seen.get(id);
    const identity = `${record.worker}:${created}`;
    if (previous && previous.identity !== identity) return;
    const progressStat = this.fs.statSync(progressFile);
    const answerStat = this.fs.statSync(answerFile);
    const artifactSignature = [
      signature,
      this.signature(progressStat),
      this.signature(answerStat),
    ].join("|");
    if (this.artifacts.get(id) === artifactSignature) return;
    const progressText = this.read(progressFile, 16384);
    const answer = this.read(answerFile, 128 * 1024);
    if (progressText === null || answer === null) return;
    // Progress is atomic, answer is rewritten immediately after it; retry mismatched pairs.
    if (answerStat.mtimeMs < progressStat.mtimeMs) return;
    if (this.read(progressFile, 16384) !== progressText) return;
    const progress = JSON.parse(progressText);
    if (previous && progress.event_count < previous.eventCount) return;
    const now = this.now();
    const started = Date.parse(record.started_at) || created;
    const ended = Date.parse(record.ended_at);
    const elapsed =
      Number.isFinite(progress.elapsed_s) && progress.elapsed_s >= 0
        ? progress.elapsed_s * 1000
        : 0;
    const observed = Number.isFinite(ended) ? ended : Math.min(now, started + elapsed);
    if (started < created || started > now || observed < started || observed > now) return;
    const updatedAt = new Date(observed).toISOString();
    const projected = projectWorkerActivity(record, progress, answer, id, updatedAt);
    if (!projected) return;
    const status = projected.entries[0].status;
    if (previous && previous.status !== "in_progress" && status === "in_progress") return;
    this.artifacts.set(id, artifactSignature);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(projected.entries.map(({ timestamp: _time, ...entry }) => entry)))
      .update(JSON.stringify(record.team || null))
      .digest("hex");
    const restored = baseline || (!previous && created < this.startedAt);
    const answerFingerprint = createHash("sha256").update(answer).digest("hex");
    const baselineAnswer = restored ? answerFingerprint : previous?.baselineAnswer;
    this.seen.delete(id);
    this.seen.set(id, {
      fingerprint,
      identity,
      status,
      eventCount: progress.event_count,
      baselineAnswer: baselineAnswer === answerFingerprint ? baselineAnswer : undefined,
    });
    while (this.seen.size > 512) this.seen.delete(this.seen.keys().next().value);
    if (previous?.fingerprint === fingerprint) return;
    const label = runLabel(record);
    if (restored && (!label || now - observed > RECENT_WORKER_MS)) return;
    if (label) projected.project += ` · ${label}`;
    // Repopulate only run-bound status. A past answer must never be replayed on attachment.
    if (baselineAnswer === answerFingerprint) projected.entries = projected.entries.slice(0, 1);
    projected.lifecycle = {
      id,
      provider: record.worker,
      ...record.team,
      status,
      startedAt: new Date(started).toISOString(),
      updatedAt,
      restored,
    };
    return projected;
  }

  stop() {
    this.running = false;
    clearInterval(this.timer);
    this.timer = null;
    this.seen.clear();
    this.records.clear();
    this.artifacts.clear();
  }
}

module.exports = new OrchestratorActivityWatcher();
module.exports.OrchestratorActivityWatcher = OrchestratorActivityWatcher;
