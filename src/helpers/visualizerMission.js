// The visualizer receives totals and at most one worker. Do not expose the
// control panel's full snapshot (including memory contents) to the webview.
const label = (value, size) => (typeof value === "string" ? value.slice(0, size) : "");

function missionSummary(data, id) {
  if (!data || typeof data !== "object") return null;
  const warnings = Array.isArray(data.warnings) ? data.warnings : [];
  const tasks =
    data.run && Array.isArray(data.tasks) && !warnings.includes("Saved tasks are unavailable.")
      ? data.tasks
      : null;
  const matches = id ? tasks?.filter((task) => task.id === id) : null;
  const task = matches?.length === 1 ? matches[0] : null;
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  const readings = Array.isArray(data.usage)
    ? data.usage.filter(
        (item) => Number.isFinite(item.remaining) && item.remaining >= 0 && item.remaining <= 100
      )
    : [];
  const lowest = readings.reduce(
    (least, item) => (!least || item.remaining < least.remaining ? item : least),
    null
  );
  return {
    run: label(data.run?.title, 240),
    partial: warnings.some((message) => /\btasks?\b/i.test(message)),
    working: tasks?.filter((task) => task.status === "working").length ?? null,
    review: tasks?.filter((task) => task.status === "review").length ?? null,
    blocked: tasks?.filter((task) => ["blocked", "failed"].includes(task.status)).length ?? null,
    memories: count(data.brain?.total),
    questions: count(data.questions),
    lowest: lowest && {
      name: label(lowest.name, 60),
      remaining: lowest.remaining,
      asOf: label(lowest.asOf, 48),
    },
    task: task && {
      id,
      worker: label(task.worker, 24),
      title: label(task.title, 180),
      model: label(task.model, 100),
      status: label(task.status, 24),
      elapsed: Number.isFinite(task.elapsed) && task.elapsed >= 0 ? task.elapsed : null,
      progress: label(task.progress, 200),
    },
  };
}

async function getMissionSummary(...args) {
  const [id] = args;
  if (args.length && (args.length !== 1 || typeof id !== "string" || !/^[a-f\d]{32}$/.test(id)))
    return null;
  try {
    const { getMissionSnapshot } = require("./missionData");
    return missionSummary(await getMissionSnapshot({}), id);
  } catch {
    return null;
  }
}

module.exports = { getMissionSummary, missionSummary };
