const { createHash } = require("node:crypto");

const TASK_ID = /^[a-f\d]{32}$/;
const WORKERS = new Map([
  ["codex", "Codex"],
  ["claude", "Claude Code"],
  ["gemini", "Antigravity"],
  ["grok", "Grok"],
]);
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
  if (worker === "codex" || worker === "claude") return `orchestrator.${jobId}`;
  const id = createHash("sha256").update(`orchestrator:${worker}:${jobId}`).digest("hex");
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20, 32)}`;
}

// The dispatcher has already separated public answers from provider event payloads.
// Never inspect result.json, private logs, prompts, or arbitrary progress fields here.
function projectWorkerActivity(record, progress, answer, jobId, timestamp) {
  if (
    !TASK_ID.test(jobId || "") ||
    record?.job_id !== jobId ||
    !WORKERS.has(record.worker) ||
    record.orchestration_context?.execution_requested !== true ||
    !["stream-json", "buffered-json"].includes(progress?.output_mode) ||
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
  const finished =
    !failed &&
    (record.execution_status === "succeeded" ||
      (progress.state === "finished" && progress.terminal_received === true));
  const status = failed ? "failed" : finished ? "finished" : "in_progress";
  const name = WORKERS.get(record.worker);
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
  const count = progress.event_count;
  const updates = count ? ` · ${count} update${count === 1 ? "" : "s"}` : "";
  const elapsed = Math.floor(progress.elapsed_s / 10) * 10;
  const duration =
    !finished && !failed && Number.isFinite(elapsed) && elapsed > 0 ? ` · ${elapsed}s elapsed` : "";
  const entries = [
    {
      id: "worker-status",
      kind: "commentary",
      text: `${name} worker ${state}${updates}${duration}.`,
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

module.exports = { TASK_ID, WORKERS, projectWorkerActivity, workerSessionId };
