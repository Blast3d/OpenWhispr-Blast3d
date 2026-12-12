// Thin OpenWhispr client for the user's Relay dot (an always-on ChatGPT agent in
// OpenAI's cloud). Relay reaches this PC only when it checks in through a local
// Codex thread, so delivery is a passive mailbox owned by Agent-Orchestrator:
// writes go through its validated `relay send --from user`, and replies are read
// from runtime/relay/mailbox.jsonl. Nothing here wakes Relay or promises realtime.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { randomUUID, createHash } = require("node:crypto");

const REQUEST_ID = /^[a-zA-Z0-9_-]{8,128}$/;
const MESSAGE_ID = /^[a-zA-Z0-9_-]{6,64}$/;
// The bridge refuses writes past 5 MiB; one oversized append is tolerated on read.
const MAX_MAILBOX_BYTES = 5 * 1024 * 1024 + 64 * 1024;
const MAX_BODY_CHARS = 16 * 1024;
const SEND_TIMEOUT_MS = 20000;

function orchestratorRoot(env = process.env) {
  return (
    env.OPENWHISPR_RELAY_ORCHESTRATOR_ROOT ||
    path.join(os.homedir(), "Documents", "Agent-Orchestrator")
  );
}

function mailboxPath(env = process.env) {
  return path.join(orchestratorRoot(env), "runtime", "relay", "mailbox.jsonl");
}

function isMessage(value) {
  return (
    typeof value.id === "string" &&
    MESSAGE_ID.test(value.id) &&
    typeof value.from === "string" &&
    typeof value.to === "string" &&
    typeof value.subject === "string" &&
    typeof value.body === "string"
  );
}

// Sequence numbers follow file order: a line whose seq does not exceed the one
// before it (an append made without the mailbox lock) takes the next number.
// relay_bridge._read_mailbox applies the same rule to the same lines.
function readMailbox(file = mailboxPath()) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  if (stat.size > MAX_MAILBOX_BYTES) throw new Error("Relay mailbox exceeds its size limit.");
  let last = 0;
  const messages = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    let value = null;
    // A half-written last line is skipped now and read complete on the next poll.
    try {
      value = line.trim() ? JSON.parse(line) : null;
    } catch {
      continue;
    }
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      !Number.isSafeInteger(value.seq)
    )
      continue;
    last = Math.max(value.seq, last + 1);
    if (isMessage(value)) messages.push({ ...value, seq: last });
  }
  return messages;
}

function sendViaBridge({ subject, body, kind, replyTo, clientRef }, env = process.env) {
  const root = orchestratorRoot(env);
  const args = [
    path.join(root, "orchestrator.py"),
    "relay",
    "send",
    "--from",
    "user",
    "--kind",
    kind,
    "--subject",
    subject,
    "--body-stdin",
    "--client-ref",
    clientRef,
    ...(replyTo ? ["--reply-to", replyTo] : []),
  ];
  return new Promise((resolve, reject) => {
    let child;
    let spawned = false;
    let settled = false;
    const finish = (error, message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(message);
    };
    try {
      child = spawn(env.OPENWHISPR_RELAY_PYTHON || "python", args, {
        cwd: root,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...env, PYTHONUTF8: "1" },
      });
    } catch (error) {
      error.relaySendOutcome = "not-sent";
      reject(error);
      return;
    }
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), SEND_TIMEOUT_MS);
    child.on("spawn", () => {
      spawned = true;
    });
    child.stdout.on("data", (data) => {
      stdout += data.toString("utf8");
    });
    child.stderr.on("data", (data) => {
      stderr += data.toString("utf8");
    });
    // A bridge that exits before reading its body (EPIPE) reports through close.
    child.stdin.on("error", () => {});
    child.on("error", (error) => {
      if (!spawned) error.relaySendOutcome = "not-sent";
      finish(error);
    });
    child.on("close", (code) => {
      let message = null;
      try {
        message = JSON.parse(stdout);
      } catch {
        /* reported below */
      }
      if (code === 0 && message && Number.isSafeInteger(message.seq) && isMessage(message))
        finish(null, message);
      else {
        let reason = stderr.trim();
        try {
          reason = JSON.parse(reason).error || reason;
        } catch {
          /* plain stderr */
        }
        finish(new Error(reason || `Relay mailbox write exited with ${code}.`));
      }
    });
    child.stdin.end(body, "utf8");
  });
}

function minutesAgo(at, now) {
  const time = Date.parse(at || "");
  if (!Number.isFinite(time)) return null;
  return Math.max(0, Math.round((now - time) / 60000));
}

function describeLastActivity(at, now = Date.now()) {
  const minutes = minutesAgo(at, now);
  if (minutes === null) return "Relay hasn't written to the mailbox yet.";
  if (minutes < 1) return "Relay wrote less than a minute ago.";
  if (minutes < 120) return `Relay last wrote ${minutes} minute${minutes === 1 ? "" : "s"} ago.`;
  const hours = Math.round(minutes / 60);
  return hours < 48
    ? `Relay last wrote ${hours} hours ago.`
    : `Relay last wrote ${Math.round(hours / 24)} days ago.`;
}

const validIds = (ids) =>
  Array.isArray(ids) && ids.every((id) => typeof id === "string" && MESSAGE_ID.test(id));

function assertSameWrite(message, expected) {
  const normalized = (value) => (typeof value === "string" ? value.trim() : null);
  if (
    message.from !== "user" ||
    message.to !== "relay" ||
    message.client_ref !== expected.clientRef ||
    message.kind !== expected.kind ||
    normalized(message.subject) !== normalized(expected.subject) ||
    normalized(message.body) !== normalized(expected.body) ||
    normalized(message.reply_to) !== normalized(expected.replyTo)
  )
    throw new Error(
      "This Relay retry has different content from the original message. Check the original request before retrying."
    );
}

// Pending request shape: { messageIds, after, question: { messageId, text, armed } | null,
// sendRef?: client_ref of a request write not yet confirmed, answerRef?: same for an answer }.
class RelayTarget {
  constructor({
    statePath,
    emit,
    send = sendViaBridge,
    read = () => readMailbox(),
    intervalMs = 10000,
    now = Date.now,
  }) {
    this.statePath = statePath;
    this.emit = emit;
    this.send = send;
    this.read = read;
    this.intervalMs = intervalMs;
    this.now = now;
    this.pending = {};
    this.lastRelayAt = null;
    this.mailboxError = null;
    this.restored = new Set();
    this.writesInFlight = new Set();
    // Replies already in the mailbox at startup arrived while OpenWhispr was closed;
    // they are saved for Replay. Anything later is a live reply, even for an old request.
    this.liveAfterSeq = null;
    try {
      const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (saved && typeof saved === "object" && !Array.isArray(saved)) {
        for (const [id, value] of Object.entries(saved)) {
          if (
            !REQUEST_ID.test(id) ||
            !value ||
            !Number.isSafeInteger(value.after) ||
            value.after < 0 ||
            !validIds(value.messageIds) ||
            (!value.messageIds.length && value.sendRef !== id)
          )
            continue;
          // Nobody can know whether a saved question was heard, so it starts unarmed.
          this.pending[id] = {
            messageIds: value.messageIds,
            after: value.after,
            question:
              typeof value.question?.messageId === "string" &&
              MESSAGE_ID.test(value.question.messageId) &&
              typeof value.question.text === "string" &&
              value.question.text.trim().length > 0 &&
              value.question.text.length <= MAX_BODY_CHARS
                ? {
                    messageId: value.question.messageId,
                    text: value.question.text,
                    armed: false,
                  }
                : null,
            ...(value.sendRef ? { sendRef: value.sendRef } : {}),
            ...(value.answerRef ? { answerRef: value.answerRef } : {}),
          };
          this.restored.add(id);
        }
      }
    } catch {
      /* first run or damaged state: the mailbox remains the canonical record */
    }
    this.timer = null;
    this.polling = false;
    if (this.restored.size) {
      const messages = this.scan();
      if (messages) this.settleRestored(messages);
      this.arm();
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    const temporary = `${this.statePath}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.pending));
    fs.renameSync(temporary, this.statePath);
  }

  // A failed save must not leave an in-memory intent that a later attempt can
  // mistake for a durable one. Replace whole request records transactionally.
  persistRequest(id, next) {
    const previous = this.pending[id];
    if (next === undefined) delete this.pending[id];
    else this.pending[id] = next;
    try {
      this.save();
    } catch (error) {
      if (previous === undefined) delete this.pending[id];
      else this.pending[id] = previous;
      throw error;
    }
  }

  arm() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.poll().catch(() => {});
    }, this.intervalMs);
    this.timer.unref?.();
  }

  // Establish the startup readback boundary once. Missing write receipts remain
  // unresolved: absence from one mailbox snapshot cannot prove no append occurred.
  settleRestored(messages) {
    this.liveAfterSeq = messages.reduce((max, message) => Math.max(max, message.seq), 0);
    this.reconcileWrites(messages);
    this.restored.clear();
  }

  reconcileWrites(messages, expectedWrite = null) {
    if (!messages) return;
    const byRef = new Map(
      messages
        .filter(
          (message) => message.from === "user" && message.to === "relay" && message.client_ref
        )
        .map((message) => [message.client_ref, message])
    );
    // A matching identity alone cannot acknowledge a changed retry payload.
    // Validate before clearing any durable intent or settling its question.
    const receipt = expectedWrite && byRef.get(expectedWrite.clientRef);
    if (receipt) assertSameWrite(receipt, expectedWrite);
    for (const [id, state] of Object.entries(this.pending)) {
      let next = state;
      if (state.sendRef && !this.writesInFlight.has(state.sendRef)) {
        const sent = byRef.get(state.sendRef);
        if (sent) {
          next = {
            ...next,
            ...(!state.messageIds.length ? { messageIds: [sent.id], after: sent.seq } : {}),
          };
          delete next.sendRef;
        }
      }
      if (state.answerRef && !this.writesInFlight.has(state.answerRef)) {
        const answered = byRef.get(state.answerRef);
        if (answered) {
          next = {
            ...next,
            messageIds: [...new Set([...next.messageIds, answered.id])],
            question: next.question?.messageId === answered.reply_to ? null : next.question,
          };
          delete next.answerRef;
        }
      }
      if (next !== state) this.persistRequest(id, next);
    }
  }

  async submit(text, requestId = randomUUID()) {
    const body = typeof text === "string" ? text.trim() : "";
    if (!body) throw new Error("Empty Relay request.");
    if (body.length > MAX_BODY_CHARS)
      throw new Error("This message is too long for Relay's mailbox.");
    const id = String(requestId);
    if (!REQUEST_ID.test(id)) throw new Error("Invalid Relay request ID.");
    const subject = body.replace(/\s+/g, " ").slice(0, 80);
    const write = { subject: `Voice: ${subject}`, body, kind: "request", clientRef: id };
    if (this.pending[id]?.sendRef) {
      this.reconcileWrites(this.scan(), write);
      if (this.pending[id]?.sendRef)
        throw new Error(
          "The previous Relay write is still unconfirmed. It has not been sent again."
        );
      return { requestId: id, messageId: this.pending[id].messageIds[0] };
    }
    const previous = this.pending[id];
    // Persist before every attempt, including an explicit retry of a known ID.
    this.persistRequest(id, {
      ...(previous || { messageIds: [], after: 0, question: null }),
      sendRef: id,
    });
    this.writesInFlight.add(id);
    let message;
    try {
      // client_ref makes a retried write return the original message, not a second one.
      message = await this.send(write);
      if (previous) assertSameWrite(message, write);
    } catch (error) {
      this.writesInFlight.delete(id);
      if (error.relaySendOutcome === "not-sent") {
        const current = this.pending[id];
        if (!previous) this.persistRequest(id, undefined);
        else if (current) {
          const next = { ...current };
          delete next.sendRef;
          this.persistRequest(id, next);
        }
      } else {
        this.arm();
        this.reconcileWrites(this.scan(), write);
        if (this.pending[id] && !this.pending[id].sendRef) {
          const receipt = { requestId: id, messageId: this.pending[id].messageIds[0] };
          void this.poll().catch(() => {});
          return receipt;
        }
      }
      throw error;
    } finally {
      this.writesInFlight.delete(id);
    }
    const state = this.pending[id];
    this.arm();
    if (state) {
      const next = {
        ...state,
        ...(!state.messageIds.length ? { messageIds: [message.id], after: message.seq } : {}),
      };
      delete next.sendRef;
      this.persistRequest(id, next);
    }
    void this.poll().catch(() => {});
    return { requestId: id, messageId: message.id };
  }

  currentQuestion() {
    const questions = Object.entries(this.pending).filter(([, value]) => value?.question);
    return questions.length === 1
      ? { requestId: questions[0][0], ...questions[0][1].question }
      : null;
  }

  questionCount() {
    return Object.values(this.pending).filter((value) => value?.question).length;
  }

  // A Relay question never captures dictation on its own: the user first says
  // "Clanker answer the question", which reads it again and arms the next utterance.
  answerableQuestion() {
    const question = this.currentQuestion();
    return question?.armed ? question : null;
  }

  confirmQuestion() {
    const question = this.currentQuestion();
    if (!question) return null;
    const state = this.pending[question.requestId];
    this.persistRequest(question.requestId, {
      ...state,
      question: { ...state.question, armed: true },
    });
    return { ...question, armed: true };
  }

  disarmQuestions() {
    const previous = this.pending;
    let changed = false;
    const next = Object.fromEntries(
      Object.entries(previous).map(([id, state]) => {
        if (!state.question?.armed) return [id, state];
        changed = true;
        return [id, { ...state, question: { ...state.question, armed: false } }];
      })
    );
    if (!changed) return false;
    this.pending = next;
    try {
      this.save();
    } catch (error) {
      this.pending = previous;
      throw error;
    }
    return true;
  }

  async answer(text) {
    const question = this.answerableQuestion();
    if (!question) throw new Error("No single Relay question is awaiting an answer.");
    const body = String(text || "").trim();
    if (!body) throw new Error("Empty answer for Relay.");
    const state = this.pending[question.requestId];
    const payload = {
      subject: `Answer: ${body.replace(/\s+/g, " ").slice(0, 80)}`,
      body,
      kind: "reply",
      replyTo: question.messageId,
    };
    if (state.answerRef) {
      this.reconcileWrites(this.scan(), { ...payload, clientRef: state.answerRef });
      if (this.pending[question.requestId]?.answerRef)
        throw new Error(
          "The previous Relay answer is still unconfirmed. It has not been sent again."
        );
      return question.requestId;
    }
    // Retain the legacy key for ordinary identities. Hash the full pair only
    // when concatenation would exceed the bridge's 128-character contract.
    // Existing persisted answerRef values are reconciled above without rewriting.
    const legacyRef = `${question.requestId}-${question.messageId}`;
    const clientRef =
      legacyRef.length <= 128
        ? legacyRef
        : `answer-${createHash("sha256")
            .update(JSON.stringify([question.requestId, question.messageId]))
            .digest("hex")}`;
    this.persistRequest(question.requestId, { ...state, answerRef: clientRef });
    this.writesInFlight.add(clientRef);
    const write = { ...payload, clientRef };
    let message;
    try {
      message = await this.send(write);
    } catch (error) {
      this.writesInFlight.delete(clientRef);
      if (error.relaySendOutcome === "not-sent") {
        const current = this.pending[question.requestId];
        if (current) {
          const next = { ...current };
          delete next.answerRef;
          this.persistRequest(question.requestId, next);
        }
      } else {
        this.arm();
        this.reconcileWrites(this.scan(), write);
        if (this.pending[question.requestId] && !this.pending[question.requestId].answerRef)
          return question.requestId;
      }
      throw error;
    } finally {
      this.writesInFlight.delete(clientRef);
    }
    this.arm();
    const current = this.pending[question.requestId];
    if (current) {
      const next = {
        ...current,
        messageIds: [...new Set([...current.messageIds, message.id])],
        question: current.question?.messageId === question.messageId ? null : current.question,
      };
      delete next.answerRef;
      this.persistRequest(question.requestId, next);
    }
    return question.requestId;
  }

  status() {
    return {
      pending: Object.keys(this.pending).length,
      questions: this.questionCount(),
      lastRelayAt: this.lastRelayAt,
      mailboxError: this.mailboxError,
    };
  }

  // Reads the mailbox and records Relay's newest message time; null when unreadable.
  scan() {
    let messages;
    try {
      messages = this.read();
      this.mailboxError = null;
    } catch (error) {
      this.mailboxError = error.message;
      return null;
    }
    for (const message of messages) {
      const at = Date.parse(message.at || "");
      if (
        message.from === "relay" &&
        Number.isFinite(at) &&
        !(Date.parse(this.lastRelayAt || "") >= at)
      ) {
        this.lastRelayAt = message.at;
      }
    }
    return messages;
  }

  statusPhrase() {
    this.scan();
    if (this.mailboxError) return "Relay's mailbox can't be read right now.";
    const { pending, questions } = this.status();
    const waiting =
      pending === 0
        ? "No Relay requests are waiting."
        : `${pending} Relay request${pending === 1 ? " is" : "s are"} waiting${questions ? `, ${questions} with a question for you` : ""}.`;
    return `${waiting} ${describeLastActivity(this.lastRelayAt, this.now())} Relay answers when it next checks in.`;
  }

  async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      const messages = this.scan();
      if (!messages) return;
      if (this.restored.size) this.settleRestored(messages);
      else this.reconcileWrites(messages);
      const replies = messages
        .filter(
          (message) => message.from === "relay" && message.to === "user" && message.body.trim()
        )
        .sort((left, right) => left.seq - right.seq);
      for (const [id, state] of Object.entries(this.pending)) {
        if (state.sendRef) continue;
        for (const message of replies) {
          if (message.seq <= state.after || !state.messageIds.includes(message.reply_to)) continue;
          const recovered = this.liveAfterSeq !== null && message.seq <= this.liveAfterSeq;
          const event = { requestId: id, messageId: message.id, text: message.body, recovered };
          if (message.kind === "question") {
            // emit archives the reply first (HandsFreeSession) and throws if it cannot,
            // leaving this state unchanged so the next poll retries.
            this.emit("question", event);
            this.persistRequest(id, {
              ...this.pending[id],
              question: { messageId: message.id, text: message.body, armed: false },
              after: message.seq,
            });
            continue;
          }
          this.emit("final", event);
          this.persistRequest(id, undefined);
          break;
        }
      }
    } finally {
      this.polling = false;
    }
    if (!Object.keys(this.pending).length && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

module.exports = {
  RelayTarget,
  describeLastActivity,
  mailboxPath,
  orchestratorRoot,
  readMailbox,
  sendViaBridge,
};
