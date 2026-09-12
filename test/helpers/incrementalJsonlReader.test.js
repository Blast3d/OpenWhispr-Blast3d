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

test("optional session metadata spans bounded polls without replaying historical replies", (t) => {
  const { IncrementalJsonlReader } = require("../../src/helpers/incrementalJsonlReader");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-jsonl-owner-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "session.jsonl");
  const owner = { padding: "x".repeat(70 * 1024), id: "helper", source: "subagent" };
  const meta = (payload) => JSON.stringify({ type: "session_meta", payload }) + "\n";
  fs.writeFileSync(file, meta(owner) + "historical reply\n".repeat(10000));
  let bytesRead = 0;
  const io = Object.create(fs);
  io.readSync = (fd, buffer, offset, length, position) => {
    assert.ok(length <= 4096);
    const count = fs.readSync(fd, buffer, offset, length, position);
    bytesRead += count;
    return count;
  };
  const reader = new IncrementalJsonlReader({
    fs: io,
    readSessionMetadata: true,
    chunkBytes: 4096,
    maxReadBytes: 16384,
    maxLineBytes: 96 * 1024,
  });
  const lines = [];
  const poll = () => {
    bytesRead = 0;
    const result = reader.poll(file, (line) => lines.push(line));
    assert.ok(bytesRead <= 16384);
    return result;
  };
  let result = poll();
  assert.equal(result.state.metadataHeader.status, "pending");
  while (result.hasMore) result = poll();
  assert.equal(result.state.metadataHeader.status, "complete");
  assert.deepEqual(result.state.metadata, owner);
  assert.deepEqual(lines, []);
  fs.appendFileSync(file, meta({ id: "parent", source: "vscode" }) + "new reply\n");
  result = poll();
  assert.deepEqual(lines, [meta({ id: "parent", source: "vscode" }).trim(), "new reply"]);
  assert.equal(result.state.metadata.id, "helper");
});

test("a partial baseline header finishes before appended events are delivered", (t) => {
  const { IncrementalJsonlReader } = require("../../src/helpers/incrementalJsonlReader");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-jsonl-header-split-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "session.jsonl");
  const header = JSON.stringify({ type: "session_meta", payload: { source: "subagent" } }) + "\n";
  fs.writeFileSync(file, header.slice(0, 25));
  const reader = new IncrementalJsonlReader({ readSessionMetadata: true });
  const lines = [];
  let result = reader.poll(file, (line) => lines.push(line));
  assert.equal(result.state.metadataHeader.status, "pending");
  assert.equal(result.hasMore, false);
  fs.appendFileSync(file, header.slice(25, -1));
  result = reader.poll(file, (line) => lines.push(line));
  assert.equal(result.state.metadataHeader.status, "pending");
  assert.equal(result.hasMore, false);
  assert.deepEqual(lines, []);
  fs.appendFileSync(file, "\nnew reply\n");
  result = reader.poll(file, (line, state) => {
    assert.equal(state.metadata.source, "subagent");
    lines.push(line);
  });
  assert.equal(result.state.metadataHeader.status, "complete");
  assert.deepEqual(lines, ["new reply"]);
});

test("unknown oversized headers are bounded and distinguished from absent legacy metadata", (t) => {
  const { IncrementalJsonlReader } = require("../../src/helpers/incrementalJsonlReader");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-jsonl-header-limit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const reader = new IncrementalJsonlReader({ readSessionMetadata: true, maxLineBytes: 32 });
  const oversized = path.join(dir, "oversized.jsonl");
  fs.writeFileSync(oversized, "x".repeat(100) + "\n");
  let result = reader.poll(oversized, () => assert.fail("No historical replay"));
  assert.equal(result.state.metadataHeader.status, "invalid");
  assert.equal(result.state.metadataHeader.tail.length, 0);
  const legacy = path.join(dir, "legacy.jsonl");
  fs.writeFileSync(legacy, '{"type":"event_msg"}\n');
  result = reader.poll(legacy, () => assert.fail("No historical replay"));
  assert.equal(result.state.metadataHeader.status, "absent");
});

test("truncating a pending header discards its separate metadata cursor", (t) => {
  const { IncrementalJsonlReader } = require("../../src/helpers/incrementalJsonlReader");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-jsonl-header-truncate-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "session.jsonl");
  const meta = (payload) => JSON.stringify({ type: "session_meta", payload }) + "\n";
  const reader = new IncrementalJsonlReader({ readSessionMetadata: true });
  fs.writeFileSync(file, "");
  reader.poll(file, () => {});
  fs.appendFileSync(file, meta({ padding: "x".repeat(80), source: "subagent" }).slice(0, 100));
  let result = reader.poll(file, () => assert.fail("No partial header delivery"));
  assert.equal(result.state.metadataHeader.status, "pending");
  assert.equal(result.state.offset, 0);
  fs.writeFileSync(file, meta({ source: "vscode" }));
  result = reader.poll(file, () => assert.fail("No historical replay after truncation"));
  assert.equal(result.state.metadata.source, "vscode");
  const lines = [];
  fs.appendFileSync(file, "new reply\n");
  reader.poll(file, (line) => lines.push(line));
  assert.deepEqual(lines, ["new reply"]);
});
