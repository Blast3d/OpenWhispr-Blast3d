const test = require("node:test");
const assert = require("node:assert/strict");
const { skipOrFail } = require("./harness/db.js");
const DatabaseManager = require("../../src/helpers/database");
const Sqlite = require("better-sqlite3");

function database(t, count = 120) {
  const manager = Object.create(DatabaseManager.prototype);
  try {
    manager.db = new Sqlite(":memory:");
  } catch (error) {
    skipOrFail(t, error);
    return null;
  }
  manager.db.exec(
    "CREATE TABLE transcriptions (id INTEGER PRIMARY KEY, text TEXT, timestamp TEXT, status TEXT, deleted_at TEXT)"
  );
  const insert = manager.db.prepare("INSERT INTO transcriptions VALUES (?, ?, ?, ?, ?)");
  manager.db.transaction(() => {
    for (let id = 1; id <= count; id++)
      insert.run(id, `Synthetic dictation ${id}`, "2026-10-08 12:00:00", "completed", null);
  })();
  t.after(() => manager.db.close());
  return manager;
}

test("older pages use stable timestamp/id cursors with bounded lookahead", (t) => {
  const db = database(t);
  if (!db) return;
  const first = db.getTranscriptionPage();
  assert.equal(first.items.length, 50);
  assert.equal(first.hasMore, true);
  const second = db.getTranscriptionPage({ cursor: first.nextCursor });
  const third = db.getTranscriptionPage({ cursor: second.nextCursor });
  assert.deepEqual(
    [...first.items, ...second.items, ...third.items].map((r) => r.id),
    Array.from({ length: 120 }, (_, i) => 120 - i)
  );
  assert.equal(third.hasMore, false);
  assert.equal(third.nextCursor, null);
});

test("large history and malformed requests cannot bypass 50-row page bounds", (t) => {
  const db = database(t, 5000);
  if (!db) return;
  assert.equal(db.getTranscriptionPage({ limit: 5000 }).items.length, 50);
  for (const cursor of [
    { id: -1, timestamp: "bad" },
    { id: 1, timestamp: "x' OR 1=1" },
    "garbage",
  ]) {
    assert.throws(() => db.getTranscriptionPage({ cursor }), /cursor/i);
  }
});

test("literal search composes with deleted/discarded filters and escaped wildcard characters", (t) => {
  const db = database(t, 0);
  if (!db) return;
  const insert = db.db.prepare("INSERT INTO transcriptions VALUES (?, ?, ?, ?, ?)");
  insert.run(1, "100%_complete", "2026-10-08 12:00:00", "completed", null);
  insert.run(2, "100XXcomplete", "2026-10-08 12:00:00", "completed", null);
  insert.run(3, "100%_complete", "2026-10-08 12:00:00", "discarded", null);
  insert.run(4, "100%_complete", "2026-10-08 12:00:00", "completed", "2026-10-09");
  assert.deepEqual(
    db.getTranscriptionPage({ search: "%_" }).items.map((r) => r.id),
    [1]
  );
  assert.deepEqual(
    db.getTranscriptionPage({ search: "%_", includeDiscarded: true }).items.map((r) => r.id),
    [3, 1]
  );
  assert.equal(db.getTranscriptionPage({ search: "' OR 1=1 --" }).items.length, 0);
  assert.throws(() => db.getTranscriptionPage({ search: "x".repeat(501) }), /search/i);
});

test("date bounds compare instants across SQLite and ISO timestamps", (t) => {
  const db = database(t, 0);
  if (!db) return;
  const insert = db.db.prepare("INSERT INTO transcriptions VALUES (?, ?, ?, ?, ?)");
  insert.run(1, "before", "2026-10-08 05:59:59", "completed", null);
  insert.run(2, "start", "2026-10-08T06:00:00.000Z", "completed", null);
  insert.run(3, "same instant", "2026-10-08 06:00:00", "completed", null);
  insert.run(4, "next day", "2026-10-09 06:00:00", "completed", null);
  assert.deepEqual(
    db
      .getTranscriptionPage({ from: "2026-10-08T06:00:00.000Z", until: "2026-10-09T06:00:00.000Z" })
      .items.map((r) => r.id),
    [3, 2]
  );
  assert.throws(() => db.getTranscriptionPage({ from: "not a date" }), /date/i);
});
