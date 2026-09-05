const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

test("archive retains overflow across restart and loads bounded oldest-first pages", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-readback-archive-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = new ReadbackArchive(dir);
  for (let i = 0; i < 6; i++)
    archive.save({ id: randomUUID(), text: `Reply ${i}`, receivedAt: i, kind: "codex" });
  const restarted = new ReadbackArchive(dir);
  assert.equal(restarted.count, 6);
  const first = restarted.load(2);
  assert.deepEqual(
    first.map((item) => item.text),
    ["Reply 0", "Reply 1"]
  );
  assert.equal(restarted.count, 6, "loading alone must not delete durable replies");
  const next = restarted.load(2, new Set(first.map((item) => item.archiveKey)));
  assert.deepEqual(
    next.map((item) => item.text),
    ["Reply 2", "Reply 3"]
  );
  restarted.remove(first[0].archiveKey);
  assert.equal(restarted.count, 5);
  assert.throws(() => restarted.remove("../private.json"));
});
