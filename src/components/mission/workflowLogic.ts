import { views, type Snapshot } from "./model";
import { currentClaim, goalsKey, loadGoals, statusCounts } from "./goalEvidence";
import { normalize } from "./routineLogic";
import { issueSummary } from "./taskStatus";
import { summarizeWorkflow, type Attempt } from "./workflowMetrics";

export const destinations = [
  ...views.filter((v) => v !== "Workflows" && v !== "Prompts"),
  "Prepare prompt",
] as const;
export type Step = { id: string; title: string; destination: (typeof destinations)[number] };
type RecordEntry = Attempt & { title: string; note: string; evidence: string };
export type Workflow = {
  id: string;
  name: string;
  goal: string;
  steps: Step[];
  briefId?: string;
  cursor?: string;
  startedAt?: number;
  // Earlier passes remain in the log, separate from the current plan's measurements.
  passStart: number;
  log: RecordEntry[];
};
export type Workflows = { selected: string; items: Workflow[] };

export function starter(goal: string): Workflow {
  return {
    id: "delivery",
    name: "Project delivery",
    goal,
    steps: [
      { id: "brief", title: "Review the brief against the project goal", destination: "Workshop" },
      {
        id: "checks",
        title: "Define the checks and identify missing evidence",
        destination: "Goals",
      },
      {
        id: "draft",
        title: "Prepare the next task with measurable acceptance checks",
        destination: "Prepare prompt",
      },
      {
        id: "review",
        title: "Compare the delivered work with the checks and record gaps",
        destination: "Run controls",
      },
    ],
    passStart: 0,
    log: [],
  };
}

function text(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}

function timestamp(at: number) {
  return Number.isSafeInteger(at) && at >= 0 && at <= 8.64e15;
}

function valid(w: Workflow) {
  return (
    w &&
    text(w.id) &&
    text(w.name) &&
    !!normalize(w.name) &&
    text(w.goal) &&
    (w.briefId == null || typeof w.briefId === "string") &&
    (w.startedAt == null || timestamp(w.startedAt)) &&
    Array.isArray(w.steps) &&
    w.steps.length > 0 &&
    w.steps.every(
      (s) => s && text(s.id) && text(s.title) && destinations.includes(s.destination)
    ) &&
    new Set(w.steps.map((s) => s.id)).size === w.steps.length &&
    Array.isArray(w.log) &&
    Number.isInteger(w.passStart) &&
    w.passStart >= 0 &&
    w.passStart <= w.log.length &&
    w.log.every(
      (a) =>
        a &&
        text(a.stepId) &&
        text(a.title) &&
        typeof a.note === "string" &&
        typeof a.evidence === "string" &&
        ["done", "blocked", "skipped"].includes(a.outcome) &&
        timestamp(a.at) &&
        (a.elapsedMs === null || (Number.isSafeInteger(a.elapsedMs) && a.elapsedMs >= 0))
    )
  );
}

function key(project: string) {
  return "mc.workflows.v1." + project;
}

export function loadWorkflows(project: string, goal: string) {
  let raw: string | null;
  try {
    raw = localStorage.getItem(key(project)) ?? null;
    if (raw != null) {
      const saved: Workflows = JSON.parse(raw);
      if (
        Array.isArray(saved?.items) &&
        saved.items.every(valid) &&
        new Set(saved.items.map((w) => w.id)).size === saved.items.length &&
        saved.items.some((w) => w.id === saved.selected)
      )
        return { ...saved, raw };
      return null;
    }
  } catch {
    return null;
  }
  const delivery = starter(goal);
  const recovery: Workflow = {
    ...starter(goal),
    id: "recovery",
    name: "Resolve blockers",
    steps: [
      { id: "map", title: "Check task status and unresolved dependencies", destination: "Map" },
      { id: "team", title: "Compare prior outcomes and choose a reviewer", destination: "Team" },
      {
        id: "draft",
        title: "Propose a targeted fix with a reproducible check",
        destination: "Prepare prompt",
      },
      {
        id: "verify",
        title: "Check whether the fix closes the original gap",
        destination: "Goals",
      },
    ],
  };
  return { selected: delivery.id, items: [delivery, recovery], raw };
}

export function saveWorkflows(project: string, rows: Workflows, previous: string | null) {
  try {
    if ((localStorage.getItem(key(project)) ?? null) !== previous)
      return { error: "Workflows changed elsewhere. Reopen Workflows before saving." };
    const raw = JSON.stringify({ selected: rows.selected, items: rows.items });
    localStorage.setItem(key(project), raw);
    return { raw };
  } catch {
    return { error: "Could not save this change on the device. Check available storage." };
  }
}

export function trackedGoals(project: string) {
  try {
    const { goals, rejected } = loadGoals(localStorage.getItem(goalsKey(project)) ?? null);
    if (!rejected.length) {
      const { total, supported, failed } = statusCounts(goals);
      return {
        choices: goals.map((g) => currentClaim(g).text),
        summary: total
          ? supported + "/" + total + " goals supported · " + failed + " failed"
          : "No goals recorded",
      };
    }
  } catch {
    // Unreadable records cannot give a trustworthy count.
  }
  return { choices: [], summary: "Goal counts unavailable" };
}

export function findWorkflow(items: Workflow[], spoken: string) {
  const matches = items.filter((w) => normalize(w.name) === normalize(spoken));
  return matches.length === 1 ? matches[0] : undefined;
}

export function validationError(items: Workflow[], w: Workflow) {
  if (!normalize(w.name)) return "Give the workflow a name.";
  if (items.some((x) => x.id !== w.id && normalize(x.name) === normalize(w.name)))
    return "Choose a distinct name for voice control.";
  if (!w.goal.trim()) return "Add a project goal.";
  if (!w.steps.length || w.steps.some((s) => !s.title.trim())) return "Describe each step.";
  return "";
}

export function startOver(w: Workflow): Workflow {
  return { ...w, passStart: w.log.length, startedAt: undefined, cursor: undefined };
}

export function setPlan(w: Workflow, previous?: Workflow) {
  const plan = {
    ...w,
    name: w.name.trim(),
    goal: w.goal.trim(),
    steps: w.steps.map((s) => ({ ...s, title: s.title.trim() })),
  };
  return previous &&
    (plan.goal !== previous.goal || JSON.stringify(plan.steps) !== JSON.stringify(previous.steps))
    ? startOver(plan)
    : plan;
}

export function progress(w: Workflow) {
  const attempts = w.log.slice(w.passStart);
  const metrics = summarizeWorkflow(
    w.steps.map((s) => s.id),
    attempts
  );
  const latest = new Map<string, RecordEntry>();
  for (const a of attempts) {
    if (a.at >= (latest.get(a.stepId)?.at ?? 0)) latest.set(a.stepId, a);
  }
  const pending = w.steps.filter((s) => latest.get(s.id)?.outcome !== "done");
  const step =
    pending.find((s) => s.id === w.cursor) ??
    pending.find((s) => !latest.has(s.id)) ??
    pending.find((s) => s.id === metrics.nextStepId);
  return { metrics, latest, step, pending };
}

export function recordOutcome(
  w: Workflow,
  step: Step,
  outcome: Attempt["outcome"],
  note: string,
  evidence: string,
  at: number
): Workflow {
  const elapsedMs = w.startedAt != null && at >= w.startedAt ? at - w.startedAt : null;
  const { pending } = progress(w);
  const next = (pending.findIndex((s) => s.id === step.id) + 1) % pending.length;
  return {
    ...w,
    cursor: outcome === "blocked" ? step.id : outcome === "skipped" ? pending[next]?.id : undefined,
    startedAt: undefined,
    log: [
      ...w.log,
      { stepId: step.id, title: step.title, outcome, note: note.trim(), evidence, elapsedMs, at },
    ],
  };
}

export function runEvidence(data: Snapshot) {
  if (!data.run) return "No run selected";
  const count = (s: string) => data.tasks.filter((t) => t.status === s).length;
  const rejected = count("rejected");
  return [
    data.run.title,
    count("done") + "/" + data.tasks.length + " tasks done",
    count("review") + " awaiting review",
    issueSummary(data.tasks),
    rejected ? rejected + " rejected in review" : "",
    data.warnings.length ? "Some records unavailable" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function preparePrompt(
  project: string,
  w: Workflow,
  step: Step,
  evidence: string,
  brief?: string
) {
  const { metrics } = progress(w);
  return [
    "Project: " + project,
    "Goal: " + w.goal,
    "Workflow: " + w.name,
    "Current step: " + step.title,
    "Steps recorded done: " +
      metrics.completedSteps +
      "/" +
      metrics.totalSteps +
      ". Attempts blocked: " +
      metrics.blocked +
      ". Skipped: " +
      metrics.skipped +
      ".",
    "Recorded context: " + evidence,
    brief && "Reviewed Workshop brief:\n" + brief,
    "Describe the next action, cite the evidence and flag any unmet checks or unknowns.",
  ]
    .filter(Boolean)
    .join("\n\n");
}
