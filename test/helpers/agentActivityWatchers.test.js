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

test("AG restores recent public tool rows silently and updates the same row on completion", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-ag-restore-"));
  const writer = database(path.join(dir, uuid + ".db"), uuid, 22);
  function varint(n) {
    const parts = [];
    while (n >= 128) {
      parts.push((n % 128) + 128);
      n = Math.floor(n / 128);
    }
    return Buffer.from([...parts, n]);
  }
  function field(n, value) {
    if (typeof value === "number") return Buffer.concat([varint(n * 8), varint(value)]);
    const b = Buffer.from(value);
    return Buffer.concat([varint(n * 8 + 2), varint(b.length), b]);
  }
  const now = Math.floor(Date.now() / 1000);
  const insert = writer.prepare("INSERT INTO steps VALUES(?,132,2,?,NULL)");
  function tool(idx, seconds, title, hidden = 0) {
    const display = Buffer.concat([field(1, title), field(4, hidden)]);
    insert.run(
      idx,
      Buffer.concat([
        field(1, 132),
        field(5, field(1, field(1, seconds))),
        field(140, field(2, field(3, display))),
      ])
    );
  }
  tool(1, now - 3600, "Old tool");
  tool(2, now, "Hidden tool", 1);
  tool(3, now, "Checking files");
  writer.prepare("INSERT INTO steps VALUES(4,15,3,?,NULL)").run(reply("Old final answer"));
  const activity = new AgentActivity("AG");
  const spoken = [];
  const watcher = new AntigravityActivityWatcher({
    directory: dir,
    activity,
    openDatabase: readOnly,
    onResponse: (response) => spoken.push(response),
  });
  t.after(() => {
    watcher.stop();
    writer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  watcher.start();
  const [entry] = activity.snapshot().entries;
  assert.deepEqual(
    activity.snapshot().entries.map((item) => item.text),
    ["Checking files"]
  );
  assert.equal(entry.timestamp, new Date(now * 1000).toISOString());
  assert.equal(entry.status, "in_progress");
  writer.exec("UPDATE steps SET status=3 WHERE idx=3");
  watcher.poll();
  assert.equal(activity.snapshot().entries.length, 1);
  assert.equal(activity.snapshot().entries[0].id, entry.id);
  assert.equal(activity.snapshot().entries[0].status, "finished");
  assert.deepEqual(spoken, []);
});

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

test("AG accepts VS Code and Desktop roots while rejecting other sources, child trajectories, oversized rows and file replacements", (t) => {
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
  const desktopUuid = "12345678-1234-1234-1234-123456789001";
  const desktop = database(path.join(dir, desktopUuid + ".db"), desktopUuid, 1);
  writers.push(desktop);
  desktop.prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)").run(1, reply("Desktop reply"));
  watcher.poll();
  assert.equal(activity.snapshot().sessions.length, 2, "Desktop root (source 1) is accepted");
  assert.equal(activity.snapshot(desktopUuid).entries[0]?.text, "Desktop reply");
  const other = database(path.join(dir, uuid2 + ".db"), uuid2, 16);
  writers.push(other);
  other.prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)").run(1, reply("Private child output"));
  watcher.poll();
  assert.equal(activity.snapshot().sessions.length, 2, "non-IDE/Desktop source 16 stays rejected");
  writer.prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)").run(2, Buffer.alloc(300000));
  watcher.poll();
  assert.equal(activity.snapshot(uuid).entries.length, 1);
  writer.close();
  writers.splice(writers.indexOf(writer), 1);
  fs.renameSync(file, path.join(dir, "replaced.db"));
  const replacement = database(file);
  writers.push(replacement);
  replacement
    .prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)")
    .run(1, reply("Replacement history"));
  watcher.poll();
  assert.equal(activity.snapshot(uuid).entries.length, 1, "replacement starts a new baseline");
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

test("AG emits Piper readback only once when a non-tool final reply finishes (status 3) and skips baseline/streaming/tool turns", (t) => {
  const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-ag-readback-"));
  const desktopFile = path.join(dir, uuid + ".db");
  const writer = database(desktopFile, uuid, 1);
  // Existing finished step before startup must be baselined and never spoken.
  writer.prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)").run(1, reply("Old history answer"));

  const replyWithToolCall = (text) => {
    const textBytes = Buffer.from(text);
    const toolBytes = Buffer.from("tool");
    const planner = Buffer.concat([
      Buffer.from([10, textBytes.length]),
      textBytes,
      Buffer.from([58, toolBytes.length]), // field 7 (7*8 + 2 = 58) = tool_calls
      toolBytes,
    ]);
    return Buffer.concat([Buffer.from([8, 15, 162, 1, planner.length]), planner]);
  };

  const emitted = [];
  const session = new HandsFreeSession();
  const activity = new AgentActivity("AG");
  const watcher = new AntigravityActivityWatcher({
    directory: dir,
    activity,
    intervalMs: 60000,
    openDatabase: readOnly,
    onResponse: (payload) => {
      emitted.push(payload);
      session.receive("antigravity", payload);
    },
  });
  t.after(() => {
    watcher.stop();
    writer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  assert.equal(watcher.start(), true);
  assert.equal(emitted.length, 0, "baselined history is never spoken");

  // Mid-turn commentary with tool call (status 3 + field 7) updates visualizer but does not speak.
  writer
    .prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)")
    .run(2, replyWithToolCall("Checking files..."));
  watcher.poll();
  assert.equal(emitted.length, 0, "tool-calling planner step is not spoken");

  // Streaming final turn (status 2) updates visualizer but waits for status 3 before speaking.
  writer.prepare("INSERT INTO steps VALUES(?,15,2,?,NULL)").run(3, reply("Partial streaming"));
  watcher.poll();
  assert.equal(emitted.length, 0, "streaming step waits for completion");

  // Turn completes (status 3, no tool calls) -> spoken once!
  writer
    .prepare("UPDATE steps SET status=3, step_payload=? WHERE idx=3")
    .run(reply("Final completed **Antigravity** answer."));
  watcher.poll();
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].sessionId, uuid);
  assert.equal(emitted[0].sourceEventId, `antigravity:${uuid}:step.3`);
  assert.match(emitted[0].text, /Final completed Antigravity answer/);
  assert.equal(session.snapshot().items.length, 1);
  assert.equal(session.snapshot().items[0].kind, "antigravity");

  // Subsequent poll or minor payload update on an already-completed step does not double-speak.
  writer
    .prepare("UPDATE steps SET step_payload=? WHERE idx=3")
    .run(reply("Final completed **Antigravity** answer. "));
  watcher.poll();
  assert.equal(emitted.length, 1, "completed step is never spoken twice");
});

test("AG skips unreadable db entries on stat errors and caches unchanged ignored subagent dbs", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-ag-cache-"));
  const validFile = path.join(dir, uuid + ".db");
  const subagentFile = path.join(dir, uuid2 + ".db");
  const lockedUuid = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const lockedFile = path.join(dir, lockedUuid + ".db");
  const validWriter = database(validFile);
  const subagentWriter = database(subagentFile, uuid2, 16);
  fs.writeFileSync(lockedFile, "");
  validWriter.prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)").run(1, reply("Valid root update"));
  subagentWriter.prepare("INSERT INTO steps VALUES(?,15,3,?,NULL)").run(1, reply("Ignored child"));

  const openCounts = new Map();
  const wrappedFs = {
    readdirSync: (...args) => fs.readdirSync(...args),
    statSync(target, options) {
      if (target === lockedFile) {
        const err = new Error("EBUSY");
        err.code = "EBUSY";
        throw err;
      }
      return fs.statSync(target, options);
    },
  };
  const activity = new AgentActivity("AG");
  const watcher = new AntigravityActivityWatcher({
    directory: dir,
    fs: wrappedFs,
    activity,
    intervalMs: 60000,
    openDatabase(file) {
      openCounts.set(file, (openCounts.get(file) || 0) + 1);
      return readOnly(file);
    },
  });
  t.after(() => {
    watcher.stop();
    validWriter.close();
    subagentWriter.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  watcher.running = true;
  watcher.poll();
  assert.equal(activity.snapshot(uuid).entries[0]?.text, "Valid root update");
  assert.equal(openCounts.get(subagentFile), 1);

  watcher.poll();
  watcher.poll();
  assert.equal(
    openCounts.get(subagentFile),
    1,
    "unchanged non-root DB is not re-opened every poll"
  );
  assert.equal(openCounts.get(validFile), 1);
});
