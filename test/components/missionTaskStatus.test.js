const test = require("node:test");
const assert = require("node:assert/strict");
const { runInNewContext } = require("node:vm");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { buildSync } = require("esbuild");

function component(name) {
  const { outputFiles } = buildSync({
    entryPoints: [require.resolve("../../src/components/mission/" + name + ".tsx")],
    bundle: true,
    write: false,
    format: "cjs",
    jsx: "automatic",
    packages: "external",
    platform: "node",
  });
  return runInNewContext(outputFiles[0].text + "\nmodule.exports.default", { module: {}, require });
}

const Overview = component("Overview");
const DependencyMap = component("DependencyMap");

function assignments(statuses) {
  return statuses.map((status, i) => ({
    id: String(i),
    status,
    worker: "worker" + i,
    title: "item" + i,
    dependencies: [],
    elapsed: status === "timeout" ? 541 : 42,
  }));
}

function overview(tasks) {
  const data = { tasks, brain: {}, usage: [], memories: [] };
  return renderToStaticMarkup(createElement(Overview, { data }));
}

test("orbit prioritizes active jobs and keeps unknown and already reviewed results out of the first six", () => {
  const tasks = assignments([
    "unknown",
    "rejected",
    "done",
    "stale",
    "timeout",
    "failed",
    "blocked",
    "review",
    "queued",
    "working",
    "working",
  ]);
  const markup = overview(tasks);
  const satellites = [...markup.matchAll(/<button [^>]*class="ao-sat[^>]*aria-label="([^"]+)"/g)];
  assert.deepEqual(
    satellites.map((match) => match[1]),
    [
      "worker9: item9, working, 42s",
      "worker10: item10, working, 42s",
      "worker8: item8, queued, 42s",
      "worker7: item7, review, 42s",
      "worker6: item6, blocked, 42s",
      "worker4: item4, timeout, 9m 01s",
    ]
  );
  assert.equal(markup.match(/class="ao-d ao-p"/g).length, 2);
  assert.match(markup, /1 blocked, 1 timed out, 1 stale, 1 failed/);
  assert.match(markup, /Remaining tasks \(5\)/);
  assert.match(markup, /worker1: item1, rejected, 42s/);
  assert.equal(tasks[0].status, "unknown");
});

test("compact orbit and dependency map distinguish stale, timeout and review rejection", () => {
  const tasks = assignments(["stale", "timeout", "rejected", "failed"]);
  const markup = overview(tasks);
  assert.doesNotMatch(markup, /class="ao-d ao-p"/);
  assert.match(markup, /1 timed out, 1 stale, 1 failed/);
  const map = renderToStaticMarkup(createElement(DependencyMap, { run: "sample", tasks }));
  for (const { status } of tasks) {
    assert.ok(markup.includes(">" + status + "</span>"), status);
    assert.ok(map.includes("mcdm-node s-" + status), status);
  }
});

test("team and memory cards keep declined work separate from execution failures", () => {
  const TeamAnalysis = component("TeamAnalysis");
  const mix = { targets: {}, weights: {}, tolerance: 5 };
  const history = [
    ["failed", null, "Connection lost"],
    ["rejected", false, "Draft"],
    ["failed", false, "Draft"],
    ["done", true, "Revision"],
    ["review", null, "Review"],
    ["stale", null, "Stale"],
    ["timeout", null, "Timeout"],
  ].map(([status, accepted, title]) => ({
    status,
    accepted,
    title,
    model: "test-model",
    category: "test",
    recall: 0,
  }));
  const render = (impact) =>
    renderToStaticMarkup(createElement(TeamAnalysis, { history, mix, impact }));
  const team = render(false);
  const memory = render(true);
  for (const html of [team, memory]) {
    assert.match(html, /Execution failures 1</);
    assert.match(html, /Rejected in review 2</);
  }
  assert.match(team, /Acceptance 33% \(1\/3\)/);
  assert.doesNotMatch(memory, /Draft \(2\)/);
});
