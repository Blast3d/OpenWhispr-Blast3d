const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const THREE = require("../../src/public/readback-visualizer/three.min.js");
const { missionSummary, getMissionSummary } = require("../../src/helpers/visualizerMission");

const first = "a".repeat(32);
const second = "b".repeat(32);
const row = {
  id: first,
  worker: "codex",
  title: "Sample assignment",
  status: "working",
  model: "Observed model",
  progress: "2 updates",
  elapsed: 87,
};

test("visualizer returns counts and only one requested assignment, excluding memory and search data", () => {
  const data = {
    run: { title: "Report", objective: "hidden objective" },
    tasks: [
      { ...row, answer: "hidden answer" },
      { ...row, id: second, title: "hidden task", status: "review" },
      { status: "blocked" },
      { status: "failed" },
      { status: "timeout" },
      { status: "stale" },
      { status: "rejected" },
    ],
    usage: [
      { remaining: null },
      { remaining: 54 },
      { remaining: 0, name: "Provider", asOf: "sample" },
    ],
    brain: { total: 0, entries: ["hidden memory"] },
    questions: 1,
    results: ["hidden results"],
  };
  assert.deepEqual(missionSummary(data), {
    run: "Report",
    partial: false,
    working: 1,
    review: 1,
    blocked: 4,
    memories: 0,
    questions: 1,
    lowest: { name: "Provider", model: "", remaining: 0, asOf: "sample" },
    task: null,
  });
  const summary = missionSummary(data, first);
  assert.deepEqual(summary.task, row);
  assert.doesNotMatch(JSON.stringify(summary), /hidden/);
  data.tasks.push(row);
  assert.equal(missionSummary(data, first).task, null, "ambiguous ID cannot identify a worker");
  data.warnings = ["Task index scan reached the byte limit."];
  assert.equal(missionSummary(data).partial, true);
  data.warnings = ["Saved tasks are unavailable."];
  assert.equal(missionSummary(data).working, null);
});

test("Usage names the lowest saved allowance, independent of the active task model", () => {
  for (const [name, model] of [
    ["OpenAI", "Codex · ASTRA/Sol"],
    ["Google", "Gemini · shared"],
    ["xAI", "Grok Build"],
    ["Anthropic", "Claude"],
  ]) {
    const data = { run: {}, tasks: [row], usage: [{ remaining: 44 }, { name, remaining: 0 }] };
    assert.equal(missionSummary(data, first).lowest.model, model);
  }
});

test("Usage identifies a model-only Claude window only for the matching saved reading", () => {
  const asOf = "2026-12-11T20:15:00+00:00";
  const data = { usage: [{ name: "Anthropic", remaining: 36, asOf }] };
  const reading = (id, remaining, available) => ({
    id,
    remaining_pct: remaining,
    available_pct: available,
    observed_at: "2026-12-11T20:15:00Z",
  });
  const model = (...windows) =>
    missionSummary(data, undefined, [{ worker: "claude", windows }]).lowest.model;
  const weekly = reading("claude-seven-day", 36, 36);
  const opus = reading("claude-seven-day-opus", 36, 25);
  const expired = { ...reading("claude-seven-day-sonnet", 9, 1), reset_passed: true };
  assert.equal(model(weekly, opus, expired), "Claude Opus");
  assert.equal(model(weekly, reading("claude-seven-day-sonnet", 36, 10)), "Claude Sonnet");
  assert.equal(model(weekly, reading("claude-seven-day-haiku", 36, 10)), "Claude Haiku");
  assert.equal(model(weekly, reading("claude-provider-block", 0, 0)), "Claude · shared");
  assert.equal(model({ ...opus, observed_at: "2026-12-11T20:16:00Z" }), "Claude");
  assert.equal(model({ ...opus, remaining_pct: 35 }), "Claude");
  assert.equal(model(reading("claude-seven-day-private-label", 36, 25)), "Claude");
});

test("no run or invalid readings are unknown and invalid selectors never start a lookup", async () => {
  const summary = missionSummary({ tasks: [row], usage: [{ remaining: -1 }] }, first);
  for (const key of ["task", "lowest", "working", "review", "blocked", "memories", "questions"])
    assert.equal(summary[key], null);
  for (const params of [[first, "more"], [{ id: first }], [false], ["../path"], [null]])
    assert.equal(await getMissionSummary(...params), null);
});

function fixture() {
  const pending = [],
    children = [],
    timers = new Set();
  const element = () => {
    const listeners = {};
    const node = {
      isConnected: true,
      style: { setProperty() {} },
      dataset: {},
      addEventListener: (key, fn) => {
        listeners[key] = fn;
      },
      setAttribute: (key, value) => {
        node[key] = value;
      },
      focus: () => {
        document.activeElement = node;
      },
      append: (child) => {
        children.push(child);
      },
      contains: (child) => child === $("workerClose"),
      remove: () => {
        node.isConnected = false;
        children.splice(children.indexOf(node), 1);
      },
      click: () => listeners.click(),
      listeners,
    };
    return node;
  };
  const slots = {},
    $ = (id) => (slots[id] ??= element());
  const document = { ...element(), createElement: element };
  const window = {
    ...element(),
    openWhisprVisualizer: {
      getMissionSummary: (id) => new Promise((resolve) => pending.push({ id, resolve })),
    },
  };
  const camera = new THREE.PerspectiveCamera(32, 1.5, 0.1, 40);
  camera.position.z = 7.5;
  camera.updateMatrixWorld(true);
  const helpers = [first, second].map((job, index) => {
    const root = new THREE.Group();
    root.position.x = index ? 2 : -2;
    root.scale.setScalar(0.3);
    return {
      root,
      id: "orchestrator:" + job,
      name: "Codex",
      index,
      state: { palette: { highlight: "#fcf" } },
      dispatch: { provider: "codex", active: true },
    };
  });
  const source = fs.readFileSync(
    path.join(__dirname, "../../ui/readback-avatar/worker-inspector.js"),
    "utf8"
  );
  const inspector = vm.runInNewContext(source + "\nworkerInspector;", {
    THREE,
    $,
    camera,
    window,
    document,
    innerWidth: 1200,
    innerHeight: 800,
    clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    speakerVisuals: { helpers, onReset() {} },
    setTimeout(fn) {
      timers.add(fn);
      return fn;
    },
    clearTimeout(fn) {
      timers.delete(fn);
    },
  });
  inspector.update();
  return { $, children, document, helpers, inspector, pending, timers, window };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("projected buttons follow motion and inspect exact identities, with accessible fixed navigation", async () => {
  const { $, children, document, helpers, inspector, pending, timers, window } = fixture();
  assert.equal(children.length, 2);
  const anchor = children[0].style.transform;
  helpers[0].root.position.x = -1;
  inspector.update();
  assert.notEqual(children[0].style.transform, anchor);
  children[0].click();
  assert.equal(document.activeElement, $("workerClose"));
  assert.equal($("workerDetail").hidden, false);
  assert.equal($("workerModel").textContent, "Not reported");
  $("workerNext").click();
  assert.deepEqual(
    pending.map(({ id }) => id),
    [first, second]
  );
  pending[1].resolve({ task: { ...row, id: second, title: "Current job" } });
  await flush();
  pending[0].resolve({ task: row });
  await flush();
  assert.equal($("workerTask").textContent, "Current job");
  assert.equal($("workerModel").textContent, "Observed model");
  assert.equal($("workerElapsed").textContent, "1m 27s");
  assert.equal($("workerProgress").textContent, "2 updates");
  assert.equal(timers.size, 1);
  window.listeners.keydown({ key: "Escape", preventDefault() {} });
  assert.equal($("workerDetail").hidden, true);
  assert.equal(document.activeElement, children[0]);
  assert.equal(timers.size, 0);
});

test("unmatched providers, expired dispatches and reused GPU slots cannot leak old details", async () => {
  const { $, helpers, inspector, pending, timers } = fixture();
  $("workerList").click();
  pending[0].resolve({ task: { ...row, worker: "grok" } });
  await flush();
  assert.equal($("workerModel").textContent, "Not reported");
  helpers[0].id = "orchestrator:" + "f".repeat(32);
  inspector.update();
  assert.equal($("workerDetail").hidden, true);
  assert.equal(timers.size, 0);
  for (const helper of helpers) helper.root.visible = false;
  inspector.update();
  assert.equal($("workerList").hidden, true);
});
