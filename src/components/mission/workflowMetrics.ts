export type Attempt = {
  stepId: string;
  outcome: "done" | "blocked" | "skipped";
  elapsedMs: number | null;
  at: number;
};
export type WorkflowSummary = {
  /** Defined steps whose latest valid attempt is `done`. */
  completedSteps: number;
  /** Count of defined step IDs. */
  totalSteps: number;
  /** Valid known-step attempts, including retries. */
  attempts: number;
  /** All blocked attempts, including later-retried ones. */
  blocked: number;
  /** All skipped attempts. */
  skipped: number;
  /** Attempts with a finite elapsedMs (0 counts). */
  measured: number;
  /** Sum of measured elapsedMs; null if none measured. */
  elapsedMs: number | null;
  /** done / (done + blocked) attempts; null if no non-skipped attempts. */
  successRate: number | null;
  /** First defined step whose latest outcome is not `done`; null if none. */
  nextStepId: string | null;
};
function valid(row: unknown, known: Set<string>): row is Attempt {
  if (row === null || typeof row !== "object") return false;
  const r = row as Record<string, unknown>;
  if (typeof r.stepId !== "string" || !known.has(r.stepId)) return false;
  if (r.outcome !== "done" && r.outcome !== "blocked" && r.outcome !== "skipped") return false;
  const el = r.elapsedMs;
  if (el !== null && (typeof el !== "number" || !Number.isFinite(el) || el < 0)) return false;
  return typeof r.at === "number" && Number.isFinite(r.at) && r.at >= 0;
}
export function summarizeWorkflow(stepIds: string[], attempts: Attempt[]): WorkflowSummary {
  const known = new Set(stepIds.filter(Boolean));
  const latest = new Map<string, Attempt>();
  let n = 0,
    blocked = 0,
    skipped = 0,
    doneN = 0,
    measured = 0,
    elapsed = 0;
  for (const row of attempts) {
    if (!valid(row, known)) continue;
    n++;
    if (row.outcome === "blocked") blocked++;
    else if (row.outcome === "skipped") skipped++;
    else doneN++;
    if (row.elapsedMs !== null) {
      measured++;
      elapsed += row.elapsedMs;
    }
    const prev = latest.get(row.stepId);
    if (!prev || row.at >= prev.at) latest.set(row.stepId, row);
  }
  let completedSteps = 0;
  let nextStepId: string | null = null;
  for (const id of known) {
    if (latest.get(id)?.outcome === "done") completedSteps++;
    else if (nextStepId === null) nextStepId = id;
  }
  const denom = n - skipped;
  return {
    completedSteps,
    totalSteps: known.size,
    attempts: n,
    blocked,
    skipped,
    measured,
    elapsedMs: measured ? elapsed : null,
    successRate: denom ? doneN / denom : null,
    nextStepId,
  };
}
