const fs = require("fs");
const os = require("os");
const path = require("path");
const debugLogger = require("./debugLogger");
const { completionQuestion, answeredCodexQuestion } = require("./completionQuestion");
const { handsFreeSession } = require("./handsFreeSession");
const { broadcastToWindows } = require("./windowBroadcast");
const { truncateForSpeech } = require("./responseReadback");
const { shouldSpeakCodexMessage } = require("./codexReadbackFilter");
const { IncrementalJsonlReader } = require("./incrementalJsonlReader");
const { isHelperReadbackEnabled } = require("./helperReadbackSettings");
const { sanitizeHelperName, summarizeHelperReply } = require("./helperReadbackSummary");
const { codexActivity } = require("./codexActivity");
const { codexAcknowledgment } = require("./acknowledgmentReadback");

const MAX_HELPER_READBACK_TURNS = 512;
const TURN_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ASTRA_MODELS = new Set(["gpt-6-astra", "gpt-6.2-astra"]);

// Track only an observed, fresh turn on the physical file's verified owner.
// Missing context is deliberately unknown, including after a watcher restart.
function observeTurnModel(entry, state) {
  const metadata = state.metadata;
  const created = Date.parse(metadata.timestamp);
  const observed = Date.parse(entry.timestamp);
  const validOwner = isFreshPublicSession(entry, state);
  const payload = entry.payload || {};
  if (entry.type === "event_msg" && payload.type === "task_started") {
    state.activeModelTurn = null;
    if (
      validOwner && typeof payload.turn_id === "string" && TURN_ID.test(payload.turn_id) &&
      Number.isSafeInteger(payload.started_at) &&
      payload.started_at >= Math.floor(created / 1000) &&
      payload.started_at <= Math.floor(observed / 1000)
    ) state.activeModelTurn = { id: payload.turn_id, startedAt: payload.started_at, observed, model: null, seen: false };
  } else if (entry.type === "turn_context") {
    const turn = state.activeModelTurn;
    if (!turn) return;
    if (!validOwner || payload.turn_id !== turn.id || observed < turn.observed) {
      state.activeModelTurn = null;
      return;
    }
    // Multiple contexts for a turn are acceptable only when they agree.
    const model = ASTRA_MODELS.has(payload.model) ? payload.model : null;
    if (turn.seen && turn.model !== model) {
      state.activeModelTurn = null;
      return;
    }
    turn.seen = true;
    turn.model = model;
    turn.observed = observed;
  }
}

// Codex CLI (the engine behind VS Code's "Codex" chat panel) writes every
// session to a JSONL rollout file under ~/.codex/sessions/**, and appends a
// `task_complete` event with the exact final answer (`last_agent_message`)
// the instant a turn finishes - no "is it done yet" guessing required. This
// watches that directory and broadcasts the text the same way the Claude
// Code Stop hook does, instead of scraping the VS Code accessibility tree
// (which never reliably found Codex's own "done" signal).
//
// Codex sessions from any project show up here, not just ones OpenWhispr
// dispatched - same tradeoff as the Claude Code hook readback.

function getSessionsDir() {
  return path.join(os.homedir(), ".codex", "sessions");
}

function isSubagentSession(metadata) {
  const source = metadata.source;
  return (
    metadata.thread_source === "subagent" ||
    source === "subagent" ||
    (source !== null && typeof source === "object" && Object.hasOwn(source, "subagent"))
  );
}

function isFreshPublicSession(entry, state) {
  const metadata = state.metadata;
  const created = Date.parse(metadata.timestamp);
  const observed = Date.parse(entry.timestamp);
  return (
    state.metadataHeader?.status === "complete" &&
    typeof metadata.id === "string" &&
    /^[\w.-]{1,128}$/.test(metadata.id) &&
    ["vscode", "cli"].includes(metadata.source) &&
    (metadata.thread_source == null || metadata.thread_source === "user") &&
    metadata.parent_thread_id == null &&
    !state.copiedQuestionHistory &&
    Number.isFinite(created) &&
    Number.isFinite(observed) &&
    observed >= created &&
    observed <= Date.now()
  );
}

function helperCompletionIdentity(metadata, entry) {
  const spawn = metadata.source?.subagent?.thread_spawn;
  if (!spawn || typeof spawn !== "object" || Array.isArray(spawn)) return null;
  if (!Number.isSafeInteger(spawn.depth) || spawn.depth < 1) return null;
  if (metadata.thread_source != null && metadata.thread_source !== "subagent") return null;
  const boundedId = (value) =>
    typeof value === "string" && value.trim() && value.length <= 512 ? value.trim() : "";
  const helperSessionId = boundedId(metadata.id);
  const sessionId = boundedId(spawn.parent_thread_id);
  const parentId = boundedId(metadata.parent_thread_id);
  const turnId = boundedId(entry.payload.turn_id);
  if (!helperSessionId || !sessionId || sessionId === helperSessionId || !turnId) return null;
  if (metadata.parent_thread_id != null && parentId !== sessionId) return null;

  const createdMs = typeof metadata.timestamp === "string" ? Date.parse(metadata.timestamp) : NaN;
  const eventMs = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : NaN;
  const { started_at: started, completed_at: completed } = entry.payload;
  const now = Date.now();
  // Copied history gets fresh outer timestamps, but retains original Unix-
  // second task times. A completion in the creation second is ambiguous.
  if (
    !Number.isFinite(createdMs) ||
    !Number.isFinite(eventMs) ||
    createdMs < 0 ||
    eventMs < createdMs ||
    eventMs > now ||
    !Number.isSafeInteger(started) ||
    !Number.isSafeInteger(completed) ||
    started < Math.floor(createdMs / 1000) ||
    completed <= Math.floor(createdMs / 1000) ||
    completed < started ||
    completed > Math.floor(eventMs / 1000)
  )
    return null;

  return {
    helperSessionId,
    sessionId,
    turnId,
    speakerName: sanitizeHelperName(metadata.agent_nickname || spawn.agent_nickname),
  };
}

class CodexReadbackWatcher {
  constructor() {
    this.watcher = null;
    this.reader = new IncrementalJsonlReader({ readSessionMetadata: true, maxFiles: 2048 });
    this.pendingTimers = new Map();
    this.helperReadbackTurns = new Set();
    this.retryTimer = null;
    this.retryDelayMs = 5000;
    this.stopped = false;
    this.generation = 0;
  }

  _scheduleStartRetry() {
    if (this.stopped || this.retryTimer) return;
    const delayMs = this.retryDelayMs;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.stopped) this.start();
    }, delayMs);
    if (typeof this.retryTimer.unref === "function") this.retryTimer.unref();
    this.retryDelayMs = Math.min(delayMs * 2, 60000);
  }

  _scheduleRead(filePath) {
    if (this.stopped) return;
    const generation = this.generation;
    clearTimeout(this.pendingTimers.get(filePath));
    this.pendingTimers.delete(filePath);
    if (this.pendingTimers.size >= this.reader.maxFiles) {
      const oldest = this.pendingTimers.keys().next().value;
      clearTimeout(this.pendingTimers.get(oldest));
      this.pendingTimers.delete(oldest);
    }
    const timer = setTimeout(() => {
      if (this.pendingTimers.get(filePath) !== timer) return;
      this.pendingTimers.delete(filePath);
      if (!this.stopped && generation === this.generation) this._readNewContent(filePath);
    }, 150);
    timer.unref?.();
    this.pendingTimers.set(filePath, timer);
  }

  start() {
    if (process.platform !== "win32" || this.watcher) return;
    this.stopped = false;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;

    const sessionsDir = getSessionsDir();
    try {
      if (!fs.existsSync(sessionsDir)) {
        debugLogger.debug(
          "Codex readback watcher skipped: no sessions dir",
          { sessionsDir },
          "clipboard"
        );
        this._scheduleStartRetry();
        return;
      }
      const generation = ++this.generation;
      const watcher = fs.watch(
        sessionsDir,
        { recursive: true, persistent: false },
        (_eventType, filename) => {
          if (!this.stopped && generation === this.generation)
            this._onChange(sessionsDir, filename);
        }
      );
      this.watcher = watcher;
      watcher.on("error", (error) => {
        if (this.stopped || generation !== this.generation) return;
        this.generation += 1;
        this.watcher = null;
        debugLogger.warn("Codex readback watcher error", { error: error.message }, "clipboard");
        try {
          watcher.close();
        } catch {
          /* Already closed. */
        }
        for (const timer of this.pendingTimers.values()) clearTimeout(timer);
        this.pendingTimers.clear();
        this._scheduleStartRetry();
      });
      this.retryDelayMs = 5000;
      // Keep the existing offsets across a transport outage; never replay history.
      for (const filePath of this.reader.files.keys()) this._scheduleRead(filePath);
      debugLogger.info(
        "Codex readback watcher started",
        {
          sessionsDir,
          helperReadbackEnabled: isHelperReadbackEnabled(),
        },
        "clipboard"
      );
    } catch (error) {
      debugLogger.warn(
        "Codex readback watcher unavailable (recursive fs.watch unsupported)",
        { error: error.message },
        "clipboard"
      );
      this.watcher = null;
      this._scheduleStartRetry();
    }
  }

  stop() {
    this.stopped = true;
    this.generation += 1;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.retryDelayMs = 5000;
    const watcher = this.watcher;
    this.watcher = null;
    try {
      watcher?.close();
    } catch (error) {
      debugLogger.warn(
        "Codex readback watcher close failed",
        { error: error.message },
        "clipboard"
      );
    }
    for (const timer of this.pendingTimers.values()) clearTimeout(timer);
    this.pendingTimers.clear();
    this.reader.clear();
    this.helperReadbackTurns.clear();
    codexActivity.reset();
  }

  _onChange(sessionsDir, filename) {
    if (!filename) {
      for (const filePath of this.reader.files.keys()) this._scheduleRead(filePath);
      return;
    }
    if (!filename.toLowerCase().endsWith(".jsonl")) return;
    this._scheduleRead(path.join(sessionsDir, filename));
  }

  _readNewContent(filePath) {
    this.pendingTimers.delete(filePath);
    const result = this.reader.poll(filePath, (line, state) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (entry?.type === "session_meta") {
        // A fork includes the parent's historical session_meta records after
        // its own header. The reader obtains the file owner's metadata from
        // that first physical header, including when it spans several polls.
        if (entry.payload?.id && entry.payload.id !== state.metadata.id) {
          state.copiedQuestionHistory = true;
          state.activeModelTurn = null;
        }
        return;
      }
      if (entry?.type === "event_msg" && entry.payload?.type === "user_message") {
        const created = Date.parse(state.metadata.timestamp);
        const observed = Date.parse(entry.timestamp);
        if (
          typeof entry.payload.message === "string" &&
          entry.payload.message.trim() &&
          Number.isFinite(created) &&
          Number.isFinite(observed) &&
          observed >= created &&
          observed <= Date.now()
        )
          state.copiedQuestionHistory = false;
      }
      observeTurnModel(entry, state);
      if (state.metadataHeader?.status === "complete") {
        try {
          codexActivity.observe(entry, state.metadata);
        } catch (error) {
          // A display subscriber must never interrupt completed-answer readback.
          debugLogger.warn(
            "Codex activity display unavailable",
            { error: error.message },
            "clipboard"
          );
        }
      }
      const acknowledgment = codexAcknowledgment(entry, state);
      if (acknowledgment) broadcastToWindows("codex-response-ready", acknowledgment);
      const answer = answeredCodexQuestion(entry);
      if (answer && isFreshPublicSession(entry, state)) {
        handsFreeSession.markCodexQuestionAnswered(state.metadata.id, answer);
      }
      const question = completionQuestion(entry);
      if (question && isFreshPublicSession(entry, state)) {
        const sessionId = state.metadata.id || path.basename(filePath, ".jsonl");
        broadcastToWindows("codex-response-ready", {
          text: truncateForSpeech(question.text),
          fullText: question.text,
          sessionId,
          project: state.metadata.cwd || "",
          responseType: "question",
          sourceEventId: `codex-question:${sessionId}:${question.id}`,
          questionPrompt: question.prompt,
          questionCount: question.count,
        });
        return;
      }
      if (entry?.type !== "event_msg" || entry.payload?.type !== "task_complete") return;
      if (state.metadataHeader?.status === "invalid") return;
      const turn = state.activeModelTurn;
      state.activeModelTurn = null;
      const speakerModel =
        turn && isFreshPublicSession(entry, state) && Date.parse(entry.timestamp) >= turn.observed &&
        entry.payload.turn_id === turn.id &&
        entry.payload.started_at === turn.startedAt &&
        Number.isSafeInteger(entry.payload.completed_at) &&
        entry.payload.completed_at >= turn.startedAt &&
        entry.payload.completed_at <= Math.floor(Date.parse(entry.timestamp) / 1000) &&
        ASTRA_MODELS.has(turn.model) ? turn.model : undefined;
      if (isSubagentSession(state.metadata)) {
        const identity = helperCompletionIdentity(state.metadata, entry);
        if (!identity) return;
        const key = JSON.stringify([identity.helperSessionId, identity.turnId]);
        if (this.helperReadbackTurns.has(key)) return;
        this.helperReadbackTurns.add(key);
        if (this.helperReadbackTurns.size > MAX_HELPER_READBACK_TURNS)
          this.helperReadbackTurns.delete(this.helperReadbackTurns.values().next().value);
        // Observe disabled completions too, so enabling cannot resurrect a
        // duplicate event for a report that was deliberately left silent.
        if (!isHelperReadbackEnabled()) return;
        const text = entry.payload.last_agent_message;
        if (typeof text !== "string" || !text.trim()) return;
        const spokenText = summarizeHelperReply(text, identity.speakerName);
        debugLogger.info(
          "Codex helper summary ready for readback",
          {
            speakerRole: "helper",
            textLength: spokenText.length,
          },
          "clipboard"
        );
        broadcastToWindows("codex-response-ready", {
          text: spokenText,
          sessionId: identity.sessionId,
          helperSessionId: identity.helperSessionId,
          speakerRole: "helper",
          speakerName: identity.speakerName,
          project: state.metadata.cwd || "",
        });
        return;
      }
      const text = String(entry.payload.last_agent_message || "").trim();
      if (!text) return;
      // Not every session under ~/.codex/sessions is a conversation: Codex's
      // command-approval evaluator emits final "answers" that are raw JSON
      // policy decisions, one per approved command. Reading those aloud is
      // where the repeated "risk level low" punctuation chatter came from.
      if (!shouldSpeakCodexMessage(text)) {
        debugLogger.debug(
          "Codex response skipped as machine output",
          { textLength: text.length },
          "clipboard"
        );
        return;
      }
      const spokenText = truncateForSpeech(text);
      if (!spokenText) return;
      debugLogger.info(
        "Codex response ready for readback",
        { textLength: spokenText.length },
        "clipboard"
      );
      const metadata = state.metadata;
      state.completionSequence = (state.completionSequence || 0) + 1;
      broadcastToWindows("codex-response-ready", {
        text: spokenText,
        fullText: text,
        sourceEventId: `codex:${metadata.id || path.basename(filePath, ".jsonl")}:${entry.payload.turn_id || `${entry.timestamp || Date.now()}:${state.offset}:${state.completionSequence}`}`,
        sessionId: metadata.id || path.basename(filePath, ".jsonl"),
        project: metadata.cwd || "",
        ...(speakerModel ? { speakerModel } : {}),
      });
    });
    if (result.hasMore) this._onChange(path.dirname(filePath), path.basename(filePath));
  }
}

module.exports = new CodexReadbackWatcher();
