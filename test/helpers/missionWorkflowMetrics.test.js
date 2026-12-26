const test = require("node:test");
const assert = require("node:assert/strict");
const esbuild = require("esbuild");
const { outputFiles } = esbuild.buildSync({
  entryPoints: [require.resolve("../../src/components/mission/workflowMetrics.ts")],
  format: "iife",
  globalName: "metrics",
  write: false,
});
const { summarizeWorkflow } = require("node:vm").runInNewContext(outputFiles[0].text + "\nmetrics");
const vectors = [
  {
    name: "latest outcome and first unfinished",
    ids: ["a", "b", "c"],
    attempts: [
      { stepId: "a", outcome: "done", elapsedMs: 10, at: 1 },
      { stepId: "b", outcome: "done", elapsedMs: 4, at: 2 },
      { stepId: "b", outcome: "blocked", elapsedMs: 6, at: 3 },
    ],
    want: {
      completedSteps: 1,
      totalSteps: 3,
      attempts: 3,
      blocked: 1,
      skipped: 0,
      measured: 3,
      elapsedMs: 20,
      successRate: 2 / 3,
      nextStepId: "b",
    },
  },
  {
    name: "retries and earlier blocked stay in totals",
    ids: ["a", "b"],
    attempts: [
      { stepId: "a", outcome: "blocked", elapsedMs: 1, at: 1 },
      { stepId: "a", outcome: "blocked", elapsedMs: 1, at: 2 },
      { stepId: "a", outcome: "done", elapsedMs: 2, at: 3 },
    ],
    want: {
      completedSteps: 1,
      totalSteps: 2,
      attempts: 3,
      blocked: 2,
      skipped: 0,
      measured: 3,
      elapsedMs: 4,
      successRate: 1 / 3,
      nextStepId: "b",
    },
  },
  {
    name: "ignore unknown and corrupt; zero elapsed is measured",
    ids: ["a"],
    attempts: [
      { stepId: "x", outcome: "done", elapsedMs: 99, at: 1 },
      { stepId: "a", outcome: "done", elapsedMs: -1, at: 2 },
      { stepId: "a", outcome: "done", elapsedMs: NaN, at: 3 },
      { stepId: "a" },
      { stepId: "a", outcome: "skipped", elapsedMs: 0, at: 4 },
    ],
    want: {
      completedSteps: 0,
      totalSteps: 1,
      attempts: 1,
      blocked: 0,
      skipped: 1,
      measured: 1,
      elapsedMs: 0,
      successRate: null,
      nextStepId: "a",
    },
  },
  {
    name: "null elapsed and rate; all steps complete",
    ids: ["a"],
    attempts: [{ stepId: "a", outcome: "done", elapsedMs: null, at: 0 }],
    want: {
      completedSteps: 1,
      totalSteps: 1,
      attempts: 1,
      blocked: 0,
      skipped: 0,
      measured: 0,
      elapsedMs: null,
      successRate: 1,
      nextStepId: null,
    },
  },
];
for (const v of vectors)
  test(v.name, () => assert.deepEqual({ ...summarizeWorkflow(v.ids, v.attempts) }, v.want));
test("duplicate step IDs count once", () =>
  assert.equal(summarizeWorkflow(["a", "a"], []).totalSteps, 1));
