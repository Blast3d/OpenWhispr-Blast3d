const { EventEmitter } = require("node:events");
const { createHash } = require("node:crypto");
const path = require("node:path");

const MAX_ENTRIES = 200;
const MAX_SESSIONS = 8;
const MAX_TEXT = 2000;
// Replies are read whole; tool output stays short because every snapshot resends it.
const MAX_MESSAGE_TEXT = 12000;
const MAX_SNAPSHOT_TEXT = 120000;
const MAX_PENDING_CALLS = 64;
const MAX_SEEN = 512;
const TERMINAL_TOOLS = new Set([
  "exec",
  "functions.exec",
  "exec_command",
  "functions.exec_command",
  "write_stdin",
  "functions.write_stdin",
]);

function boundedId(value) {
  return typeof value === "string" && /^[\w.-]{1,128}$/.test(value) ? value : null;
}

function publicOwner(metadata, entry) {
  if (!metadata || !boundedId(metadata.id)) return false;
  if (!["vscode", "cli"].includes(metadata.source)) return false;
  if (metadata.thread_source != null && metadata.thread_source !== "user") return false;
  if (metadata.parent_thread_id != null) return false;
  if (metadata.timestamp != null) {
    const created = Date.parse(metadata.timestamp);
    const observed = Date.parse(entry.timestamp);
    if (!Number.isFinite(created) || !Number.isFinite(observed) || observed < created) return false;
  }
  return true;
}

function cleanText(value, limit = MAX_TEXT) {
  if (typeof value !== "string") return "";
  const text = value
    .slice(0, 64 * 1024)
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .split(/\r?\n/)
    .map((line) => {
      if (
        /(?:authorization\s*:|(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|client[_-]?secret)\s*[:=])/i.test(
          line
        )
      )
        return "[Sensitive value omitted]";
      return line
        .replace(
          /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
          "[Sensitive value omitted]"
        )
        .replace(/(?:data:[\w/+.-]+;base64,)?[A-Za-z0-9+/=_-]{300,}/g, "[Binary content omitted]");
    })
    .join("\n")
    .trim();
  return text.length > limit ? `${text.slice(0, limit - 12)}\n[truncated]` : text;
}

// Only extract known display text, never serialize arbitrary tool objects.
function readableOutput(value, depth = 0) {
  if (depth > 6 || value == null) return "";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      if (trimmed.length > 64 * 1024) return "";
      try {
        return readableOutput(JSON.parse(trimmed), depth + 1);
      } catch {
        return "";
      }
    }
    return cleanText(value);
  }
  if (Array.isArray(value)) {
    return cleanText(
      value
        .slice(0, 32)
        .map((block) => {
          if (!block || typeof block !== "object") return "";
          if (["text", "input_text", "output_text"].includes(block.type))
            return readableOutput(block.text, depth + 1);
          if (block.status === "fulfilled" && block.value && typeof block.value === "object")
            return readableOutput(block.value, depth + 1);
          return "";
        })
        .filter(Boolean)
        .join("\n")
    );
  }
  if (typeof value === "object") {
    if (typeof value.stdout === "string") return readableOutput(value.stdout, depth + 1);
    if (typeof value.output === "string" || Array.isArray(value.output))
      return readableOutput(value.output, depth + 1);
    if (Array.isArray(value.content)) return readableOutput(value.content, depth + 1);
    // Promise.allSettled tool receipts use a single known result envelope.
    if (value.status === "fulfilled" && value.value && typeof value.value === "object")
      return readableOutput(value.value, depth + 1);
  }
  return "";
}

function messageKind(payload) {
  if (payload.role !== "assistant") return null;
  if (payload.channel != null && !["commentary", "final", "final_answer"].includes(payload.channel))
    return null;
  if (payload.phase != null && !["commentary", "final", "final_answer"].includes(payload.phase))
    return null;
  const channel = payload.channel || payload.phase;
  if (!channel) return null;
  if (
    payload.channel &&
    payload.phase &&
    (payload.channel === "commentary") !== (payload.phase === "commentary")
  )
    return null;
  return channel === "commentary" ? "commentary" : "final";
}

function publicToolChannel(payload) {
  return (
    (payload.channel == null || payload.channel === "commentary") &&
    (payload.phase == null || payload.phase === "commentary")
  );
}

class CodexActivity extends EventEmitter {
  constructor() {
    super();
    this.sequence = 0;
    this.entries = [];
    this.sessions = new Map();
    this.pendingCalls = new Map();
    this.seen = new Set();
    this.workerEntries = new Map();
    this.workerSeen = new Map();
    this.selectedSessionId = null;
    this.autoSelect = true;
  }

  snapshot() {
    // Every change resends the snapshot: the newest long replies keep their full text until
    // MAX_SNAPSHOT_TEXT characters are spent, and older ones fall back to the tool-output cap.
    let budget = MAX_SNAPSHOT_TEXT;
    const selectedEntries = this.workerEntries.get(this.selectedSessionId);
    const entries = (selectedEntries ? [...selectedEntries.values()] : this.entries).map(
      (entry) => ({ ...entry })
    );
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index];
      if (entry.text.length <= MAX_TEXT) continue;
      if (entry.text.length <= budget) budget -= entry.text.length;
      else entry.text = `${entry.text.slice(0, MAX_TEXT - 12)}\n[truncated]`;
    }
    return {
      sequence: this.sequence,
      entries,
      sessions: [...this.sessions.values()].reverse().map((session) => ({
        ...session,
        ...(session.worker && { worker: { ...session.worker } }),
      })),
      selectedSessionId: this.selectedSessionId,
      autoSelect: this.autoSelect,
    };
  }

  selectSession(id) {
    if (id !== null && (!boundedId(id) || !this.sessions.has(id))) return false;
    const selected = id === null ? [...this.sessions.keys()].at(-1) || null : id;
    const changed = this.selectedSessionId !== selected || this.autoSelect !== (id === null);
    if (!changed) return true;
    this.autoSelect = id === null;
    this.selectedSessionId = selected;
    this.entries = [];
    this.publish();
    return true;
  }

  clear() {
    this.entries = [];
    this.workerEntries.get(this.selectedSessionId)?.clear();
    this.publish();
  }

  reset() {
    this.entries = [];
    this.sessions.clear();
    this.pendingCalls.clear();
    this.seen.clear();
    this.workerEntries.clear();
    this.workerSeen.clear();
    this.selectedSessionId = null;
    this.autoSelect = true;
    this.publish();
  }

  publish() {
    this.sequence += 1;
    this.emit("changed", this.snapshot());
  }

  upsertWorker(sessionId, record, project = "", worker) {
    if (
      !/^orchestrator\.[a-f\d]{32}$/.test(sessionId || "") ||
      !["worker-status", "worker-answer"].includes(record?.id) ||
      !["commentary", "final"].includes(record.kind) ||
      !["in_progress", "finished", "failed"].includes(record.status) ||
      !Number.isFinite(Date.parse(record.timestamp))
    )
      return false;
    const text = cleanText(record.text, MAX_MESSAGE_TEXT);
    if (!text) return false;
    const key = `${sessionId}:${record.id}`;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([text, record.kind, record.status, worker?.teamId, worker?.teamRole]))
      .digest("hex");
    if (this.workerSeen.get(key) === fingerprint) return false;
    this.workerSeen.delete(key);
    this.workerSeen.set(key, fingerprint);
    while (this.workerSeen.size > MAX_SEEN)
      this.workerSeen.delete(this.workerSeen.keys().next().value);
    const location = cleanText(project, 512);
    this.sessions.delete(sessionId);
    this.sessions.set(sessionId, {
      id: sessionId,
      label: `Codex · ${location}`,
      project: location,
      updatedAt: record.timestamp,
      ...(worker && { worker }),
    });
    const entries = this.workerEntries.get(sessionId) || new Map();
    entries.set(record.id, {
      id: createHash("sha256").update(key).digest("hex").slice(0, 24),
      sessionId,
      kind: record.kind,
      text,
      status: record.status,
      timestamp: record.timestamp,
    });
    this.workerEntries.set(sessionId, entries);
    this.trimSessions();
    const selected = this.sessions.get(this.selectedSessionId);
    if (this.autoSelect && this.selectedSessionId !== sessionId &&
        (!worker?.restored || !selected || Date.parse(record.timestamp) >= Date.parse(selected.updatedAt))) {
      this.selectedSessionId = sessionId;
      this.entries = [];
    }
    this.publish();
    return true;
  }

  trimSessions() {
    while (this.sessions.size > MAX_SESSIONS) {
      const oldest = [...this.sessions.keys()].find(
        (id) => this.autoSelect || id !== this.selectedSessionId
      );
      this.sessions.delete(oldest);
      this.workerEntries.delete(oldest);
      for (const [key, call] of this.pendingCalls) {
        if (call.sessionId === oldest) this.pendingCalls.delete(key);
      }
    }
  }

  observe(entry, metadata) {
    if (!entry || entry.type !== "response_item" || !publicOwner(metadata, entry)) return false;
    const payload = entry.payload;
    if (!payload || typeof payload !== "object") return false;
    const sessionId = metadata.id;
    let projected;
    let identity;
    if (payload.type === "message") {
      const kind = messageKind(payload);
      if (!kind || !Array.isArray(payload.content)) return false;
      const text = cleanText(
        payload.content
          .slice(0, 32)
          .filter((part) => part?.type === "output_text" && typeof part.text === "string")
          .map((part) => part.text.slice(0, 64 * 1024))
          .join("\n"),
        MAX_MESSAGE_TEXT
      );
      if (!text) return false;
      projected = { kind, text };
      identity =
        boundedId(payload.id) ||
        `${entry.timestamp || ""}:${kind}:${createHash("sha256").update(text).digest("hex")}`;
    } else if (["function_call", "custom_tool_call"].includes(payload.type)) {
      const callId = boundedId(payload.call_id);
      if (!callId || !boundedId(payload.name) || !publicToolChannel(payload)) return false;
      if (payload.namespace != null && !boundedId(payload.namespace)) return false;
      const toolName = payload.namespace ? `${payload.namespace}.${payload.name}` : payload.name;
      const key = `${sessionId}:${callId}`;
      identity = `call:${callId}`;
      if (this.seen.has(`${sessionId}:${identity}`)) return false;
      this.pendingCalls.set(key, {
        sessionId,
        toolName,
        showOutput:
          payload.channel === "commentary" ||
          payload.phase === "commentary" ||
          TERMINAL_TOOLS.has(toolName),
      });
      while (this.pendingCalls.size > MAX_PENDING_CALLS)
        this.pendingCalls.delete(this.pendingCalls.keys().next().value);
      projected = { kind: "tool", text: `${toolName} started`, toolName, status: "started" };
    } else if (["function_call_output", "custom_tool_call_output"].includes(payload.type)) {
      const callId = boundedId(payload.call_id);
      if (!callId || !publicToolChannel(payload)) return false;
      const key = `${sessionId}:${callId}`;
      const call = this.pendingCalls.get(key);
      if (!call) return false;
      this.pendingCalls.delete(key);
      identity = `output:${callId}`;
      projected = {
        kind: "tool",
        toolName: call.toolName,
        status: "finished",
        text: (call.showOutput && readableOutput(payload.output)) || `${call.toolName} finished`,
      };
    } else return false;

    const fingerprint = `${sessionId}:${identity}`;
    if (this.seen.has(fingerprint)) return false;
    this.seen.add(fingerprint);
    while (this.seen.size > MAX_SEEN) this.seen.delete(this.seen.values().next().value);
    const timestamp = Number.isFinite(Date.parse(entry.timestamp))
      ? entry.timestamp
      : new Date().toISOString();
    const project = typeof metadata.cwd === "string" ? cleanText(metadata.cwd).slice(0, 512) : "";
    const label = `${path.win32.basename(project) || "Codex"} · ${sessionId.slice(0, 8)}`;
    this.sessions.delete(sessionId);
    this.sessions.set(sessionId, { id: sessionId, label, project, updatedAt: timestamp });
    this.trimSessions();
    if (this.autoSelect && this.selectedSessionId !== sessionId) {
      this.selectedSessionId = sessionId;
      this.entries = [];
    }
    if (sessionId === this.selectedSessionId) {
      this.entries.push({
        id: createHash("sha256").update(fingerprint).digest("hex").slice(0, 24),
        sessionId,
        ...projected,
        timestamp,
      });
      if (this.entries.length > MAX_ENTRIES)
        this.entries.splice(0, this.entries.length - MAX_ENTRIES);
    }
    this.publish();
    return true;
  }
}

module.exports = { CodexActivity, codexActivity: new CodexActivity(), cleanText };
