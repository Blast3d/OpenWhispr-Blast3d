const { createHash } = require("node:crypto");

const TASK_ID = /^[a-f\d]{32}$/;
const STATES = new Set([
  "waiting",
  "starting",
  "thinking",
  "answering",
  "retrying",
  "finished",
  "failed",
]);

function workerSessionId(worker, jobId) {
  if (worker === "codex") return `orchestrator.${jobId}`;
  const id = createHash("sha256").update(`orchestrator:${worker}:${jobId}`).digest("hex");
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20, 32)}`;
}

// The dispatcher has already separated public answers from provider event payloads.
// Never inspect result.json, private logs, prompts, or arbitrary progress fields here.
function projectWorkerActivity(record, progress, answer, jobId, timestamp) {
  if (
    !TASK_ID.test(jobId || "") ||
    record?.job_id !== jobId ||
    !["codex", "gemini"].includes(record.worker) ||
    record.orchestration_context?.execution_requested !== true ||
    progress?.output_mode !== "stream-json" ||
    !STATES.has(progress.state) ||
    !Number.isSafeInteger(progress.event_count) ||
    progress.event_count < 0 ||
    !Number.isSafeInteger(progress.retained_answer_chars) ||
    progress.retained_answer_chars < 0 ||
    typeof answer !== "string" ||
    [...answer].length !== progress.retained_answer_chars
  )
    return null;

  const failed =
    ["failed", "held", "uncertain"].includes(record.execution_status) ||
    progress.state === "failed" ||
    (typeof progress.process_status === "string" &&
      !["starting", "running", "exited"].includes(progress.process_status));
  const finished = !failed && progress.state === "finished" && progress.terminal_received === true;
  const status = failed ? "failed" : finished ? "finished" : "in_progress";
  const name = record.worker === "codex" ? "Codex" : "Antigravity";
  const state =
    record.execution_status === "uncertain"
      ? "needs recovery"
      : failed
        ? "failed"
        : finished
          ? "finished"
          : progress.state === "retrying"
            ? "retrying"
            : "working";
  const entries = [
    {
      id: "worker-status",
      kind: "commentary",
      text: `${name} CLI worker ${state}.`,
      status,
      timestamp,
    },
  ];
  if (answer.trim())
    entries.push({
      id: "worker-answer",
      kind: finished ? "final" : "commentary",
      text: answer,
      status,
      timestamp,
    });
  return {
    worker: record.worker,
    sessionId: workerSessionId(record.worker, jobId),
    project: `CLI worker ${jobId.slice(0, 8)}`,
    entries,
  };
}

module.exports = { TASK_ID, projectWorkerActivity, workerSessionId };
