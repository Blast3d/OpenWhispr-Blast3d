const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("JSONL reader baselines without loading history and reads only bounded appended bytes", (t) => {
  const { IncrementalJsonlReader } = require("../../src/helpers/incrementalJsonlReader");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-jsonl-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "session.jsonl");
  const historical = JSON.stringify({ type: "session_meta", payload: { id: "session" } }) + "\n";
  fs.writeFileSync(file, historical + "old\n".repeat(100000));
  const reads = [];
  const io = Object.create(fs);
  io.readSync = (fd, buffer, offset, length, position) => {
    reads.push({ length, position });
    return fs.readSync(fd, buffer, offset, length, position);
  };
  const reader = new IncrementalJsonlReader({ fs: io, chunkBytes: 32, maxReadBytes: 64 });
  const lines = [];
  reader.poll(file, (line) => lines.push(line));
  assert.equal(lines.length, 0);
  assert.ok(reads.every((read) => read.length <= 32));
  const previousSize = fs.statSync(file).size;
  reads.length = 0;
  const appended = Buffer.from(JSON.stringify({ text: "Hello 🎧 café" }) + "\n");
  const split = appended.indexOf(Buffer.from("🎧")) + 2;
  fs.appendFileSync(file, appended.subarray(0, split));
  reader.poll(file, (line) => lines.push(line));
  assert.equal(lines.length, 0);
  fs.appendFileSync(file, appended.subarray(split));
  reader.poll(file, (line) => lines.push(line));
  assert.equal(JSON.parse(lines[0]).text, "Hello 🎧 café");
  assert.ok(reads.every((read) => read.position >= previousSize));
});

test("JSONL reader bounds incomplete lines, cached files and per-poll backlog", (t) => {
  const { IncrementalJsonlReader } = require("../../src/helpers/incrementalJsonlReader");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-jsonl-bounds-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const reader = new IncrementalJsonlReader({
    maxFiles: 2,
    chunkBytes: 16,
    maxReadBytes: 32,
    maxLineBytes: 24,
  });
  const lines = [];
  for (let i = 0; i < 5; i++) {
    const file = path.join(dir, `${i}.jsonl`);
    fs.writeFileSync(file, "");
    reader.poll(file, () => {});
  }
  assert.equal(reader.files.size, 2);
  const file = path.join(dir, "4.jsonl");
  fs.appendFileSync(file, "x".repeat(100) + '\n{"ok":true}\n');
  let result = reader.poll(file, (line) => lines.push(line));
  assert.equal(result.hasMore, true);
  while (result.hasMore) result = reader.poll(file, (line) => lines.push(line));
  assert.deepEqual(lines, ['{"ok":true}']);
  assert.ok(result.state.tail.length <= 24);
  reader.clear();
  assert.equal(reader.files.size, 0);
});
