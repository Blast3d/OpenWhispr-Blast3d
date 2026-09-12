"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const {
  MeetingTranscriptRecoveryJournal,
} = require("../../src/helpers/meetingTranscriptRecoveryJournal");

function baseline() {
  return {
    clientNoteId: "client-note-1",
    createdAt: "2026-01-02T03:04:05.000Z",
    revision: "a".repeat(64),
  };
}

function makeRecord(overrides) {
  return Object.assign(
    {
      version: 1,
      noteId: 42,
      draftId: "draft-abc",
      snapshotId: "snap-1",
      sequence: 1,
      transcript: "hello transcript",
      baseline: baseline(),
      createdAt: "2026-09-08T10:00:00.000Z",
      updatedAt: "2026-09-08T10:00:01.000Z",
      failureCode: "save-failed",
    },
    overrides
  );
}

async function withTempJournal(run) {
  const directory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "meeting-transcript-journal-")
  );
  const journal = new MeetingTranscriptRecoveryJournal(directory);
  try {
    return await run(directory, journal);
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true });
  }
}

function wrapFs(hooks) {
  const real = fs.promises;
  return {
    constants: fs.constants,
    promises: {
      mkdir: (...args) => (hooks.mkdir ? hooks.mkdir(...args) : real.mkdir(...args)),
      opendir: (...args) => (hooks.opendir ? hooks.opendir(...args) : real.opendir(...args)),
      lstat: (...args) => (hooks.lstat ? hooks.lstat(...args) : real.lstat(...args)),
      stat: (...args) => (hooks.stat ? hooks.stat(...args) : real.stat(...args)),
      open: async (...args) => {
        if (hooks.open) {
          return hooks.open(...args);
        }
        const handle = await real.open(...args);
        return wrapHandle(handle, hooks);
      },
      readFile: (...args) => (hooks.readFile ? hooks.readFile(...args) : real.readFile(...args)),
      rename: (...args) => (hooks.rename ? hooks.rename(...args) : real.rename(...args)),
      unlink: (...args) => (hooks.unlink ? hooks.unlink(...args) : real.unlink(...args)),
      realpath: (...args) => (hooks.realpath ? hooks.realpath(...args) : real.realpath(...args)),
    },
  };
}

function wrapHandle(handle, hooks) {
  return {
    stat: (...args) =>
      hooks.handleStat ? hooks.handleStat(handle, ...args) : handle.stat(...args),
    read: (...args) => (hooks.read ? hooks.read(handle, ...args) : handle.read(...args)),
    write: (...args) => {
      if (hooks.write) {
        return hooks.write(handle, ...args);
      }
      return handle.write(...args);
    },
    sync: () => {
      if (hooks.sync) {
        return hooks.sync(handle);
      }
      return handle.sync();
    },
    close: () => handle.close(),
  };
}

async function testRecreationSurvivesExactSnapshot() {
  await withTempJournal(async (directory) => {
    const first = new MeetingTranscriptRecoveryJournal(directory);
    const record = makeRecord({ transcript: "café — exact UTF-8 text" });
    const put = await first.put(record, null);
    assert.strictEqual(put.ok, true);
    const second = new MeetingTranscriptRecoveryJournal(directory);
    const listed = await second.list();
    assert.strictEqual(listed.available, true);
    assert.strictEqual(listed.entries.length, 1);
    assert.strictEqual(listed.entries[0].transcript, record.transcript);
    assert.deepStrictEqual(listed.entries[0].baseline, record.baseline);
    assert.strictEqual(listed.entries[0].draftId, record.draftId);
    assert.strictEqual(listed.entries[0].snapshotId, record.snapshotId);
    assert.strictEqual(listed.entries[0].sequence, record.sequence);
    assert.strictEqual(listed.entries[0].noteId, record.noteId);
  });
}

async function testEvidencePreservedForBadNeighbors() {
  await withTempJournal(async (directory, journal) => {
    const healthy = makeRecord();
    const put = await journal.put(healthy, null);
    assert.strictEqual(put.ok, true);
    await fs.promises.writeFile(path.join(directory, ".tmp-crashleftover"), "partial");
    await fs.promises.writeFile(
      path.join(
        directory,
        "note-42-ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff.json"
      ),
      "{not-json"
    );
    await fs.promises.writeFile(
      path.join(directory, `note-7-${"b".repeat(64)}.json`),
      JSON.stringify(makeRecord({ version: 2, noteId: 7, draftId: "other-draft" }))
    );
    const oversizedName = `note-8-${"c".repeat(64)}.json`;
    await fs.promises.writeFile(
      path.join(directory, oversizedName),
      Buffer.alloc(3 * 1024 * 1024 + 20, 0x61)
    );
    await fs.promises.writeFile(path.join(directory, "not-a-note.txt"), "nope");
    const listed = await journal.list();
    assert.strictEqual(listed.available, true);
    assert.strictEqual(listed.entries.length, 1);
    assert.strictEqual(listed.entries[0].transcript, healthy.transcript);
    assert.ok(listed.issues.some((issue) => issue.code === "temp-file"));
    assert.ok(listed.issues.some((issue) => issue.code === "malformed" && issue.noteId === 42));
    assert.ok(
      listed.issues.some((issue) => issue.code === "unsupported-version" && issue.noteId === 7)
    );
    assert.ok(listed.issues.some((issue) => issue.code === "oversized" && issue.noteId === 8));
    assert.ok(listed.blockedNoteIds.includes(42));
    assert.ok(listed.blockedNoteIds.includes(7));
    assert.ok(listed.blockedNoteIds.includes(8));
    assert.ok(fs.existsSync(path.join(directory, ".tmp-crashleftover")));
    assert.ok(fs.existsSync(path.join(directory, oversizedName)));
  });
}

async function testTokenCompareAndCreateOnly() {
  await withTempJournal(async (directory, journal) => {
    const a = makeRecord({ sequence: 1, snapshotId: "snap-a", transcript: "A" });
    assert.strictEqual((await journal.put(a, null)).ok, true);
    const overwrite = await journal.put(makeRecord({ transcript: "B" }), null);
    assert.strictEqual(overwrite.ok, false);
    assert.strictEqual(overwrite.code, "exists");
    const b = makeRecord({
      sequence: 2,
      snapshotId: "snap-b",
      transcript: "B",
      updatedAt: "2026-09-08T10:00:02.000Z",
    });
    const replaced = await journal.put(b, {
      noteId: 42,
      draftId: "draft-abc",
      snapshotId: "snap-a",
      sequence: 1,
    });
    assert.strictEqual(replaced.ok, true);
    const staleReplace = await journal.put(
      makeRecord({ sequence: 3, snapshotId: "snap-c", transcript: "C" }),
      { noteId: 42, draftId: "draft-abc", snapshotId: "snap-a", sequence: 1 }
    );
    assert.strictEqual(staleReplace.ok, false);
    assert.strictEqual(staleReplace.code, "stale");
    const sameTokenDifferent = await journal.put(Object.assign(b, { transcript: "changed" }), {
      noteId: 42,
      draftId: "draft-abc",
      snapshotId: "snap-b",
      sequence: 2,
    });
    assert.strictEqual(sameTokenDifferent.ok, false);
    assert.strictEqual(sameTokenDifferent.code, "same-token-payload");
    const listed = await journal.list();
    assert.strictEqual(listed.entries[0].transcript, "B");
    const staleRemove = await journal.removeExact({
      noteId: 42,
      draftId: "draft-abc",
      snapshotId: "snap-1",
      sequence: 1,
    });
    assert.strictEqual(staleRemove.ok, false);
    assert.strictEqual(staleRemove.code, "stale");
    const exactRemove = await journal.removeExact(replaced.ref);
    assert.strictEqual(exactRemove.ok, true);
    assert.strictEqual(exactRemove.removed, true);
    const missingRemove = await journal.removeExact(replaced.ref);
    assert.strictEqual(missingRemove.ok, true);
    assert.strictEqual(missingRemove.removed, false);
  });
}

async function testFaultInjectionLeavesExistingIntact() {
  await withTempJournal(async (directory) => {
    const healthy = makeRecord({ transcript: "keep-A" });
    const first = new MeetingTranscriptRecoveryJournal(directory);
    assert.strictEqual((await first.put(healthy, null)).ok, true);
    const next = makeRecord({
      sequence: 2,
      snapshotId: "snap-2",
      transcript: "B-should-not-commit",
      updatedAt: "2026-09-08T10:00:03.000Z",
    });
    const token = { noteId: 42, draftId: "draft-abc", snapshotId: "snap-1", sequence: 1 };

    async function assertAIntact() {
      const listed = await new MeetingTranscriptRecoveryJournal(directory).list();
      assert.strictEqual(listed.entries.length, 1);
      assert.strictEqual(listed.entries[0].transcript, "keep-A");
    }

    const failOpen = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        open: async () => {
          const error = new Error("open failed");
          error.code = "open-failed";
          throw error;
        },
      }),
    });
    const openResult = await failOpen.put(next, token);
    assert.strictEqual(openResult.ok, false);
    await assertAIntact();

    const failWrite = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        write: async () => {
          const error = new Error("write failed");
          error.code = "write-failed";
          throw error;
        },
      }),
    });
    const writeResult = await failWrite.put(next, token);
    assert.strictEqual(writeResult.ok, false);
    await assertAIntact();

    const failSync = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        sync: async (handle) => {
          if (handle && typeof handle.stat === "function") {
            const stats = await handle.stat();
            if (stats.isFile()) {
              const error = new Error("fsync failed");
              error.code = "fsync-failed";
              throw error;
            }
          }
          const error = new Error("fsync failed");
          error.code = "fsync-failed";
          throw error;
        },
      }),
    });
    const syncResult = await failSync.put(next, token);
    assert.strictEqual(syncResult.ok, false);
    await assertAIntact();

    const failRename = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        rename: async () => {
          const error = new Error("rename failed");
          error.code = "rename-failed";
          throw error;
        },
      }),
    });
    const renameResult = await failRename.put(next, token);
    assert.strictEqual(renameResult.ok, false);
    await assertAIntact();

    const failUnlink = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        rename: async () => {
          const error = new Error("rename failed");
          error.code = "rename-failed";
          throw error;
        },
        unlink: async () => {
          const error = new Error("cleanup failed");
          error.code = "unlink-failed";
          throw error;
        },
      }),
    });
    const cleanupResult = await failUnlink.put(next, token);
    assert.strictEqual(cleanupResult.ok, false);
    await assertAIntact();
  });
}

async function testBoundsAndValidation() {
  await withTempJournal(async (directory, journal) => {
    const tooBigTranscript = makeRecord({ transcript: "x".repeat(2 * 1024 * 1024 + 1) });
    const transcriptLimit = await journal.put(tooBigTranscript, null);
    assert.strictEqual(transcriptLimit.ok, false);
    assert.strictEqual(transcriptLimit.code, "limit-transcript");

    const invalid = await journal.put(makeRecord({ noteId: 1.5 }), null);
    assert.strictEqual(invalid.ok, false);
    const extraKey = await journal.put(makeRecord({ title: "nope" }), null);
    assert.strictEqual(extraKey.ok, false);
    const badTime = await journal.put(makeRecord({ createdAt: "not-iso" }), null);
    assert.strictEqual(badTime.ok, false);
    const arrayRecord = await journal.put([makeRecord()], null);
    assert.strictEqual(arrayRecord.ok, false);
    const pathyId = await journal.put(makeRecord({ draftId: "../etc/passwd" }), null);
    assert.strictEqual(pathyId.ok, false);

    const ok = await journal.put(makeRecord(), null);
    assert.strictEqual(ok.ok, true);
    const missingArg = await journal.put(makeRecord({ sequence: 2, snapshotId: "snap-2" }));
    assert.strictEqual(missingArg.ok, false);
    assert.strictEqual(missingArg.code, "invalid-token");
  });
}

async function testConcurrentPutsSerializeTokenCompare() {
  await withTempJournal(async (directory, journal) => {
    const first = makeRecord({ transcript: "one" });
    assert.strictEqual((await journal.put(first, null)).ok, true);
    const token = { noteId: 42, draftId: "draft-abc", snapshotId: "snap-1", sequence: 1 };
    const a = journal.put(
      makeRecord({
        sequence: 2,
        snapshotId: "snap-2",
        transcript: "two",
        updatedAt: "2026-09-08T10:00:04.000Z",
      }),
      token
    );
    const b = journal.put(
      makeRecord({
        sequence: 2,
        snapshotId: "snap-3",
        transcript: "three",
        updatedAt: "2026-09-08T10:00:05.000Z",
      }),
      token
    );
    const results = await Promise.all([a, b]);
    const oks = results.filter((result) => result.ok);
    const failures = results.filter((result) => !result.ok);
    assert.strictEqual(oks.length, 1);
    assert.strictEqual(failures.length, 1);
    assert.strictEqual(failures[0].code, "stale");
    const listed = await journal.list();
    assert.strictEqual(listed.entries.length, 1);
    assert.ok(listed.entries[0].transcript === "two" || listed.entries[0].transcript === "three");
  });
}

test("Grok foundation: recreation preserves exact snapshot", testRecreationSurvivesExactSnapshot);
test(
  "Grok foundation: bad neighboring files remain evidence",
  testEvidencePreservedForBadNeighbors
);
test(
  "Grok foundation: create-only and exact tokens protect snapshots",
  testTokenCompareAndCreateOnly
);
test(
  "Grok foundation: injected I/O failures preserve the previous record",
  testFaultInjectionLeavesExistingIntact
);
test("Grok foundation: record bounds and validation", testBoundsAndValidation);
test(
  "Grok foundation: concurrent puts serialize expected tokens",
  testConcurrentPutsSerializeTokenCompare
);

function refFor(record) {
  return {
    noteId: record.noteId,
    draftId: record.draftId,
    snapshotId: record.snapshotId,
    sequence: record.sequence,
  };
}
function filenameFor(record) {
  return (
    "note-" +
    record.noteId +
    "-" +
    crypto.createHash("sha256").update(record.draftId).digest("hex") +
    ".json"
  );
}

test("partial writes advance the buffer and file offset until every byte is confirmed", async () => {
  await withTempJournal(async (directory) => {
    let writes = 0;
    const journal = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        write: async (handle, bytes, offset, length, position) => {
          writes++;
          return handle.write(bytes, offset, Math.min(7, length), position);
        },
      }),
    });
    const record = makeRecord({ transcript: "Résumé — 日本語 — exact bytes" });
    assert.equal((await journal.put(record, null)).ok, true);
    assert.ok(writes > 1);
    assert.equal(
      (await new MeetingTranscriptRecoveryJournal(directory).list()).entries[0].transcript,
      record.transcript
    );
  });
});

test("zero, missing and impossible write counts never acknowledge or replace a snapshot", async () => {
  for (const count of [0, undefined, -1, Number.MAX_SAFE_INTEGER]) {
    await withTempJournal(async (directory, good) => {
      const record = makeRecord();
      await good.put(record, null);
      const broken = new MeetingTranscriptRecoveryJournal(directory, {
        fs: wrapFs({
          write: async () => ({ bytesWritten: count }),
        }),
      });
      const result = await broken.put(
        makeRecord({ snapshotId: "snap-2", sequence: 2, transcript: "new" }),
        refFor(record)
      );
      assert.equal(result.ok, false);
      assert.equal((await good.list()).entries[0].transcript, record.transcript);
      assert.equal(
        (await fs.promises.readdir(directory)).filter((name) => name.startsWith(".tmp-")).length,
        0
      );
    });
  }
});

test("missing write, sync, stat and close methods clean only the current owned temp", async () => {
  for (const missing of ["write", "sync", "stat", "close"]) {
    await withTempJournal(async (directory) => {
      const leftover = path.join(directory, ".tmp-prior-crash");
      await fs.promises.writeFile(leftover, "prior evidence");
      const opened = [];
      const injected = wrapFs({
        open: async (...args) => {
          const handle = await fs.promises.open(...args);
          if (args[1] !== "wx") return handle;
          opened.push(handle);
          const proxy = wrapHandle(handle, {});
          delete proxy[missing];
          return proxy;
        },
      });
      try {
        const result = await new MeetingTranscriptRecoveryJournal(directory, {
          fs: injected,
          uniqueTempName: () => ".tmp-owned",
        }).put(makeRecord(), null);
        assert.equal(result.ok, false, missing);
        assert.equal(await fs.promises.readFile(leftover, "utf8"), "prior evidence");
        assert.equal(fs.existsSync(path.join(directory, ".tmp-owned")), false, missing);
      } finally {
        for (const handle of opened) await handle.close().catch(() => {});
      }
    });
  }
});

test("an exclusive temp-name collision preserves the preexisting file", async () => {
  await withTempJournal(async (directory) => {
    const temp = path.join(directory, ".tmp-collision");
    await fs.promises.writeFile(temp, "existing evidence");
    const result = await new MeetingTranscriptRecoveryJournal(directory, {
      uniqueTempName: () => ".tmp-collision",
    }).put(makeRecord(), null);
    assert.equal(result.ok, false);
    assert.equal(await fs.promises.readFile(temp, "utf8"), "existing evidence");
  });
});

test("growth between metadata inspection and descriptor open is rejected before reading", async () => {
  await withTempJournal(async (directory, good) => {
    const record = makeRecord();
    await good.put(record, null);
    const target = path.join(directory, filenameFor(record));
    let altered = false;
    let reads = 0;
    const raced = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        open: async (...args) => {
          const handle = await fs.promises.open(...args);
          if (args[0] === target && typeof args[1] === "number" && !altered) {
            altered = true;
            const writer = await fs.promises.open(target, "r+");
            await writer.truncate(3 * 1024 * 1024 + 1);
            await writer.close();
          }
          return wrapHandle(handle, {
            read: async (current, ...readArgs) => {
              reads++;
              return current.read(...readArgs);
            },
          });
        },
      }),
    });
    const listed = await raced.list();
    assert.equal(reads, 0);
    assert.equal(listed.available, false);
    assert.equal(listed.entries.length, 0);
    assert.ok(listed.blockedNoteIds.includes(record.noteId));
  });
});

test("growth during a descriptor read is bounded to the original size plus one byte", async () => {
  await withTempJournal(async (directory, good) => {
    const record = makeRecord();
    await good.put(record, null);
    const target = path.join(directory, filenameFor(record));
    const original = (await fs.promises.stat(target)).size;
    let grew = false;
    let returned = 0;
    let largestBuffer = 0;
    const raced = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        read: async (handle, buffer, ...args) => {
          largestBuffer = Math.max(largestBuffer, buffer.length);
          const result = await handle.read(buffer, ...args);
          returned += result.bytesRead;
          if (!grew) {
            grew = true;
            const writer = await fs.promises.open(target, "r+");
            await writer.truncate(5 * 1024 * 1024);
            await writer.close();
          }
          return result;
        },
      }),
    });
    const listed = await raced.list();
    assert.equal(listed.available, false);
    assert.equal(listed.entries.length, 0);
    assert.ok(listed.blockedNoteIds.includes(record.noteId));
    assert.ok(largestBuffer <= original + 1);
    assert.ok(returned <= original + 1);
  });
});

test("a swapped open descriptor is rejected before any other file content is read", async () => {
  await withTempJournal(async (directory, good) => {
    const record = makeRecord();
    await good.put(record, null);
    const target = path.join(directory, filenameFor(record));
    const other = path.join(directory, "unrelated.txt");
    await fs.promises.writeFile(other, "synthetic private marker");
    let reads = 0;
    const raced = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        open: async (...args) => {
          const handle = await fs.promises.open(
            args[0] === target ? other : args[0],
            args[1],
            args[2]
          );
          return wrapHandle(handle, {
            read: async (current, ...readArgs) => {
              reads++;
              return current.read(...readArgs);
            },
          });
        },
      }),
    });
    const listed = await raced.list();
    assert.equal(reads, 0);
    assert.equal(listed.available, false);
    assert.ok(listed.blockedNoteIds.includes(record.noteId));
    assert.equal(JSON.stringify(listed).includes("synthetic private marker"), false);
  });
});

test("recognized symlink, non-file and unreadable entries block the affected notes", async () => {
  await withTempJournal(async (directory, good) => {
    await good.put(makeRecord(), null);
    const unsafe = "note-91-" + "a".repeat(64) + ".json";
    const unreadable = "note-92-" + "b".repeat(64) + ".json";
    const folder = "note-93-" + "c".repeat(64) + ".json";
    await fs.promises.writeFile(path.join(directory, unsafe), "do not read");
    await fs.promises.writeFile(path.join(directory, unreadable), "retained");
    await fs.promises.mkdir(path.join(directory, folder));
    const guarded = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        lstat: async (target) => {
          if (path.basename(target) === unreadable)
            throw Object.assign(new Error("PRIVATE_PATH must not escape"), { code: "EACCES" });
          const stats = await fs.promises.lstat(target);
          if (path.basename(target) === unsafe) stats.isSymbolicLink = () => true;
          return stats;
        },
      }),
    });
    const listed = await guarded.list();
    assert.equal(listed.available, false);
    assert.equal(listed.entries[0].noteId, 42);
    for (const id of [91, 92, 93]) assert.ok(listed.blockedNoteIds.includes(id));
    assert.equal(JSON.stringify(listed).includes("PRIVATE_PATH"), false);
    assert.equal(fs.existsSync(path.join(directory, unreadable)), true);
  });
});

test("streamed directory discovery stops at the first over-limit entry and refuses mutation", async () => {
  await withTempJournal(async (directory) => {
    const sample = path.join(directory, ".tmp-sample");
    await fs.promises.writeFile(sample, "x");
    const stats = await fs.promises.lstat(sample);
    let readCalls = 0;
    let closed = 0;
    const limited = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        opendir: async (_directory, options) => {
          assert.equal(options.bufferSize, 1);
          let cursor = 0;
          return {
            read: async () => {
              cursor++;
              readCalls++;
              return cursor <= 10000 ? { name: ".tmp-" + cursor } : null;
            },
            close: async () => {
              closed++;
            },
          };
        },
        lstat: async (target) => (target === directory ? fs.promises.lstat(target) : stats),
      }),
    });
    const listed = await limited.list();
    assert.equal(listed.available, false);
    assert.ok(listed.issues.some((issue) => issue.code === "limit-entries"));
    assert.equal(readCalls, 201);
    assert.equal(closed, 1);
    const put = await limited.put(makeRecord(), null);
    assert.equal(put.ok, false);
    assert.equal(put.code, "inventory-incomplete");
    assert.equal(readCalls, 402);
    assert.deepEqual(await fs.promises.readdir(directory), [".tmp-sample"]);
  });
});

test("more than fifty valid records produce an incomplete inventory and blocked omitted notes", async () => {
  await withTempJournal(async (directory, journal) => {
    for (let id = 1; id <= 51; id++) {
      const record = makeRecord({ noteId: id, draftId: "draft-" + id });
      await fs.promises.writeFile(
        path.join(directory, filenameFor(record)),
        JSON.stringify(record)
      );
    }
    const listed = await journal.list();
    assert.equal(listed.available, false);
    assert.equal(listed.entries.length, 50);
    const accounted = new Set([
      ...listed.entries.map((entry) => entry.noteId),
      ...listed.blockedNoteIds,
    ]);
    assert.equal(accounted.size, 51);
    assert.ok(listed.issues.some((issue) => issue.code === "limit-records"));
    assert.equal((await journal.put(makeRecord({ noteId: 100 }), null)).ok, false);
    assert.equal((await fs.promises.readdir(directory)).length, 51);
  });
});

test("directory byte cap includes retained unknown files and the temporary replacement peak", async () => {
  await withTempJournal(async (directory, journal) => {
    const record = makeRecord();
    await journal.put(record, null);
    const size = (await fs.promises.stat(path.join(directory, filenameFor(record)))).size;
    const extra = await fs.promises.open(path.join(directory, ".tmp-large-evidence"), "wx");
    await extra.truncate(32 * 1024 * 1024 - size);
    await extra.close();
    const replacement = await journal.put(
      makeRecord({ sequence: 2, snapshotId: "snap-2" }),
      refFor(record)
    );
    assert.equal(replacement.ok, false);
    assert.equal(replacement.code, "limit-bytes");
    assert.equal((await journal.list()).entries[0].snapshotId, record.snapshotId);
  });
});

test("a full directory reserves space for the atomic replacement temporary file", async () => {
  await withTempJournal(async (directory, journal) => {
    const record = makeRecord();
    await journal.put(record, null);
    for (let i = 0; i < 199; i++)
      await fs.promises.writeFile(path.join(directory, ".tmp-evidence-" + i), "");
    const result = await journal.put(
      makeRecord({ sequence: 2, snapshotId: "snap-2" }),
      refFor(record)
    );
    assert.equal(result.ok, false);
    assert.equal(result.code, "limit-entries");
    assert.equal((await journal.list()).entries[0].snapshotId, record.snapshotId);
  });
});

test("an absent directory is known empty without a discovery write; a disappeared directory is unavailable", async () => {
  await withTempJournal(async (directory) => {
    const missing = path.join(directory, "not-created");
    const fresh = new MeetingTranscriptRecoveryJournal(missing);
    assert.deepEqual(await fresh.list(), {
      available: true,
      entries: [],
      issues: [],
      blockedNoteIds: [],
    });
    assert.equal(fs.existsSync(missing), false);
    const raced = new MeetingTranscriptRecoveryJournal(directory, {
      fs: wrapFs({
        opendir: async () => {
          throw Object.assign(new Error("directory disappeared"), { code: "ENOENT" });
        },
      }),
    });
    assert.equal((await raced.list()).available, false);
    assert.equal((await fresh.put(makeRecord(), null)).ok, true);
  });
});

test("directory setup failures return controlled text without exception paths", async () => {
  await withTempJournal(async (directory) => {
    const journal = new MeetingTranscriptRecoveryJournal(path.join(directory, "missing"), {
      fs: wrapFs({
        lstat: async () => {
          throw Object.assign(new Error("PRIVATE_PATH account-data"), { code: "EACCES" });
        },
      }),
    });
    const result = await journal.list();
    assert.equal(result.available, false);
    assert.equal(JSON.stringify(result).includes("PRIVATE_PATH"), false);
    assert.equal((await journal.put(makeRecord(), null)).ok, false);
  });
});

test("UTF-8 byte limits, real calendar dates, trailing newlines and serialized expansion are validated", async () => {
  await withTempJournal(async (_directory, journal) => {
    for (const patch of [
      { transcript: "é".repeat(1024 * 1024 + 1) },
      { transcript: "\u0000".repeat(600000) },
      { createdAt: "2026-02-30T12:00:00.000Z" },
      { updatedAt: "2026-09-08T24:00:00.000Z" },
      { draftId: "safe\n" },
      { baseline: { ...baseline(), revision: "a".repeat(64) + "\n" } },
    ])
      assert.equal((await journal.put(makeRecord(patch), null)).ok, false);
  });
});

test("stale concurrent removal cannot delete a newly replaced snapshot", async () => {
  await withTempJournal(async (_directory, journal) => {
    const record = makeRecord();
    await journal.put(record, null);
    const b = makeRecord({ sequence: 2, snapshotId: "snap-2", transcript: "retained B" });
    const [replace, remove] = await Promise.all([
      journal.put(b, refFor(record)),
      journal.removeExact(refFor(record)),
    ]);
    assert.equal(replace.ok, true);
    assert.equal(remove.ok, false);
    assert.equal((await journal.list()).entries[0].transcript, b.transcript);
  });
});
