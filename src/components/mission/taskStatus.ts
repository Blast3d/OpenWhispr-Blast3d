// A rejection records a review decision after the worker returned an answer.
export const taskIssues = ["blocked", "timeout", "stale", "failed"];
export const taskOrder = ["working", "queued", "review", ...taskIssues, "rejected", "done"];

export function taskRank(status: string) {
  const index = taskOrder.indexOf(status);
  return index < 0 ? taskOrder.length : index;
}

export function issueLabel(status: string) {
  return status === "timeout" ? "timed out" : status;
}

export function issueSummary(tasks: { status: string }[]) {
  return taskIssues
    .map((status) => {
      const count = tasks.filter((task) => task.status === status).length;
      return count ? count + " " + issueLabel(status) : "";
    })
    .filter(Boolean)
    .join(", ");
}
