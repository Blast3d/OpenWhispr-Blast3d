// Thin OpenWhispr client. Routing, worker choice, quota and memory stay in Agent-Orchestrator.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function descriptorPath() {
  return path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
    "Agent-Orchestrator",
    "voice-gateway.json"
  );
}

function connection() {
  const descriptor = JSON.parse(fs.readFileSync(descriptorPath(), "utf8"));
  const url = new URL(descriptor.url);
  if (
    descriptor.schema_version !== 1 ||
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !/^\d+$/.test(url.port) ||
    typeof descriptor.token !== "string" ||
    descriptor.token.length < 32
  ) {
    throw new Error("Invalid Orchestrator gateway descriptor.");
  }
  return descriptor;
}

async function gatewayRequest(method, route, body) {
  const { url, token } = connection();
  const response = await fetch(url + route, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error || `Orchestrator gateway returned ${response.status}.`);
  return result;
}

class OrchestratorTarget {
  constructor({ statePath, emit, request = gatewayRequest, intervalMs = 2000 }) {
    this.statePath = statePath;
    this.emit = emit;
    this.request = request;
    this.intervalMs = intervalMs;
    this.pending = {};
    this.lastAdmission = null;
    try {
      const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (saved && typeof saved === "object" && !Array.isArray(saved)) {
        this.pending = Object.fromEntries(
          Object.entries(saved)
            .filter(
              ([id, value]) =>
                /^[a-zA-Z0-9_-]{8,128}$/.test(id) &&
                value &&
                Number.isSafeInteger(value.after) &&
                value.after >= 0
            )
            .map(([id, value]) => [id, { ...value, recovered: true }])
        );
      }
    } catch {
      /* first run or damaged state: gateway remains the canonical record */
    }
    this.timer = null;
    this.polling = false;
    if (Object.keys(this.pending).length) this.arm();
  }

  save() {
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    const temporary = `${this.statePath}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.pending));
    fs.renameSync(temporary, this.statePath);
  }

  arm() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.poll().catch(() => {});
    }, this.intervalMs);
    this.timer.unref?.();
  }

  async submit(text, requestId = randomUUID(), options = {}) {
    if (typeof text !== "string" || !text.trim()) throw new Error("Empty Orchestrator request.");
    const id = String(requestId);
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(id)) throw new Error("Invalid Orchestrator request ID.");
    let task = text.trim();
    let skillPlanId;
    if (Object.hasOwn(options, "skillPlanId")) {
      if (typeof options.skillPlanId !== "string" || !/^[a-f0-9]{32}$/.test(options.skillPlanId)) {
        throw new Error("Invalid reviewed skill plan ID.");
      }
      skillPlanId = options.skillPlanId;
    }
    if (/^use\s+skill\s+plan\b/i.test(task)) {
      const prefix = /^use\s+skill\s+plan\s+([a-f0-9]{32})\s*:\s*([\s\S]+)$/i.exec(task);
      if (!prefix || !/^[a-f0-9]{32}$/.test(prefix[1]) || !prefix[2].trim()) {
        throw new Error("Use skill plan <32 lowercase hex ID>: <the reviewed task>.");
      }
      if (skillPlanId && skillPlanId !== prefix[1]) {
        throw new Error("Conflicting reviewed skill plan selections.");
      }
      skillPlanId = prefix[1];
      task = prefix[2].trim();
    }
    const body = { schema_version: 1, request_id: id, text: task, project_id: "openwhispr" };
    if (skillPlanId) body.skill_plan_id = skillPlanId;
    this.lastAdmission = null;
    const result = await this.request("POST", "/v1/requests", body);
    if (
      !result ||
      result.request_id !== id ||
      result.success === false ||
      (result.status &&
        !["accepted", "started", "question", "answered", "final"].includes(result.status))
    ) {
      throw new Error(
        "Orchestrator admission was not confirmed for this request. Check its outcome before retrying."
      );
    }
    // A completed, deduplicated admission must not play the old answer again.
    if (result.reused === true && result.status === "final" && !this.pending[id]) return result;
    this.lastAdmission = { requestId: id, acceptedAt: Date.now() };
    if (!this.pending[id]) {
      this.pending[id] = { after: 0, question: null, recovered: false };
      this.save();
    }
    this.arm();
    void this.poll().catch(() => {});
    return result;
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

  voiceStatus() {
    const count = this.questionCount();
    const question = this.currentQuestion();
    return {
      mode: count > 1 ? "blocked" : question ? "answer" : "new-request",
      questionCount: count,
      question: question
        ? {
            requestId: question.requestId,
            questionId: question.questionId,
            text: String(question.text || "").slice(0, 2000),
          }
        : null,
      admission: this.lastAdmission ? { ...this.lastAdmission } : null,
    };
  }

  async answer(text) {
    const question = this.currentQuestion();
    if (!question) throw new Error("No single Orchestrator question is awaiting an answer.");
    if (/^use\s+skill\s+plan\b/i.test(String(text).trim())) {
      throw new Error("Answer the pending Orchestrator question before sending a skill plan.");
    }
    await this.request("POST", `/v1/requests/${question.requestId}/answers`, {
      question_id: question.questionId,
      text: String(text).trim(),
    });
    if (this.pending[question.requestId]?.question?.questionId === question.questionId) {
      this.pending[question.requestId].question = null;
    }
    this.save();
    return question.requestId;
  }

  async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      for (const [id, state] of Object.entries(this.pending)) {
        if (!state || !Number.isSafeInteger(state.after) || state.after < 0) continue;
        let result;
        try {
          result = await this.request("GET", `/v1/requests/${id}/events?after=${state.after}`);
        } catch {
          continue;
        }
        for (const event of result.events || []) {
          if (event.seq <= state.after) continue;
          if (event.type === "question") {
            state.question = { questionId: event.payload.question_id, text: event.payload.text };
            this.emit("question", {
              requestId: id,
              text: event.payload.text,
              questionId: event.payload.question_id,
              recovered: state.recovered === true,
            });
          } else if (event.type === "final") {
            this.emit("final", {
              requestId: id,
              text: event.payload.text,
              jobId: event.payload.job_id,
              recovered: state.recovered === true,
            });
          } else if (["failed", "outcome_unknown", "cancelled"].includes(event.type)) {
            this.emit("failure", {
              requestId: id,
              type: event.type,
              reason: event.payload.reason,
              recovered: state.recovered === true,
            });
          }
          state.after = event.seq;
          this.save();
          if (["final", "failed", "outcome_unknown", "cancelled"].includes(event.type)) {
            delete this.pending[id];
            this.save();
            break;
          }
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

module.exports = { OrchestratorTarget, connection, descriptorPath };
