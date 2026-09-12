const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { createHash } = require("node:crypto");
const {
  createMeetingTranscriptCommit,
  registerMeetingTranscriptRecoveryIpc,
} = require("../../src/helpers/meetingTranscriptRecoveryIpc");

const baseline = (note) =>
  note && {
    clientNoteId: note.client_note_id,
    createdAt: note.created_at,
    revision: createHash("sha256").update(JSON.stringify(note)).digest("hex"),
  };
function databaseFixture(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec(
    "CREATE TABLE notes (id INTEGER PRIMARY KEY, client_note_id TEXT, created_at TEXT, title TEXT, transcript TEXT, deleted_at TEXT); INSERT INTO notes VALUES (1,'identity-a','creation-a','Title','before',NULL)"
  );
  const database = {
    getNote: (id) => sql.prepare("SELECT * FROM notes WHERE id=?").get(id),
    updateNote(id, { transcript }) {
      sql.prepare("UPDATE notes SET transcript=? WHERE id=?").run(transcript, id);
      return { success: true, note: this.getNote(id) };
    },
    db: {
      transaction(fn) {
        return {
          immediate() {
            sql.exec("BEGIN IMMEDIATE");
            try {
              const result = fn();
              sql.exec("COMMIT");
              return result;
            } catch (error) {
              sql.exec("ROLLBACK");
              throw error;
            }
          },
        };
      },
    },
  };
  return { sql, database, commit: createMeetingTranscriptCommit(database, baseline) };
}

test("meeting recovery commit verifies identity and writes inside a real SQLite transaction", (t) => {
  const { database, commit } = databaseFixture(t);
  const original = baseline(database.getNote(1));
  assert.equal(commit({ noteId: 1, baseline: original, transcript: "recovered" }).status, "saved");
  assert.equal(database.getNote(1).transcript, "recovered");
  assert.equal(
    commit({ noteId: 1, baseline: original, transcript: "stale" }).reason,
    "note-changed"
  );
  assert.equal(database.getNote(1).transcript, "recovered");
});

for (const [name, statement, reason] of [
  ["same-second edit", "UPDATE notes SET title='Edited' WHERE id=1", "note-changed"],
  ["soft deletion", "UPDATE notes SET deleted_at='today' WHERE id=1", "deleted"],
  [
    "reused numeric ID",
    "UPDATE notes SET client_note_id='identity-b' WHERE id=1",
    "identity-changed",
  ],
  ["missing note", "DELETE FROM notes WHERE id=1", "missing"],
])
  test(`meeting recovery refuses ${name}`, (t) => {
    const { sql, database, commit } = databaseFixture(t);
    const original = baseline(database.getNote(1));
    sql.exec(statement);
    const before = database.getNote(1);
    assert.equal(commit({ noteId: 1, baseline: original, transcript: "stale" }).reason, reason);
    assert.deepEqual(database.getNote(1), before);
  });

test("misleading success after a write rolls back the SQLite transcript change", (t) => {
  const { database, commit } = databaseFixture(t);
  const original = baseline(database.getNote(1));
  const write = database.updateNote.bind(database);
  database.updateNote = (id, updates) => {
    write(id, updates);
    return { success: true };
  };
  assert.throws(
    () => commit({ noteId: 1, baseline: original, transcript: "unconfirmed" }),
    /not confirmed/
  );
  assert.equal(database.getNote(1).transcript, "before");
});

test("all recovery IPC channels reject foreign, missing, child and destroyed frames before storage", async () => {
  const handlers = new Map();
  const frame = {};
  const sender = { mainFrame: frame };
  let destroyed = false;
  let opened = 0;
  const calls = [];
  const windowManager = {
    controlPanelWindow: { webContents: sender, isDestroyed: () => destroyed },
  };
  registerMeetingTranscriptRecoveryIpc({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    windowManager,
    database: {},
    userDataDirectory: __dirname,
    createJournal: () => {
      opened++;
      return {};
    },
    createService: () =>
      Object.fromEntries(
        ["save", "listPending", "retry"].map((name) => [
          name,
          async (request) => {
            calls.push([name, request]);
            return name;
          },
        ])
      ),
  });
  for (const handler of handlers.values()) {
    for (const event of [
      { sender },
      { sender, senderFrame: {} },
      { sender: {}, senderFrame: frame },
    ])
      await assert.rejects(() => handler(event, {}), /Unauthorized/);
    destroyed = true;
    await assert.rejects(() => handler({ sender, senderFrame: frame }, {}), /Unauthorized/);
    destroyed = false;
  }
  assert.equal(opened, 0);
  assert.deepEqual(calls, []);
  assert.equal(
    await handlers.get("meeting-transcript-save")({ sender, senderFrame: frame }, { noteId: 1 }),
    "save"
  );
  assert.equal(
    await handlers.get("meeting-transcript-recovery-list")({ sender, senderFrame: frame }),
    "listPending"
  );
  assert.equal(
    await handlers.get("meeting-transcript-recovery-retry")(
      { sender, senderFrame: frame },
      { noteId: 1 }
    ),
    "retry"
  );
  assert.equal(opened, 1);
});
