const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/helpers/meetingTranscriptPersistence.ts");

const segment = (id, text) => ({ id, text, source: "system" });
const serialize = (segments) => segments.map((s) => s.text).join("|");

// The note editor swaps from live segments to the stored transcript the moment
// isRecording flips, while the main-side stop can take seconds — so the
// captured segments must be written before that stop is awaited, or the tail
// since the last periodic save visibly disappears until the stop returns.
test("captured segments are written before the stop is awaited", async () => {
  const { persistFinalTranscriptAroundStop } = await load();
  const events = [];

  const result = await persistFinalTranscriptAroundStop({
    segments: [segment("a", "hello"), segment("b", "world")],
    serializeSegments: serialize,
    persist: async (transcript) => {
      events.push(`persist:${transcript}`);
    },
    stop: async () => {
      events.push("stop");
      return { diarizationSessionId: "diar-1" };
    },
    fallbackTranscript: () => {
      throw new Error("main's transcript must not be consulted when segments exist");
    },
  });

  assert.deepEqual(events, ["persist:hello|world", "stop"]);
  assert.deepEqual(result, { diarizationSessionId: "diar-1" });
});

test("a segment-less recording writes main's final transcript after the stop", async () => {
  const { persistFinalTranscriptAroundStop } = await load();
  const events = [];
  let stopped = false;

  await persistFinalTranscriptAroundStop({
    segments: [],
    serializeSegments: () => {
      throw new Error("must not serialize an empty segment list");
    },
    persist: async (transcript) => {
      events.push(`persist:${transcript}`);
    },
    stop: async () => {
      stopped = true;
      events.push("stop");
      return null;
    },
    // Only available once main has flushed its final text.
    fallbackTranscript: () => (stopped ? "main text" : ""),
  });

  assert.deepEqual(events, ["stop", "persist:main text"]);
});

test("nothing is written when there are neither segments nor a fallback transcript", async () => {
  const { persistFinalTranscriptAroundStop } = await load();
  let persisted = 0;

  await persistFinalTranscriptAroundStop({
    segments: [],
    serializeSegments: serialize,
    persist: async () => {
      persisted += 1;
    },
    stop: async () => null,
    fallbackTranscript: () => "",
  });

  assert.equal(persisted, 0);
});

test("the stop result is only returned once the early write has settled", async () => {
  const { persistFinalTranscriptAroundStop } = await load();
  let releaseWrite;
  const write = new Promise((resolve) => {
    releaseWrite = resolve;
  });
  let settled = false;

  const pending = persistFinalTranscriptAroundStop({
    segments: [segment("a", "hello")],
    serializeSegments: serialize,
    persist: () => write,
    stop: async () => "stopped",
    fallbackTranscript: () => "",
  }).then((value) => {
    settled = true;
    return value;
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    settled,
    false,
    "the caller must not proceed while the transcript write is in flight"
  );

  releaseWrite();
  assert.equal(await pending, "stopped");
});

test("segments first published during stop use structured persistence instead of raw fallback", async () => {
  const { persistFinalTranscriptAroundStop } = await load();
  let segments = [];
  const writes = [];
  await persistFinalTranscriptAroundStop({
    segments,
    finalSegments: () => segments,
    serializeSegments: serialize,
    persist: async (text) => {
      writes.push(text);
    },
    stop: async () => {
      segments = [segment("a", "final words")];
    },
    fallbackTranscript: () => {
      throw new Error("must use speaker segments");
    },
  });
  assert.deepEqual(writes, ["final words"]);
});

test("an early save rejection is handled while main stop is pending", async () => {
  const { persistFinalTranscriptAroundStop } = await load();
  let releaseStop;
  const stopped = new Promise((resolve) => {
    releaseStop = resolve;
  });
  const pending = persistFinalTranscriptAroundStop({
    segments: [segment("a", "retained")],
    serializeSegments: serialize,
    persist: async () => {
      throw new Error("synthetic save failed");
    },
    stop: () => stopped,
    fallbackTranscript: () => "",
  });
  const rejected = assert.rejects(pending, /synthetic save failed/);
  await new Promise((resolve) => setImmediate(resolve));
  releaseStop();
  await rejected;
});

test("a final retraction removes an early segment instead of leaving it saved", async () => {
  const { persistFinalTranscriptAroundStop } = await load();
  const writes = [];
  await persistFinalTranscriptAroundStop({
    segments: [segment("a", "retracted echo")],
    finalSegments: () => [],
    serializeSegments: JSON.stringify,
    persist: async (text) => {
      writes.push(text);
    },
    stop: async () => {},
    fallbackTranscript: () => "",
  });
  assert.deepEqual(JSON.parse(writes.at(-1)), []);
});

test("failed meeting saves retain exact text and require a positive retry acknowledgement", async () => {
  const { createMeetingTranscriptSaver } = await load();
  const writes = [];
  const pending = [];
  const errors = [];
  let result = { success: false, status: "pending", recovery: "memory-only" };
  const saver = createMeetingTranscriptSaver({
    persist: async ({ noteId: id, transcript }) => {
      writes.push([id, transcript]);
      return result;
    },
    onFailure: (id, error) => errors.push([id, error]),
    onPendingChange: (ids) => pending.push(ids),
  });
  assert.equal(await saver.save(4, "original raw transcript"), false);
  assert.equal(saver.hasPending(4), true);
  result = undefined;
  assert.equal(await saver.retry(), false);
  assert.equal(saver.hasPending(4), true);
  result = { success: true, status: "saved", recovery: "none" };
  assert.equal(await saver.retry(), true);
  assert.equal(saver.hasPending(4), false);
  assert.deepEqual(writes, Array(3).fill([4, "original raw transcript"]));
  assert.equal(errors.length, 2);
  assert.deepEqual(pending.at(-1), []);
});

test("rejected IPC saves are recoverable while another note is saved", async () => {
  const { createMeetingTranscriptSaver } = await load();
  const writes = [];
  let fail = true;
  const saver = createMeetingTranscriptSaver({
    persist: async ({ noteId: id, transcript }) => {
      writes.push([id, transcript]);
      if (fail && id === 1) throw new Error("disk full");
      return { success: true, status: "saved", recovery: "none" };
    },
    onFailure() {},
    onPendingChange() {},
  });
  assert.equal(await saver.save(1, "first meeting"), false);
  assert.equal(await saver.save(2, "second meeting"), true);
  fail = false;
  assert.equal(await saver.retry(), true);
  assert.deepEqual(writes, [
    [1, "first meeting"],
    [2, "second meeting"],
    [1, "first meeting"],
  ]);
});

test("a slow periodic write cannot overwrite the newer final transcript", async () => {
  const { createMeetingTranscriptSaver } = await load();
  let finishFirst;
  const firstWrite = new Promise((resolve) => {
    finishFirst = resolve;
  });
  const writes = [];
  let stored = "";
  const saver = createMeetingTranscriptSaver({
    persist: async ({ transcript }) => {
      writes.push(transcript);
      if (transcript === "periodic") await firstWrite;
      stored = transcript;
      return { success: true, status: "saved", recovery: "none" };
    },
    onFailure() {},
    onPendingChange() {},
  });
  const first = saver.save(1, "periodic");
  await new Promise((resolve) => setImmediate(resolve));
  const obsolete = saver.save(1, "older queued save");
  const final = saver.save(1, "final with tail");
  finishFirst();
  await Promise.all([first, obsolete, final]);
  assert.equal(stored, "final with tail");
  assert.deepEqual(writes, ["periodic", "final with tail"]);
});

test("a failed final snapshot replaces an older failed periodic snapshot for retry", async () => {
  const { createMeetingTranscriptSaver } = await load();
  const writes = [];
  let success = false;
  const saver = createMeetingTranscriptSaver({
    persist: async ({ transcript }) => {
      writes.push(transcript);
      return {
        success,
        status: success ? "saved" : "pending",
        recovery: success ? "none" : "memory-only",
      };
    },
    onFailure() {},
    onPendingChange() {},
  });
  await saver.save(8, "periodic");
  await saver.save(8, "complete raw transcript");
  success = true;
  await saver.retry();
  assert.deepEqual(writes, ["periodic", "complete raw transcript", "complete raw transcript"]);
});

const recovered = (overrides = {}) => ({
  version: 1,
  noteId: 31,
  draftId: "retained-draft",
  snapshotId: "retained-snapshot",
  sequence: 4,
  transcript: "exact recovered \u2603 text",
  baseline: {
    clientNoteId: "note-fixture",
    createdAt: "2026-09-08T10:00:00.000Z",
    revision: "a".repeat(64),
  },
  createdAt: "2026-09-08T11:00:00.000Z",
  updatedAt: "2026-09-08T11:00:00.000Z",
  failureCode: "save-failed",
  ...overrides,
});
const refOf = ({ noteId, draftId, snapshotId, sequence }) => ({
  noteId,
  draftId,
  snapshotId,
  sequence,
});

test("recreated saver imports durable recovery silently and explicit retry uses the original exact token", async () => {
  const { createMeetingTranscriptSaver } = await load();
  const saves = [];
  const retries = [];
  const pending = [];
  const saver = createMeetingTranscriptSaver({
    persist: async (request) => {
      saves.push(request);
      throw Error("must not save on load");
    },
    retryRecovery: async (ref) => {
      retries.push(ref);
      return { success: true, status: "saved", recovery: "none", ref };
    },
    onFailure() {},
    onPendingChange: (ids) => pending.push(ids),
  });
  saver.importRecovery([recovered()]);
  assert.deepEqual(saves, []);
  assert.deepEqual(retries, []);
  assert.deepEqual(pending.at(-1), [31]);
  assert.equal(saver.getRecoveryEntries()[0].transcript, recovered().transcript);
  assert.equal(saver.getRecoveryEntries()[0].restored, true);
  assert.equal(await saver.retry(), true);
  assert.deepEqual(retries, [refOf(recovered())]);
  assert.equal(saver.hasPending(31), false);
});

test("memory-only retry keeps an immutable original envelope and never calls durable retry", async () => {
  const { createMeetingTranscriptSaver } = await load();
  const saves = [];
  let succeed = false;
  const saver = createMeetingTranscriptSaver({
    persist: async (request) => {
      assert.equal(Object.isFrozen(request), true);
      saves.push(request);
      return {
        success: succeed,
        status: succeed ? "saved" : "pending",
        recovery: succeed ? "none" : "memory-only",
        ref: refOf(request),
      };
    },
    retryRecovery: async () => {
      throw Error("must not use a journal receipt that does not exist");
    },
    onFailure() {},
    onPendingChange() {},
  });
  await saver.save(32, "not yet journaled");
  succeed = true;
  assert.equal(await saver.retry(), true);
  assert.equal(saves[0], saves[1]);
});

test("late successful A receipt cannot remove newer B; B keeps the draft and increases sequence", async () => {
  const { createMeetingTranscriptSaver } = await load();
  let finishA;
  const writing = new Promise((resolve) => {
    finishA = resolve;
  });
  const saves = [];
  const saver = createMeetingTranscriptSaver({
    persist: async (request) => {
      saves.push(request);
      if (request.transcript === "A") {
        await writing;
        return { success: true, status: "saved", recovery: "none", ref: refOf(request) };
      }
      return { success: false, status: "pending", recovery: "memory-only", ref: refOf(request) };
    },
    onFailure() {},
    onPendingChange() {},
  });
  const a = saver.save(33, "A");
  await new Promise((resolve) => setImmediate(resolve));
  const b = saver.save(33, "B");
  finishA();
  assert.deepEqual(await Promise.all([a, b]), [true, false]);
  assert.equal(saver.getRecoveryEntries()[0].transcript, "B");
  assert.equal(saves[0].draftId, saves[1].draftId);
  assert.equal(saves[1].sequence, saves[0].sequence + 1);
  assert.notEqual(saves[0].snapshotId, saves[1].snapshotId);
});

test("a mismatched receipt cannot acknowledge or mark the latest transcript durable", async () => {
  const { createMeetingTranscriptSaver } = await load();
  const saver = createMeetingTranscriptSaver({
    persist: async (request) => ({
      success: true,
      status: "saved",
      recovery: "durable",
      ref: { ...refOf(request), snapshotId: "wrong" },
    }),
    onFailure() {},
    onPendingChange() {},
  });
  assert.equal(await saver.save(34, "retained"), false);
  assert.equal(saver.getRecoveryEntries()[0].recovery, "memory-only");
});

test("journal cleanup warning stays separate from a confirmed successful note save", async () => {
  const { createMeetingTranscriptSaver } = await load();
  let observed;
  const saver = createMeetingTranscriptSaver({
    persist: async (request) => ({
      success: true,
      status: "saved",
      recovery: "durable",
      ref: refOf(request),
      message: "Saved; recovery cleanup needs attention.",
    }),
    onFailure() {
      throw Error("must not claim the confirmed save failed");
    },
    onPendingChange() {},
    onRecoveryChange: (entries, warnings) => {
      observed = { entries, warnings };
    },
  });
  assert.equal(await saver.save(35, "saved"), true);
  assert.deepEqual(observed.entries, []);
  assert.equal(observed.warnings.length, 1);
  assert.equal(saver.hasPending(35), false);
});

test("unknown-baseline and conflict records stay reviewable without blind retry writes", async () => {
  const { createMeetingTranscriptSaver } = await load();
  let calls = 0;
  const saver = createMeetingTranscriptSaver({
    persist: async () => {
      calls++;
    },
    retryRecovery: async () => {
      calls++;
    },
    onFailure() {},
    onPendingChange() {},
  });
  saver.importRecovery([recovered({ baseline: null, failureCode: "baseline-unavailable" })]);
  assert.equal(await saver.retry(), false);
  assert.equal(calls, 0);
  assert.equal(saver.getRecoveryEntries()[0].retryable, false);
  assert.equal(saver.getRecoveryEntries()[0].transcript, recovered().transcript);
});

test("discovery cannot replace newer live text with an older saved copy", async () => {
  const { createMeetingTranscriptSaver } = await load();
  const saver = createMeetingTranscriptSaver({
    persist: async (request) => ({
      success: false,
      status: "pending",
      recovery: "memory-only",
      ref: refOf(request),
    }),
    onFailure() {},
    onPendingChange() {},
  });
  saver.importRecovery([recovered()]);
  await saver.save(31, "newest unjournaled tail");
  saver.importRecovery([recovered()]);
  const [entry] = saver.getRecoveryEntries();
  assert.equal(entry.transcript, "newest unjournaled tail");
  assert.equal(entry.recovery, "memory-only");
  assert.equal(entry.sequence, 5);
});

test("two recovered draft lineages remain reviewable and neither overwrites the other", async () => {
  const { createMeetingTranscriptSaver } = await load();
  const saver = createMeetingTranscriptSaver({
    persist: async () => {},
    onFailure() {},
    onPendingChange() {},
  });
  saver.importRecovery([
    recovered(),
    recovered({ draftId: "other-draft", transcript: "other retained text" }),
  ]);
  const entries = saver.getRecoveryEntries();
  assert.equal(entries.length, 2);
  assert.deepEqual(
    entries.map((entry) => entry.transcript),
    [recovered().transcript, "other retained text"]
  );
  assert.equal(entries[1].retryable, false);
  assert.equal(saver.hasPending(31), true);
});
