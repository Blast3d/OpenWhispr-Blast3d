const test = require("node:test");
const assert = require("node:assert/strict");
const { runInNewContext } = require("node:vm");
const { buildSync } = require("esbuild");

const bundle = buildSync({
  entryPoints: [require.resolve("../../src/components/mission/workflowLogic.ts")],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "workflows",
}).outputFiles[0].text;

function fixture() {
  const storage = new Map();
  const localStorage = {
    getItem: (key) => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
  };
  const api = runInNewContext(bundle + "\nworkflows", { localStorage });
  return { ...api, localStorage };
}

test("workflows restore the selected plan and timer for only the matching project", () => {
  const api = fixture();
  const rows = api.loadWorkflows("Housing", "Publish survey");
  const w = rows.items[1];
  w.startedAt = 100;
  w.cursor = w.steps[2].id;
  w.briefId = "private";
  rows.selected = w.id;
  assert.ok(api.saveWorkflows("Housing", rows, rows.raw).raw);
  const restored = api.loadWorkflows("Housing", "Another run");
  assert.equal(restored.selected, w.id);
  const active = restored.items[1];
  assert.equal(active.goal, "Publish survey");
  assert.equal(active.startedAt, 100);
  assert.equal(active.briefId, "private");
  assert.equal(api.progress(active).step.destination, "Prepare prompt");
  assert.equal(api.progress(active).metrics.attempts, 0);
  const other = api.loadWorkflows("Apartment", "Separate objective");
  assert.equal(other.items[0].goal, "Separate objective");
  assert.ok(!JSON.stringify(other).includes("private"));
  assert.match(api.saveWorkflows("Housing", other, rows.raw).error, /changed elsewhere/);
  api.localStorage.setItem = () => {
    throw Error("Quota exceeded");
  };
  assert.match(api.saveWorkflows("Housing", other, restored.raw).error, /Could not save/);
  assert.equal(api.loadWorkflows("Housing", "").selected, w.id);
});

test("voice lookup requires one exact normalized name and only defined destinations can load", () => {
  const api = fixture();
  const rows = api.loadWorkflows("Voice", "Goal");
  const w = rows.items[0];
  assert.equal(api.findWorkflow(rows.items, "PROJECT   delivery!"), w);
  assert.equal(api.findWorkflow(rows.items, "project"), undefined);
  const duplicate = { ...w, name: "Project delivery?", id: "duplicate" };
  assert.match(api.validationError(rows.items, duplicate), /distinct name/);
  assert.equal(api.findWorkflow([...rows.items, duplicate], w.name), undefined);
  assert.match(api.validationError(rows.items, { ...w, goal: " " }), /goal/);
  assert.match(api.validationError(rows.items, { ...w, steps: [] }), /step/);
  for (const bad of [
    { ...w, startedAt: Number.MAX_SAFE_INTEGER },
    { ...w, log: [null] },
    { ...w, steps: [w.steps[0], w.steps[0]] },
    { ...w, steps: [{ ...w.steps[0], destination: "Run command" }] },
  ]) {
    const raw = JSON.stringify({ selected: w.id, items: [bad] });
    api.localStorage.setItem("mc.workflows.v1.Voice", raw);
    assert.equal(api.loadWorkflows("Voice", "Goal"), null);
    assert.equal(api.localStorage.getItem("mc.workflows.v1.Voice"), raw);
  }
});

test("tracked goals expose only current project claims and validated status counts", () => {
  const api = fixture();
  const goal = {
    id: "one",
    claims: [
      { revision: 1, text: "Original" },
      { revision: 2, text: "Current goal" },
    ],
    evidence: [
      {
        id: "a",
        seq: 0,
        revision: 2,
        description: "Check",
        sourceRef: "Demo",
        outcome: "pass",
        recordedAt: "2026-07-10T12:00:00Z",
      },
    ],
    requests: [],
    retractions: [],
    nextSeq: 1,
  };
  api.localStorage.setItem("mc.goals.v1.Voice", JSON.stringify([goal]));
  assert.equal(api.trackedGoals("Voice").choices[0], "Current goal");
  assert.match(api.trackedGoals("Voice").summary, /1\/1 goals supported/);
  assert.equal(api.trackedGoals("Elsewhere").choices.length, 0);
  api.localStorage.setItem("mc.goals.v1.Voice", "invalid");
  assert.match(api.trackedGoals("Voice").summary, /unavailable/);
});

test("blocked steps retry and skipped work returns before completion without inflating success", () => {
  const api = fixture();
  let w = api.starter("Validate the handoff");
  const finish = (outcome, at) => {
    w = api.recordOutcome(w, api.progress(w).step, outcome, "  Result  ", "Evidence", at);
  };
  assert.equal(api.progress(w).step.destination, "Workshop");
  w.startedAt = 10;
  finish("blocked", 120);
  assert.equal(api.progress(w).step.destination, "Workshop");
  assert.equal(w.log[0].elapsedMs, 110);
  assert.equal(w.log[0].note, "Result");
  assert.equal(w.log[0].evidence, "Evidence");
  finish("done", 130);
  assert.equal(w.log[1].elapsedMs, null);
  assert.equal(api.progress(w).step.destination, "Goals");
  finish("skipped", 150);
  assert.equal(api.progress(w).step.destination, "Prepare prompt");
  finish("done", 160);
  assert.equal(api.progress(w).step.destination, "Run controls");
  finish("done", 170);
  assert.equal(api.progress(w).step.destination, "Goals");
  w.startedAt = 200;
  finish("done", 180);
  const { metrics, step } = api.progress(w);
  assert.equal(step, undefined);
  assert.equal(metrics.completedSteps, 4);
  assert.equal(metrics.successRate, 4 / 5);
  assert.equal(metrics.attempts, 6);
  assert.equal(metrics.measured, 1);
  assert.equal(metrics.elapsedMs, 110);
  assert.equal(metrics.skipped, 1);
  assert.equal(metrics.blocked, 1);
});

test("renaming retains progress, changing the goal or order starts a new pass with an intact log", () => {
  const api = fixture();
  const w = api.starter("First");
  const done = api.recordOutcome(w, w.steps[0], "done", "Evidence", "Counts", 1);
  const renamed = api.setPlan({ ...done, name: "  Revised name " }, done);
  assert.equal(renamed.name, "Revised name");
  assert.equal(api.progress(renamed).metrics.completedSteps, 1);
  for (const next of [
    api.setPlan({ ...done, goal: "Second" }, done),
    api.setPlan({ ...done, steps: [...done.steps].reverse() }, done),
    api.startOver(done),
  ]) {
    assert.equal(api.progress(next).metrics.attempts, 0);
    assert.equal(next.log[0].note, "Evidence");
    assert.equal(api.progress(next).step.id, next.steps[0].id);
  }
});

test("prompt drafts carry the goal, current step and recorded counts without raw task text", () => {
  const api = fixture();
  const w = api.starter("Improve dictation");
  assert.equal(api.runEvidence({}), "No run selected");
  const evidence = api.runEvidence({
    run: { title: "Audio check" },
    tasks: ["done", "blocked", "failed", "review", "stale", "timeout", "rejected"].map(
      (status) => ({
        status,
        title: "private task",
      })
    ),
    warnings: ["private warning"],
  });
  const draft = api.preparePrompt("Voice", w, w.steps[0], evidence);
  for (const text of [
    "Voice",
    w.goal,
    w.steps[0].title,
    "1/7 tasks done",
    "1 blocked, 1 timed out, 1 stale, 1 failed",
    "1 rejected in review",
    "1 awaiting review",
    "Some records unavailable",
  ])
    assert.ok(draft.includes(text), text);
  assert.doesNotMatch(draft, /private|Reviewed Workshop brief/);
  assert.match(api.preparePrompt("Voice", w, w.steps[0], evidence, "Test brief"), /Test brief/);
});
