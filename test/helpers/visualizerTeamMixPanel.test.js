const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "../..");
// Shared with the orchestrator's team_mix.rebalance and the viewer panel.
const VECTORS = JSON.parse(fs.readFileSync(path.join(__dirname, "teamMixVectors.json"), "utf8"));

function loadPanel() {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "examples/readback-avatar/team-mix-panel.js"), "utf8"), {
    window,
    document: { getElementById: () => null },
  });
  return window.visualizerTeamMix;
}

test("the visualizer slider rebalance matches the orchestrator contract", () => {
  const { rebalance } = loadPanel();
  for (const vector of VECTORS) {
    const result = rebalance(vector.shares, vector.family, vector.value);
    assert.deepEqual({ ...result }, vector.expected, JSON.stringify(vector));
    assert.equal(Object.values(result).reduce((sum, value) => sum + value, 0), 100);
  }
});

test("the bundled page carries the Team mix card and in-page panel", () => {
  const page = fs.readFileSync(path.join(ROOT, "src/public/readback-visualizer/index.html"), "utf8");
  assert.equal(page.split('id="teamMixCard"').length, 2);
  assert.match(page, /id="teamMixPanel" role="dialog"/);
  assert.match(page, /if \(id === "team-mix"\) continue;/);
  assert.match(page, /window\.visualizerTeamMix = \{ rebalance: teamMixRebalance \}/);
  // Labels from local configuration are set as text, never parsed as markup.
  assert.doesNotMatch(page, /tier\.innerHTML/);
});
