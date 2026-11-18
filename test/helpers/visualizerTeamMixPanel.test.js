const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("Team mix links to the same workspace control as the other dashboard cards", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "../../src/public/readback-visualizer/index.html"), "utf8");
  assert.match(html, /data-workspace-dashboard="team-mix"/);
  assert.doesNotMatch(html, /id="teamMixPanel"|function teamMixRebalance/);
});
