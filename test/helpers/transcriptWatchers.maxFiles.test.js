const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { IncrementalJsonlReader } = require("../../src/helpers/incrementalJsonlReader");
const codexReadbackWatcher = require("../../src/helpers/codexReadbackWatcher");
const { ClaudeActivityWatcher } = require("../../src/helpers/claudeActivityWatcher");

test("Codex and Claude readers keep more than 64 session files", () => {
  assert.equal(codexReadbackWatcher.reader.maxFiles, 2048);
  assert.equal(new ClaudeActivityWatcher({ platform: "linux" }).reader.maxFiles, 2048);
});

test("a completion is still delivered after 64 other files when maxFiles is 2048", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-jsonl-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const parent = path.join(dir, "parent.jsonl");
  fs.writeFileSync(parent, '{"type":"session_meta","payload":{}}\n');
  const reader = new IncrementalJsonlReader({ maxFiles: 2048 });
  reader.poll(parent, () => {
    throw new Error("parent seed line should be skipped as history");
  });

  for (let i = 0; i < 64; i += 1) {
    const extra = path.join(dir, `other-${i}.jsonl`);
    fs.writeFileSync(extra, `{"i":${i}}\n`);
    reader.poll(extra, () => {});
  }

  fs.appendFileSync(parent, '{"type":"task_complete","text":"the answer"}\n');
  const received = [];
  reader.poll(parent, (line) => received.push(line));
  assert.deepEqual(received, ['{"type":"task_complete","text":"the answer"}']);
});
