import { date, readLocal, type Section, type Shortcut, type Snapshot } from "./model";
import { issueLabel, issueSummary, taskIssues } from "./taskStatus";
export const steps = [
  "Open Home",
  "Open Workshop",
  "Open Notes",
  "Show task map",
  "Show team",
  "Show briefing",
  "Check allowance",
  "Read briefing",
  "Read next step",
  "Read blockers",
  "Read run status",
] as const;
export const destinations: Record<string, Section> = {
  "Open Home": "Overview",
  "Open Workshop": "Workshop",
  "Show task map": "Map",
  "Show team": "Team",
  "Show briefing": "Briefing",
};
export const routineKey = "mc.routines.v1";
export function routines() {
  const list = readLocal<Shortcut[]>(routineKey, []);
  return Array.isArray(list)
    ? list.filter(
        (x) =>
          x &&
          typeof x.name === "string" &&
          Array.isArray(x.steps) &&
          x.steps.length > 0 &&
          x.steps.length <= 8 &&
          x.steps.every(
            (s) =>
              steps.includes(s as (typeof steps)[number]) ||
              (typeof s === "string" && /^(?:Layout|Run) · .{1,180}$/.test(s))
          )
      )
    : [];
}
export function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/[.,:!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
export function checkpointKey(id: string) {
  return "mc.seen." + id;
}
export function briefing(data: Snapshot, seen: number) {
  const { run, tasks } = data;
  if (!run) return "No project run is available.";
  const changes = tasks.filter((t) => !seen || Date.parse(t.updated) > seen);
  const finished = changes.filter((t) => t.status === "done");
  const issues = tasks.filter((t) => taskIssues.includes(t.status));
  const rejected = changes.filter((t) => t.status === "rejected");
  const reviews = tasks.filter((t) => t.status === "review");
  const lines = [
    run.project +
      " with " +
      run.lead +
      ". " +
      (seen ? "Since " + date(new Date(seen).toISOString()) : "Current run") +
      ", " +
      finished.length +
      " tasks finished.",
  ];
  const checkpoint = !seen || Date.parse(run.updated) > seen;
  if (finished.length) lines.push("Latest completion. " + finished[0].title);
  if (checkpoint && run.completed.length)
    lines.push("Checkpoint. " + run.completed.at(-1)?.slice(0, 260));
  if (issues.length) lines.push(issueSummary(issues) + ". " + issues[0].title);
  if (reviews.length) lines.push(reviews.length + " awaiting review. " + reviews[0].title);
  if (rejected.length) lines.push(rejected.length + " rejected in review.");
  if (data.questions) lines.push(data.questions + " voice questions pending.");
  if (run.next.length) lines.push("Next. " + run.next[0].slice(0, 240));
  if (data.warnings.length) lines.push("Some records may be missing.");
  return lines.join(" ").slice(0, 1050);
}
export function describe(step: string, data: Snapshot) {
  const run = data.run;
  if (step === "Read briefing") return briefing(data, readLocal(checkpointKey(run?.id || ""), 0));
  if (step === "Read next step") return run?.next[0] || "No next step recorded.";
  if (step === "Read run status")
    return run
      ? run.project +
          " with " +
          run.lead +
          ". " +
          run.status +
          ". " +
          data.tasks.filter((t) => t.status === "working").length +
          " tasks working."
      : "No run selected.";
  if (step === "Read blockers")
    return (
      data.tasks
        .filter((t) => taskIssues.includes(t.status))
        .map((t) => t.title + ", " + issueLabel(t.status))
        .join(". ") || "No task issues recorded."
    );
  if (step === "Check allowance")
    return data.usage.length
      ? "Saved allowance. " +
          data.usage
            .map(
              (u) =>
                u.name +
                " " +
                (u.remaining == null ? "unknown" : Math.round(u.remaining) + " percent")
            )
            .join(". ")
      : "No readings available.";
  return "";
}
export function layouts() {
  const value = readLocal<{ presets?: Record<string, unknown> }>("mc.layouts.v1", {});
  return Object.keys(value?.presets || {});
}
export function applyLayout(name: string) {
  const key = "mc.layouts.v1";
  const saved = readLocal<{ presets?: Record<string, unknown> }>(key, {});
  if (!Object.prototype.hasOwnProperty.call(saved?.presets || {}, name))
    throw Error("Layout no longer available.");
  localStorage.setItem(
    key,
    JSON.stringify({ ...saved, current: saved.presets![name], active: name })
  );
}
