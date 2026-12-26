// The visualizer receives totals and at most one worker. Do not expose the
// control panel's full snapshot (including memory contents) to the webview.
const label = (value, size) => (typeof value === "string" ? value.slice(0, size) : "");

// The snapshot names providers. A task's model may be unrelated to the lowest allowance.
const usageModels = new Map([
  ["OpenAI", "Codex · ASTRA/Sol"],
  ["Google", "Gemini · shared"],
  ["xAI", "Grok Build"],
]);

// Only Claude's saved windows can distinguish a named model from a shared limit.
// Match usage_report.bot_summary: pick by availability, display raw remaining.
function claudeModel(reading, workers) {
  const windows = workers?.find((entry) => entry?.worker === "claude")?.windows;
  if (!Array.isArray(windows)) return "Claude";
  const measured = windows.filter(
    (w) => typeof w?.id === "string" && !w.id.endsWith("provider-block") && !w.reset_passed
  );
  let lowest;
  let oldest = Infinity;
  for (const meter of measured) {
    if (!Number.isFinite(meter.available_pct)) return "Claude";
    oldest = Math.min(oldest, Date.parse(meter.observed_at));
    if (!lowest || meter.available_pct < lowest.available_pct) lowest = meter;
  }
  // The mission snapshot can be cached across a newer quota refresh.
  if (lowest?.remaining_pct !== reading.remaining || oldest !== Date.parse(reading.asOf))
    return "Claude";
  switch (lowest.id) {
    case "claude-five-hour":
    case "claude-seven-day":
      return "Claude · shared";
    case "claude-seven-day-opus":
      return "Claude Opus";
    case "claude-seven-day-sonnet":
      return "Claude Sonnet";
    case "claude-seven-day-haiku":
      return "Claude Haiku";
    default:
      return "Claude";
  }
}

async function savedWorkers() {
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const { orchestratorRoot } = require("./relayTarget");
  const file = path.join(orchestratorRoot(), "runtime", "usage-status.json");
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) return null;
  const { workers } = JSON.parse(await fs.readFile(file, "utf8"));
  return Array.isArray(workers) ? workers : null;
}

function missionSummary(data, id, workers) {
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
        (item) => Number.isFinite(item?.remaining) && item.remaining >= 0 && item.remaining <= 100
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
    blocked:
      tasks?.filter((task) => ["blocked", "failed", "stale", "timeout"].includes(task.status))
        .length ?? null,
    memories: count(data.brain?.total),
    questions: count(data.questions),
    lowest: lowest && {
      name: label(lowest.name, 60),
      model:
        lowest.name === "Anthropic"
          ? claudeModel(lowest, workers)
          : usageModels.get(lowest.name) || "",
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
    const data = await getMissionSnapshot({});
    const includeWindows =
      !id &&
      Array.isArray(data.usage) &&
      data.usage.some((row) => row?.name === "Anthropic" && Number.isFinite(row.remaining));
    const workers = includeWindows ? await savedWorkers().catch(() => null) : null;
    return missionSummary(data, id, workers);
  } catch {
    return null;
  }
}

module.exports = { getMissionSummary, missionSummary };
