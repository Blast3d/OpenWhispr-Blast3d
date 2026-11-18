const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { AgentActivity } = require("../../src/helpers/agentActivity");
const { GrokActivity } = require("../../src/helpers/grokActivity");
const { AntigravityActivityWatcher } = require("../../src/helpers/antigravityActivityWatcher");
const { GrokActivityWatcher } = require("../../src/helpers/grokActivityWatcher");
const uuid = "12345678-1234-1234-1234-123456789abc";
const uuid2 = "12345678-1234-1234-1234-123456789def";
const reply = (text) => {
  const bytes = Buffer.from(text),
    body = Buffer.concat([Buffer.from([10, bytes.length]), bytes]);
  return Buffer.concat([Buffer.from([8, 15, 162, 1, body.length]), body]);
};

test("Grok retries a new public update when session metadata arrives afterwards", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-grok-metadata-"));
  const location = path.join(dir, "project", uuid);
  fs.mkdirSync(location, { recursive: true });
  const file = path.join(location, "updates.jsonl");
  fs.writeFileSync(
    file,
    JSON.stringify({
      timestamp: 1793228400000,
      method: "session/update",
      params: {
        sessionId: uuid,
        _meta: { eventId: "one" },
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Fresh reply" },
        },
      },
    }) + "\n"
  );
  const activity = new GrokActivity(),
    watcher = new GrokActivityWatcher({ directory: dir, activity, delayMs: 0 });
  watcher.running = true;
  watcher.startedAt = Date.now() - 1000;
  t.after(() => {
    watcher.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  watcher.readFile({ file, id: uuid });
  assert.equal(activity.snapshot().entries.length, 0);
  const metadata = path.join(location, "summary.json");
  fs.writeFileSync(
    metadata,
    JSON.stringify({ info: { id: uuid, cwd: "C:\\project" }, session_kind: "headless" })
  );
  watcher.onChange(path.relative(dir, metadata));
  const deadline = Date.now() + 1500;
  while (!activity.snapshot().entries.length && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(activity.snapshot().entries[0]?.text, "Fresh reply");
});

function database(file, id = uuid, source = 22) {
  const writer = new DatabaseSync(file);
  writer.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE trajectory_meta(cascade_id TEXT,source INTEGER);
    CREATE TABLE parent_references(idx INTEGER);
    CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,status INTEGER,step_payload BLOB,render_info BLOB);`);
  writer.prepare("INSERT INTO trajectory_meta VALUES(?,?)").run(id, source);
  return writer;
}

function readOnly(file) {
  const db = new DatabaseSync(file, { readOnly: true, timeout: 25 });
  const convert = (row) =>
    row &&
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        value instanceof Uint8Array ? Buffer.from(value) : value,
      ])
    );
  return {
    exec: (sql) => db.exec(sql),
    close: () => db.close(),
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        all: (...args) => stmt.all(...args).map(convert),
        get: (...args) => convert(stmt.get(...args)),
      };
    },
  };
}

test("AG baselines old rows, observes WAL streaming updates once, and preserves clear", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-ag-activity-"));
  const writer = database(path.join(dir, uuid + ".db"));
  writer.prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)").run(1, reply("Old reply"));
  const activity = new AgentActivity("AG");
  let opens = 0,
    closes = 0;
  const watcher = new AntigravityActivityWatcher({
    directory: dir,
    activity,
    intervalMs: 60000,
    openDatabase(file) {
      opens++;
      const db = readOnly(file);
      return {
        ...db,
        close() {
          closes++;
          db.close();
        },
      };
    },
  });
  t.after(() => {
    watcher.stop();
    writer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(watcher.start(), true);
  assert.equal(activity.snapshot().entries.length, 0);
  writer.prepare("UPDATE steps SET step_payload=? WHERE idx=1").run(reply("New public reply"));
  watcher.poll();
  assert.equal(activity.snapshot().entries[0].text, "New public reply");
  writer
    .prepare("UPDATE steps SET step_payload=? WHERE idx=1")
    .run(reply("New public reply, continued"));
  watcher.poll();
  assert.equal(activity.snapshot().entries.length, 1);
  assert.match(activity.snapshot().entries[0].text, /continued/);
  const sequence = activity.sequence;
  watcher.poll();
  assert.equal(activity.sequence, sequence);
  activity.clear();
  watcher.poll();
  assert.equal(activity.snapshot().entries.length, 0);
  assert.equal(opens, closes, "every readonly handle is closed");
  watcher.stop();
  assert.equal(watcher.timer, null);
  assert.equal(activity.snapshot().sessions.length, 0);
});

test("AG rejects non-VS Code roots, child trajectories, oversized rows and file replacements", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-ag-boundary-"));
  const writers = [];
  const activity = new AgentActivity("AG");
  const watcher = new AntigravityActivityWatcher({
    directory: dir,
    activity,
    intervalMs: 60000,
    openDatabase: readOnly,
  });
  t.after(() => {
    watcher.stop();
    for (const writer of writers) writer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  watcher.start();
  const file = path.join(dir, uuid + ".db"),
    writer = database(file);
  writers.push(writer);
  writer.prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)").run(1, reply("Fresh public reply"));
  watcher.poll();
  assert.equal(
    activity.snapshot().entries.length,
    1,
    "new files after start are not baselined away"
  );
  const other = database(path.join(dir, uuid2 + ".db"), uuid2, 16);
  writers.push(other);
  other.prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)").run(1, reply("Private child output"));
  watcher.poll();
  assert.equal(activity.snapshot().sessions.length, 1);
  writer.prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)").run(2, Buffer.alloc(300000));
  watcher.poll();
  assert.equal(activity.snapshot().entries.length, 1);
  writer.close();
  writers.splice(writers.indexOf(writer), 1);
  fs.renameSync(file, path.join(dir, "replaced.db"));
  const replacement = database(file);
  writers.push(replacement);
  replacement
    .prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)")
    .run(1, reply("Replacement history"));
  watcher.poll();
  assert.equal(activity.snapshot().entries.length, 1, "replacement starts a new baseline");
});

test("Grok tails only bound public session updates, combines chunks, and cleans up on stop", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-grok-activity-"));
  const location = path.join(dir, "encoded-project", uuid);
  fs.mkdirSync(location, { recursive: true });
  const file = path.join(location, "updates.jsonl");
  fs.writeFileSync(file, "");
  fs.writeFileSync(
    path.join(location, "summary.json"),
    JSON.stringify({ info: { id: uuid, cwd: "C:\\project" }, session_kind: "headless" })
  );
  const activity = new GrokActivity(),
    watcher = new GrokActivityWatcher({ directory: dir, activity, delayMs: 60000 });
  watcher.running = true;
  watcher.startedAt = Date.now() + 1000;
  const resolved = watcher.resolveFile(path.relative(dir, file));
  t.after(() => {
    watcher.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  watcher.readFile(resolved);
  const record = (event, text, kind = "agent_message_chunk") =>
    JSON.stringify({
      timestamp: "2026-10-28T23:00:00Z",
      method: "session/update",
      params: {
        sessionId: uuid,
        _meta: { eventId: event, promptId: "p1", streamStartMs: 1 },
        update: { sessionUpdate: kind, content: { type: "text", text } },
      },
    }) + "\n";
  fs.appendFileSync(
    file,
    record("e1", "Hello ") +
      record("e2", "PRIVATE THOUGHT", "agent_thought_chunk") +
      record("e3", "world")
  );
  watcher.readFile(resolved);
  assert.equal(activity.snapshot().entries.length, 1);
  assert.equal(activity.snapshot().entries[0].text, "Hello world");
  const sequence = activity.sequence;
  watcher.readFile(resolved);
  assert.equal(activity.sequence, sequence);
  activity.clear();
  watcher.readFile(resolved);
  assert.equal(activity.snapshot().entries.length, 0);
  assert.equal(watcher.resolveFile("../outside/" + uuid + "/updates.jsonl"), null);
  assert.equal(watcher.resolveFile("encoded-project/" + uuid + "/chat_history.jsonl"), null);
  const oldGeneration = watcher.generation;
  watcher.stop();
  watcher.readFile(resolved, oldGeneration);
  assert.equal(activity.snapshot().entries.length, 0);
  assert.equal(watcher.reader.files.size, 0);
});
