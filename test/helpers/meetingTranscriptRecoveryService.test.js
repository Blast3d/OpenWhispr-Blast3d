const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const {
  MeetingTranscriptRecoveryJournal,
} = require("../../src/helpers/meetingTranscriptRecoveryJournal");
const {
  captureMeetingNoteBaseline,
  createMeetingTranscriptRecoveryService,
} = require("../../src/helpers/meetingTranscriptRecoveryService");

const TIME = "2026-09-08T10:00:00.000Z";
const clone = (value) => structuredClone(value);
const reference = ({ noteId, draftId, snapshotId, sequence }) => ({
  noteId,
  draftId,
  snapshotId,
  sequence,
});
const request = (sequence = 1, changes = {}) => ({
  noteId: 42,
  draftId: "sample-draft",
  snapshotId: `snapshot-${sequence}`,
  sequence,
  transcript: `Exact transcript ${sequence}: caf\u00e9 \ud83c\udf0d`,
  ...changes,
});
const note = (changes = {}) => ({
  id: 42,
  client_note_id: "sample-note",
  created_at: TIME,
  updated_at: TIME,
  deleted_at: null,
  title: "Sample title",
  content: "Sample content",
  note_type: "meeting",
  transcript: "Before recording",
  ...changes,
});
const unavailable = () => ({
  available: false,
  entries: [],
  issues: [{ code: "unavailable", message: "Storage unavailable." }],
  blockedNoteIds: [],
});

function tempJournal(t) {
  const tempRoot = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(tempRoot, "ow-meeting-service-"));
  t.after(() => {
    const absolute = fs.realpathSync(directory);
    const relative = path.relative(tempRoot, absolute);
    assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative));
    assert.ok(path.basename(absolute).startsWith("ow-meeting-service-"));
    fs.rmSync(absolute, { recursive: true, force: true });
  });
  return { directory, journal: new MeetingTranscriptRecoveryJournal(directory) };
}

function adapter(initial = note()) {
  const h = {
    current: clone(initial),
    failRead: false,
    failCommit: false,
    reads: 0,
    attempts: [],
    writes: 0,
    notifications: [],
  };
  h.readNote = (id) => {
    h.reads++;
    if (h.failRead) throw new Error("Synthetic primary read failure.");
    return h.current?.id === id ? clone(h.current) : null;
  };
  h.commitIfUnchanged = (input) => {
    h.attempts.push(clone(input));
    if (h.failCommit) throw new Error("Synthetic primary write failure.");
    const current = h.current;
    if (!current || current.id !== input.noteId) return { status: "conflict", reason: "missing" };
    if (current.deleted_at) return { status: "conflict", reason: "deleted" };
    const actual = captureMeetingNoteBaseline(current);
    if (
      !actual ||
      actual.clientNoteId !== input.baseline.clientNoteId ||
      actual.createdAt !== input.baseline.createdAt
    )
      return { status: "conflict", reason: "identity-changed" };
    if (actual.revision !== input.baseline.revision)
      return { status: "conflict", reason: "note-changed" };
    // Deliberately keep coarse timestamps equal, so conflict protection must use content too.
    h.current = { ...current, transcript: input.transcript, updated_at: TIME };
    h.writes++;
    return { status: "saved", note: clone(h.current) };
  };
  h.onNoteSaved = (saved) => h.notifications.push(clone(saved));
  return h;
}

function service(journal, h, extra = {}) {
  return createMeetingTranscriptRecoveryService({
    journal,
    readNote: h.readNote,
    commitIfUnchanged: h.commitIfUnchanged,
    onNoteSaved: h.onNoteSaved,
    now: () => TIME,
    ...extra,
  });
}
function proxyJournal(journal, overrides = {}) {
  return {
    list: () => journal.list(),
    put: (...args) => journal.put(...args),
    removeExact: (...args) => journal.removeExact(...args),
    ...overrides,
  };
}

test("baseline detects same-second content edits and excludes sync bookkeeping", () => {
  const original = note();
  const baseline = captureMeetingNoteBaseline(original);
  assert.ok(baseline);
  for (const field of [
    "title",
    "content",
    "transcript",
    "enhanced_content",
    "participants",
    "folder_id",
  ])
    assert.notEqual(
      captureMeetingNoteBaseline({ ...original, [field]: "changed" }).revision,
      baseline.revision
    );
  assert.deepEqual(
    captureMeetingNoteBaseline({ ...original, sync_status: "synced", last_synced_at: "later" }),
    baseline
  );
  for (const invalid of [
    null,
    note({ id: 0 }),
    note({ deleted_at: TIME }),
    note({ client_note_id: "" }),
    note({ created_at: "" }),
  ])
    assert.equal(captureMeetingNoteBaseline(invalid), null);
});

test("failed snapshot survives service and journal recreation; discovery is read-only and Retry is exact", async (t) => {
  const { directory, journal } = tempJournal(t);
  const h = adapter();
  h.failCommit = true;
  const input = request();
  const first = await service(journal, h).save(input);
  assert.equal(first.success, false);
  assert.equal(first.recovery, "durable");
  assert.deepEqual(first.ref, reference(input));
  const restartedJournal = new MeetingTranscriptRecoveryJournal(directory);
  const restarted = service(restartedJournal, h);
  const before = {
    reads: h.reads,
    attempts: h.attempts.length,
    notifications: h.notifications.length,
  };
  const listed = await restarted.listPending();
  assert.equal(listed.entries[0].transcript, input.transcript);
  assert.deepEqual(
    { reads: h.reads, attempts: h.attempts.length, notifications: h.notifications.length },
    before
  );
  h.failCommit = false;
  const retried = await restarted.retry(first.ref);
  assert.equal(retried.success, true);
  assert.equal(retried.status, "saved");
  assert.equal(retried.recovery, "none");
  assert.equal(h.current.transcript, input.transcript);
  assert.equal(h.notifications.length, 1);
  assert.deepEqual((await restartedJournal.list()).entries, []);
});

test("memory-only failure can later save to the primary while secondary inventory is unavailable", async (t) => {
  const { journal } = tempJournal(t);
  let storageUnavailable = false;
  const secondary = proxyJournal(journal, {
    list: () => (storageUnavailable ? unavailable() : journal.list()),
    put: async () => ({ ok: false, code: "disk-full" }),
  });
  const h = adapter();
  h.failCommit = true;
  const recover = service(secondary, h);
  const initialBaseline = captureMeetingNoteBaseline(h.current);
  const input = request();
  const failed = await recover.save(input);
  assert.equal(failed.recovery, "memory-only");
  assert.equal(failed.success, false);
  assert.deepEqual((await journal.list()).entries, []);
  storageUnavailable = true;
  h.failCommit = false;
  const saved = await recover.save(input);
  assert.equal(saved.success, true);
  assert.equal(saved.recovery, "none");
  assert.deepEqual(h.attempts.at(-1).baseline, initialBaseline);
  assert.equal(h.current.transcript, input.transcript);
});

test("an unknown note baseline stays unknown after the note becomes readable", async (t) => {
  const { journal } = tempJournal(t);
  const h = adapter();
  h.failRead = true;
  const recover = service(journal, h);
  const input = request();
  const failed = await recover.save(input);
  assert.equal(failed.recovery, "durable");
  assert.equal((await journal.list()).entries[0].baseline, null);
  h.failRead = false;
  h.current.content = "A newer independent edit";
  const before = clone(h.current);
  const retried = await recover.retry(failed.ref);
  assert.equal(retried.status, "conflict");
  assert.deepEqual(h.current, before);
  assert.equal(h.attempts.length, 0);
  assert.equal((await journal.list()).entries[0].transcript, input.transcript);
});

test("initial unknown inventory never authorizes an older snapshot against a later edited note", async (t) => {
  const { journal } = tempJournal(t);
  let unknown = true;
  const secondary = proxyJournal(journal, {
    list: () => (unknown ? unavailable() : journal.list()),
  });
  const h = adapter();
  const recover = service(secondary, h);
  const input = request();
  const failed = await recover.save(input);
  assert.equal(failed.success, false);
  assert.equal(failed.recovery, "memory-only");
  assert.equal(h.reads, 0);
  h.current.content = "Edited while recovery storage was unavailable";
  const before = clone(h.current);
  unknown = false;
  const retried = await recover.save(input);
  assert.equal(retried.status, "conflict");
  assert.deepEqual(h.current, before);
  assert.equal(h.attempts.length, 0);
  assert.equal((await journal.list()).entries[0].baseline, null);
});

test("saved A then unavailable inventory for B retains A baseline and refuses later unrelated edits", async (t) => {
  const { journal } = tempJournal(t);
  let unknown = false;
  const secondary = proxyJournal(journal, {
    list: () => (unknown ? unavailable() : journal.list()),
  });
  const h = adapter();
  const recover = service(secondary, h);
  assert.equal((await recover.save(request(1))).success, true);
  const confirmedA = captureMeetingNoteBaseline(h.current);
  unknown = true;
  const b = request(2);
  const pending = await recover.save(b);
  assert.equal(pending.success, false);
  assert.equal(pending.recovery, "memory-only");
  assert.equal(h.writes, 1);
  h.current.content = "External edit after B was retained";
  const before = clone(h.current);
  unknown = false;
  const retried = await recover.save(b);
  assert.equal(retried.status, "conflict");
  assert.deepEqual(h.current, before);
  assert.deepEqual((await journal.list()).entries[0].baseline, confirmedA);
  assert.equal(h.writes, 1);
});

test("recovery refuses changed, deleted, missing and reused notes while preserving the journal", async (t) => {
  const changes = {
    title: (h) => {
      h.current.title = "Changed in the same second";
    },
    content: (h) => {
      h.current.content = "Changed in the same second";
    },
    transcript: (h) => {
      h.current.transcript = "Newer transcript";
    },
    deleted: (h) => {
      h.current.deleted_at = TIME;
    },
    missing: (h) => {
      h.current = null;
    },
    reusedId: (h) => {
      h.current.client_note_id = "replacement-note";
    },
    replacedCreatedTime: (h) => {
      h.current.created_at = "2026-09-08T10:00:01.000Z";
    },
  };
  for (const [label, change] of Object.entries(changes))
    await t.test(label, async (t) => {
      const { journal } = tempJournal(t);
      const h = adapter();
      h.failCommit = true;
      const recover = service(journal, h);
      const failed = await recover.save(request());
      const retained = clone((await journal.list()).entries);
      change(h);
      h.failCommit = false;
      const before = clone(h.current);
      for (let attempt = 0; attempt < 2; attempt++)
        assert.equal((await recover.retry(failed.ref)).status, "conflict");
      assert.deepEqual(h.current, before);
      assert.deepEqual((await journal.list()).entries, retained);
      assert.equal(h.writes, 0);
    });
});

test("same exact transcript acknowledges without rewriting timestamps, content or notifications", async (t) => {
  const { directory, journal } = tempJournal(t);
  const h = adapter();
  h.failCommit = true;
  const input = request();
  const failed = await service(journal, h).save(input);
  h.current = {
    ...h.current,
    transcript: input.transcript,
    title: "Independent title edit",
    updated_at: "2026-09-08T10:00:03.000Z",
  };
  const before = clone(h.current);
  h.failCommit = false;
  const attempts = h.attempts.length;
  const restarted = service(new MeetingTranscriptRecoveryJournal(directory), h);
  const result = await restarted.retry(failed.ref);
  assert.equal(result.success, true);
  assert.equal(result.status, "already-saved");
  assert.equal(h.attempts.length, attempts);
  assert.deepEqual(h.current, before);
  assert.deepEqual(h.notifications, []);
  assert.deepEqual((await journal.list()).entries, []);
});

test("A fails, newer B keeps the original baseline and stale A cannot clear B", async (t) => {
  const { journal } = tempJournal(t);
  const h = adapter();
  const originalBaseline = captureMeetingNoteBaseline(h.current);
  h.failCommit = true;
  const recover = service(journal, h);
  const a = await recover.save(request(1));
  h.current.content = "Unrelated note edit";
  h.failCommit = false;
  const b = await recover.save(request(2));
  assert.equal(b.status, "conflict");
  assert.equal(b.recovery, "durable");
  const record = (await journal.list()).entries[0];
  assert.deepEqual(record.baseline, originalBaseline);
  assert.equal(record.snapshotId, request(2).snapshotId);
  assert.equal(record.transcript, request(2).transcript);
  assert.equal((await recover.retry(a.ref)).status, "stale");
  assert.equal((await journal.removeExact(a.ref)).ok, false);
  assert.deepEqual((await journal.list()).entries[0], record);
  assert.equal(h.writes, 0);
});

test("after A saves but cleanup fails, B uses the confirmed A baseline", async (t) => {
  for (const edited of [false, true])
    await t.test(edited ? "external edit conflicts" : "unchanged A advances to B", async (t) => {
      const { journal } = tempJournal(t);
      let cleanupFails = true;
      const secondary = proxyJournal(journal, {
        removeExact: (...args) =>
          cleanupFails ? { ok: false, code: "io-error" } : journal.removeExact(...args),
      });
      const h = adapter();
      h.failCommit = true;
      const recover = service(secondary, h);
      const a = await recover.save(request(1));
      h.failCommit = false;
      const committedA = await recover.retry(a.ref);
      assert.equal(committedA.success, true);
      assert.match(committedA.message, /saved.*recovery copy could not be cleared/);
      const confirmedA = captureMeetingNoteBaseline(h.current);
      if (edited) h.current.content = "External edit after A";
      const before = clone(h.current);
      cleanupFails = false;
      const b = await recover.save(request(2));
      assert.deepEqual(h.attempts.at(-1).baseline, confirmedA);
      if (edited) {
        assert.equal(b.status, "conflict");
        assert.deepEqual(h.current, before);
        assert.deepEqual((await journal.list()).entries[0].baseline, confirmedA);
      } else {
        assert.equal(b.success, true);
        assert.equal(h.current.transcript, request(2).transcript);
        assert.deepEqual((await journal.list()).entries, []);
      }
    });
});

test("failed replacement of journal A with B keeps A, reports B memory-only and does not write B", async (t) => {
  const { journal } = tempJournal(t);
  let replacementFails = false;
  const secondary = proxyJournal(journal, {
    put: (...args) => (replacementFails ? { ok: false, code: "disk-full" } : journal.put(...args)),
  });
  const h = adapter();
  h.failCommit = true;
  const recover = service(secondary, h);
  const a = await recover.save(request(1));
  const original = clone((await journal.list()).entries[0]);
  replacementFails = true;
  h.failCommit = false;
  const attempts = h.attempts.length;
  const b = await recover.save(request(2));
  assert.equal(b.success, false);
  assert.equal(b.recovery, "memory-only");
  assert.deepEqual(b.ref, reference(request(2)));
  assert.equal(h.attempts.length, attempts);
  assert.deepEqual((await journal.list()).entries[0], original);
  assert.equal((await recover.retry(a.ref)).status, "stale");
  replacementFails = false;
  assert.equal((await recover.save(request(2))).success, true);
  assert.equal(h.current.transcript, request(2).transcript);
});

test("stale tokens, altered duplicates and competing drafts cannot replace retained snapshots", async (t) => {
  const { journal } = tempJournal(t);
  const h = adapter();
  h.failCommit = true;
  const recover = service(journal, h);
  const a = request(2);
  await recover.save(a);
  const retained = clone((await journal.list()).entries);
  const attempts = h.attempts.length;
  for (const stale of [
    request(1),
    { ...a, snapshotId: "different" },
    { ...a, transcript: "Altered duplicate" },
    request(3, { snapshotId: a.snapshotId }),
  ])
    assert.equal((await recover.save(stale)).status, "stale");
  assert.equal((await recover.save({ ...a, draftId: "competing-draft" })).status, "conflict");
  assert.equal(h.attempts.length, attempts);
  assert.deepEqual((await journal.list()).entries, retained);
});

test("a duplicate successful receipt never overwrites later edits; fresh healthy B gets a fresh baseline", async (t) => {
  const { journal } = tempJournal(t);
  const h = adapter();
  const recover = service(journal, h);
  const a = request(1);
  assert.equal((await recover.save(a)).success, true);
  h.current.transcript = "Independent later transcript";
  h.current.content = "Keep this content";
  const before = clone(h.current);
  const attempts = h.attempts.length;
  assert.equal((await recover.save(a)).status, "conflict");
  assert.deepEqual(h.current, before);
  assert.equal(h.attempts.length, attempts);
  assert.equal((await recover.save(request(2))).success, true);
  assert.deepEqual(h.attempts.at(-1).baseline, captureMeetingNoteBaseline(before));
  assert.equal(h.current.content, before.content);
});

test("a malformed real recovery file blocks that note without erasing the evidence", async (t) => {
  const { directory, journal } = tempJournal(t);
  const filename = `note-42-${createHash("sha256").update("old-draft").digest("hex")}.json`;
  const file = path.join(directory, filename);
  const evidence = Buffer.from("{torn synthetic record", "utf8");
  fs.writeFileSync(file, evidence);
  const h = adapter();
  const recover = service(journal, h);
  const listed = await recover.listPending();
  assert.ok(listed.blockedNoteIds.includes(42));
  assert.equal(listed.entries.length, 0);
  assert.equal((await recover.save(request())).status, "conflict");
  assert.equal(h.attempts.length, 0);
  assert.deepEqual(fs.readFileSync(file), evidence);
});

test("malformed commit receipts never count as a confirmed save", async (t) => {
  for (const receipt of [
    { success: true },
    { status: "saved", note: null },
    { status: "saved", note: note({ id: 999 }) },
  ])
    await t.test(JSON.stringify(receipt), async (t) => {
      const { journal } = tempJournal(t);
      const h = adapter();
      const recover = service(journal, h, { commitIfUnchanged: () => receipt });
      const saved = await recover.save(request());
      assert.equal(saved.success, false);
      assert.equal(saved.recovery, "durable");
      assert.deepEqual(h.notifications, []);
      assert.equal((await journal.list()).entries[0].transcript, request().transcript);
    });
});

test("opaque IDs with trailing newlines are rejected before inventory or note access", async () => {
  let calls = 0;
  const journal = {
    list: async () => {
      calls++;
      return { available: true, entries: [], issues: [], blockedNoteIds: [] };
    },
    put: async () => {
      calls++;
      return { ok: false };
    },
  };
  const h = adapter();
  const recover = service(journal, h);
  for (const input of [
    request(1, { draftId: "draft\n" }),
    request(1, { snapshotId: "snapshot\n" }),
  ]) {
    const result = await recover.save(input);
    assert.equal(result.status, "stale");
    assert.equal(result.success, false);
  }
  assert.equal(calls, 0);
  assert.equal(h.reads, 0);
  assert.equal(h.attempts.length, 0);
});

test("malformed inventory record shapes fail closed instead of throwing or enabling a write", async (t) => {
  for (const entries of [[null], [{}], [{ noteId: 999 }]])
    await t.test(JSON.stringify(entries), async () => {
      const journal = {
        list: async () => ({ available: true, entries, issues: [], blockedNoteIds: [] }),
        put: async () => ({ ok: false }),
      };
      const h = adapter();
      const recover = service(journal, h);
      const result = await recover.save(request());
      assert.equal(result.success, false);
      assert.equal(h.attempts.length, 0);
      const listed = await recover.listPending();
      assert.equal(listed.available, false);
    });
});

test("queued B waits for failed A journal preservation and clears only B after a verified save", async (t) => {
  const { journal } = tempJournal(t);
  let releaseFirstPut;
  let announceFirstPut;
  const held = new Promise((resolve) => {
    releaseFirstPut = resolve;
  });
  const started = new Promise((resolve) => {
    announceFirstPut = resolve;
  });
  const secondary = proxyJournal(journal, {
    put: async (record, expected) => {
      if (record.sequence === 1) {
        announceFirstPut();
        await held;
      }
      return journal.put(record, expected);
    },
  });
  const h = adapter();
  h.failCommit = true;
  const recover = service(secondary, h);
  const a = recover.save(request(1));
  await started;
  const b = recover.save(request(2));
  await Promise.resolve();
  assert.equal(h.attempts.length, 1);
  h.failCommit = false;
  releaseFirstPut();
  const [failedA, savedB] = await Promise.all([a, b]);
  assert.equal(failedA.recovery, "durable");
  assert.equal(savedB.success, true);
  assert.deepEqual(savedB.ref, reference(request(2)));
  assert.equal(h.current.transcript, request(2).transcript);
  assert.equal(h.notifications.length, 1);
  assert.deepEqual((await journal.list()).entries, []);
});

test("invalid snapshot envelopes do not reach journal or note callbacks", async () => {
  let calls = 0;
  const journal = {
    list: () => {
      calls++;
      return unavailable();
    },
    put: () => {
      calls++;
      return { ok: false };
    },
  };
  const h = adapter();
  const recover = service(journal, h);
  for (const invalid of [
    null,
    [],
    request(1, { noteId: -1 }),
    request(1, { sequence: 0 }),
    request(1, { transcript: 12 }),
    request(1, { transcript: "x".repeat(2 * 1024 * 1024 + 1) }),
    request(1, { baseline: {} }),
  ]) {
    assert.equal((await recover.save(invalid)).status, "stale");
  }
  assert.equal(calls, 0);
  assert.equal(h.reads, 0);
  assert.equal(h.attempts.length, 0);
});
