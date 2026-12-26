const { EventEmitter } = require("node:events");
const { createHash } = require("node:crypto");
const path = require("node:path");
const { cleanText } = require("./codexActivity");

const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

// AG and Grok stream updates to existing records; retain a stable display row per record.
class AgentActivity extends EventEmitter {
  constructor(name) {
    super();
    this.name = name;
    this.sequence = 0;
    this.sessions = new Map();
    this.seen = new Map();
    this.selectedSessionId = null;
    this.autoSelect = true;
  }

  snapshot() {
    let budget = 120000;
    const entries = [...(this.sessions.get(this.selectedSessionId)?.entries.values() || [])];
    const bounded = [];
    for (const entry of entries.reverse()) {
      if (entry.text.length > budget) break;
      bounded.push({ ...entry });
      budget -= entry.text.length;
    }
    return {
      sequence: this.sequence,
      entries: bounded.reverse(),
      sessions: [...this.sessions.values()].reverse().map(({ entries: _entries, ...session }) => ({
        ...session,
        ...(session.worker && { worker: { ...session.worker } }),
      })),
      selectedSessionId: this.selectedSessionId,
      autoSelect: this.autoSelect,
    };
  }

  publish() {
    this.sequence += 1;
    this.emit("changed", this.snapshot());
  }

  upsert(sessionId, record, project = "", worker) {
    if (
      !UUID.test(sessionId || "") ||
      !record ||
      typeof record.id !== "string" ||
      record.id.length > 256 ||
      !["commentary", "final", "tool"].includes(record.kind)
    )
      return false;
    const text = cleanText(record.text, record.kind === "tool" ? 2000 : 12000);
    if (!text) return false;
    const toolName = cleanText(record.toolName, 160);
    const status = [
      "pending",
      "started",
      "in_progress",
      "finished",
      "failed",
      "completed",
    ].includes(record.status)
      ? record.status
      : "";
    const key = `${sessionId}:${record.id}`;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([text, toolName, status, worker?.teamId, worker?.teamRole]))
      .digest("hex");
    if (this.seen.get(key) === fingerprint) return false;
    this.seen.delete(key);
    this.seen.set(key, fingerprint);
    while (this.seen.size > 1024) this.seen.delete(this.seen.keys().next().value);
    const timestamp = Number.isFinite(Date.parse(record.timestamp))
      ? record.timestamp
      : new Date().toISOString();
    let session = this.sessions.get(sessionId);
    const location = cleanText(project, 512);
    if (!session)
      session = {
        id: sessionId,
        label: `${this.name} · ${path.win32.basename(location) || "session"} · ${sessionId.slice(0, 8)}`,
        project: location,
        entries: new Map(),
      };
    session.updatedAt = timestamp;
    if (worker) session.worker = worker;
    session.entries.set(record.id, {
      id: createHash("sha256").update(key).digest("hex").slice(0, 24),
      sessionId,
      kind: record.kind,
      text,
      toolName,
      status,
      timestamp,
    });
    while (session.entries.size > 80) session.entries.delete(session.entries.keys().next().value);
    this.sessions.delete(sessionId);
    this.sessions.set(sessionId, session);
    const selected = this.sessions.get(this.selectedSessionId);
    if (this.autoSelect && (!worker?.restored || !selected || Date.parse(timestamp) >= Date.parse(selected.updatedAt)))
      this.selectedSessionId = sessionId;
    while (this.sessions.size > 8) {
      const oldest = [...this.sessions.keys()].find((id) => id !== this.selectedSessionId);
      this.sessions.delete(oldest);
    }
    this.publish();
    return true;
  }

  selectSession(id) {
    if (id !== null && !this.sessions.has(id)) return false;
    this.autoSelect = id === null;
    this.selectedSessionId = id === null ? [...this.sessions.keys()].at(-1) || null : id;
    this.publish();
    return true;
  }

  clear() {
    this.sessions.get(this.selectedSessionId)?.entries.clear();
    this.publish();
  }

  reset() {
    this.sessions.clear();
    this.seen.clear();
    this.selectedSessionId = null;
    this.autoSelect = true;
    this.publish();
  }
}

module.exports = { AgentActivity, UUID };
