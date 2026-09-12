const { createHash } = require("node:crypto");

const validId = (value) =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 128 &&
  !/[^A-Za-z0-9_-]/.test(value);
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_TRACKED = 50;
const BASELINE_FIELDS = [
  "id",
  "client_note_id",
  "created_at",
  "updated_at",
  "deleted_at",
  "note_type",
  "title",
  "content",
  "enhanced_content",
  "enhancement_prompt",
  "enhanced_at_content_hash",
  "transcript",
  "folder_id",
  "space_id",
  "calendar_event_id",
  "participants",
  "diarization_enabled",
  "expected_speaker_count",
];
const boundedIdentity = (v) => typeof v === "string" && v.trim().length > 0 && v.length <= 256;
function captureMeetingNoteBaseline(note) {
  if (
    !note ||
    note.deleted_at ||
    !Number.isSafeInteger(note.id) ||
    note.id <= 0 ||
    !boundedIdentity(note.client_note_id) ||
    !boundedIdentity(note.created_at)
  )
    return null;
  const projection = Object.fromEntries(BASELINE_FIELDS.map((key) => [key, note[key] ?? null]));
  return {
    clientNoteId: note.client_note_id,
    createdAt: note.created_at,
    revision: createHash("sha256").update(JSON.stringify(projection), "utf8").digest("hex"),
  };
}
const refOf = (r) => ({
  noteId: r.noteId,
  draftId: r.draftId,
  snapshotId: r.snapshotId,
  sequence: r.sequence,
});
const sameRef = (a, b) =>
  !!a &&
  !!b &&
  a.noteId === b.noteId &&
  a.draftId === b.draftId &&
  a.snapshotId === b.snapshotId &&
  a.sequence === b.sequence;
const validRef = (r) =>
  r &&
  typeof r === "object" &&
  !Array.isArray(r) &&
  Number.isSafeInteger(r.noteId) &&
  r.noteId > 0 &&
  validId(r.draftId) &&
  validId(r.snapshotId) &&
  Number.isSafeInteger(r.sequence) &&
  r.sequence > 0;
const validSnapshot = (r) =>
  validRef(r) &&
  Object.keys(r).every((k) =>
    ["noteId", "draftId", "snapshotId", "sequence", "transcript"].includes(k)
  ) &&
  typeof r.transcript === "string" &&
  Buffer.byteLength(r.transcript, "utf8") <= MAX_TEXT_BYTES;
const refOnly = (r) =>
  validRef(r) &&
  Object.keys(r).every((k) => ["noteId", "draftId", "snapshotId", "sequence"].includes(k));
const validRecord = (r) => {
  if (
    !r ||
    typeof r !== "object" ||
    Array.isArray(r) ||
    r.version !== 1 ||
    !validSnapshot({ ...refOf(r), transcript: r.transcript }) ||
    !Object.keys(r).every((k) =>
      [
        "version",
        "noteId",
        "draftId",
        "snapshotId",
        "sequence",
        "transcript",
        "baseline",
        "createdAt",
        "updatedAt",
        "failureCode",
      ].includes(k)
    ) ||
    !["save-failed", "baseline-unavailable", "conflict"].includes(r.failureCode) ||
    ![r.createdAt, r.updatedAt].every((v) => boundedIdentity(v) && Number.isFinite(Date.parse(v)))
  )
    return false;
  const b = r.baseline;
  return (
    b === null ||
    (!!b &&
      typeof b === "object" &&
      !Array.isArray(b) &&
      Object.keys(b).length === 3 &&
      Object.keys(b).every((k) => ["clientNoteId", "createdAt", "revision"].includes(k)) &&
      boundedIdentity(b.clientNoteId) &&
      boundedIdentity(b.createdAt) &&
      typeof b.revision === "string" &&
      b.revision.length === 64 &&
      !/[^a-f0-9]/.test(b.revision))
  );
};
const sameIdentity = (note, baseline) =>
  baseline &&
  note &&
  !note.deleted_at &&
  note.client_note_id === baseline.clientNoteId &&
  note.created_at === baseline.createdAt;
const message = {
  conflict: "This note changed or was removed. The retained transcript has not replaced it.",
  pending: "The meeting transcript could not be saved. Its recovery copy is kept on this computer.",
  memory:
    "The latest meeting transcript is only kept in this window. Keep OpenWhispr open until saving succeeds.",
  stale: "The recovery version changed. Your retained transcript has not replaced the note.",
};

function createMeetingTranscriptRecoveryService({
  journal,
  readNote,
  commitIfUnchanged,
  onNoteSaved = () => {},
  now = () => new Date(),
}) {
  const states = new Map();
  let chain = Promise.resolve();
  const enqueue = (fn) => {
    const result = chain.then(fn, fn);
    chain = result.catch(() => {});
    return result;
  };
  const timestamp = () => new Date(now()).toISOString();
  const inventory = async () => {
    try {
      const result = await journal.list();
      if (
        !result ||
        typeof result.available !== "boolean" ||
        !Array.isArray(result.entries) ||
        !Array.isArray(result.issues) ||
        !Array.isArray(result.blockedNoteIds)
      )
        throw new Error();
      const records = result.entries.filter(validRecord);
      if (
        records.length !== result.entries.length ||
        result.entries.length > MAX_TRACKED ||
        !result.blockedNoteIds.every((id) => Number.isSafeInteger(id) && id > 0) ||
        !result.issues.every(
          (issue) => issue && typeof issue.code === "string" && typeof issue.message === "string"
        )
      ) {
        return {
          available: false,
          entries: records.slice(0, MAX_TRACKED),
          blockedNoteIds: [],
          issues: [
            {
              code: "inventory-invalid",
              message:
                "Meeting recovery storage returned an incomplete record. Existing copies have been kept.",
            },
          ],
        };
      }
      return result;
    } catch {
      return {
        available: false,
        entries: [],
        blockedNoteIds: [],
        issues: [
          {
            code: "directory-unavailable",
            message: "Meeting recovery storage could not be read. Existing copies have been kept.",
          },
        ],
      };
    }
  };
  const result = (state, status, success = false, warning) => ({
    success,
    status,
    recovery:
      state?.durableRef && sameRef(state.record, state.durableRef)
        ? "durable"
        : success
          ? "none"
          : "memory-only",
    ...(state ? { ref: refOf(state.record) } : {}),
    ...(warning
      ? { message: warning }
      : !success
        ? {
            message:
              status === "conflict"
                ? message.conflict
                : status === "stale"
                  ? message.stale
                  : state?.durableRef && sameRef(state.record, state.durableRef)
                    ? message.pending
                    : message.memory,
          }
        : {}),
  });
  const room = (noteId) => {
    if (states.has(noteId)) return true;
    for (const [id, state] of states) {
      if (states.size < MAX_TRACKED) break;
      if (state.saved && !state.durableRef) states.delete(id);
    }
    return states.size < MAX_TRACKED;
  };
  const put = async (state) => {
    try {
      const stored = await journal.put(state.record, state.durableRef || null);
      if (stored?.ok && sameRef(stored.ref, state.record)) {
        state.durableRef = refOf(state.record);
        return true;
      }
    } catch {
      /* Preserve the exact renderer and service memory snapshot. */
    }
    return false;
  };
  const complete = async (state, note, status, notify) => {
    state.saved = true;
    state.committedBaseline = captureMeetingNoteBaseline(note);
    let warning = "";
    if (state.durableRef) {
      // Never delete an older or newer snapshot on behalf of this receipt.
      if (sameRef(state.durableRef, state.record)) {
        try {
          const removed = await journal.removeExact(state.durableRef);
          if (removed?.ok) state.durableRef = null;
          else
            warning =
              "The meeting transcript is saved, but its recovery copy could not be cleared. Check recovery storage again.";
        } catch {
          warning =
            "The meeting transcript is saved, but its recovery copy could not be cleared. Check recovery storage again.";
        }
      } else
        warning = "The meeting transcript is saved. An older recovery copy still needs review.";
    }
    if (notify) {
      try {
        await onNoteSaved(note);
      } catch {
        warning =
          "The meeting transcript is saved, but a follow-up note notification needs attention.";
      }
    }
    return result(state, status, true, warning);
  };
  const attempt = async (state) => {
    const record = state.record;
    let current;
    try {
      current = readNote(record.noteId);
    } catch {
      await put(state);
      return result(state, "pending");
    }
    if (!record.baseline) {
      await put(state);
      return result(state, "conflict");
    }
    if (sameIdentity(current, record.baseline) && current.transcript === record.transcript)
      return complete(state, current, "already-saved", false);
    let committed;
    try {
      committed = commitIfUnchanged({
        noteId: record.noteId,
        baseline: record.baseline,
        transcript: record.transcript,
      });
    } catch {
      await put(state);
      return result(state, "pending");
    }
    if (committed?.status !== "saved") {
      await put(state);
      return result(state, "conflict");
    }
    // The production callback provides transactional verification and rollback.
    // Reject a malformed adapter receipt; a bare success boolean is insufficient.
    if (
      !sameIdentity(committed.note, record.baseline) ||
      committed.note.id !== record.noteId ||
      committed.note.transcript !== record.transcript
    ) {
      await put(state);
      return result(state, "pending");
    }
    return complete(state, committed.note, "saved", true);
  };
  const save = async (request) => {
    if (!validSnapshot(request))
      return result(
        null,
        "stale",
        false,
        "The meeting transcript request is invalid or exceeds the recovery size limit. Keep this window open."
      );
    request = { ...request };
    const list = await inventory();
    const existing = list.entries.filter((r) => r.noteId === request.noteId);
    let state = states.get(request.noteId);
    if (!state && existing.length === 1 && existing[0].draftId === request.draftId) {
      state = {
        record: existing[0],
        durableRef: refOf(existing[0]),
        saved: false,
        committedBaseline: null,
      };
      if (!room(request.noteId)) return result(null, "pending", false, message.memory);
      states.set(request.noteId, state);
    }
    if (state) {
      const previous = state.record;
      if (previous.draftId !== request.draftId) {
        // A new renderer can start a new healthy lineage only after the old
        // lineage has been positively saved and its recovery file removed.
        if (!state.saved || state.durableRef)
          return { ...result(null, "conflict"), ref: refOf(request) };
        states.delete(request.noteId);
        state = null;
      } else if (
        request.sequence < previous.sequence ||
        (request.sequence === previous.sequence &&
          (!sameRef(previous, request) || previous.transcript !== request.transcript)) ||
        (request.sequence > previous.sequence && request.snapshotId === previous.snapshotId)
      )
        return { ...result(null, "stale"), ref: refOf(request) };
    }
    if (
      existing.some((r) => r.draftId !== request.draftId) ||
      existing.length > 1 ||
      list.blockedNoteIds.includes(request.noteId)
    )
      return { ...result(null, "conflict"), ref: refOf(request) };
    // Unknown inventories block first writes. A known memory-only failed draft
    // may still retry its original baseline if secondary storage is unavailable.
    if (!list.available && (!state || state.saved || state.durableRef)) {
      if (!state && room(request.noteId)) {
        const time = timestamp();
        // Preserve the fact that the baseline was unknown. A later Retry must
        // never adopt a freshly edited note as permission for this older text.
        state = {
          record: {
            version: 1,
            ...request,
            baseline: null,
            createdAt: time,
            updatedAt: time,
            failureCode: "baseline-unavailable",
          },
          durableRef: null,
          saved: false,
          committedBaseline: null,
        };
        states.set(request.noteId, state);
      }
      if (state && !sameRef(state.record, request)) {
        const previous = state.record;
        const baseline = state.saved ? state.committedBaseline : previous.baseline;
        state.record = {
          version: 1,
          ...request,
          baseline,
          createdAt: previous.createdAt,
          updatedAt: timestamp(),
          failureCode: baseline ? "save-failed" : "baseline-unavailable",
        };
        state.saved = false;
      }
      return {
        ...result(null, state ? "pending" : "conflict", false, message.memory),
        ref: refOf(request),
      };
    }
    if (!state) {
      if (!room(request.noteId))
        return { ...result(null, "pending", false, message.memory), ref: refOf(request) };
      let baseline = null;
      try {
        baseline = captureMeetingNoteBaseline(readNote(request.noteId));
      } catch {
        /* Unknown stays unknown. */
      }
      const time = timestamp();
      state = {
        record: {
          version: 1,
          ...request,
          baseline,
          createdAt: time,
          updatedAt: time,
          failureCode: baseline ? "save-failed" : "baseline-unavailable",
        },
        durableRef: null,
        saved: false,
        committedBaseline: null,
      };
      states.set(request.noteId, state);
    } else if (!sameRef(state.record, request)) {
      const previous = state.record;
      let baseline = previous.baseline;
      if (state.saved && state.durableRef) baseline = state.committedBaseline;
      else if (state.saved) {
        try {
          baseline = captureMeetingNoteBaseline(readNote(request.noteId));
        } catch {
          baseline = null;
        }
      }
      state.record = {
        version: 1,
        ...request,
        baseline,
        createdAt: previous.createdAt,
        updatedAt: timestamp(),
        failureCode: baseline ? "save-failed" : "baseline-unavailable",
      };
      state.saved = false;
    } else if (state.saved) {
      // An identical duplicate is an acknowledgement query, not permission to
      // overwrite edits that arrived after the earlier successful save.
      let current;
      try {
        current = readNote(request.noteId);
      } catch {
        return result(state, "pending");
      }
      if (sameIdentity(current, state.record.baseline) && current.transcript === request.transcript)
        return complete(state, current, "already-saved", false);
      return result(state, "conflict");
    }
    if (state.durableRef && !sameRef(state.durableRef, state.record) && !(await put(state)))
      return result(state, "pending");
    return attempt(state);
  };
  const retry = async (ref) => {
    if (!refOnly(ref)) return result(null, "stale");
    const list = await inventory();
    const record = list.entries.find((r) => sameRef(r, ref));
    const cached = states.get(ref.noteId);
    if (
      !record ||
      (cached && (!sameRef(cached.record, ref) || cached.record.transcript !== record.transcript))
    )
      return { ...result(null, "stale"), ref: { ...ref } };
    if (
      !list.available ||
      list.blockedNoteIds.includes(ref.noteId) ||
      list.entries.some((r) => r.noteId === ref.noteId && r.draftId !== ref.draftId)
    )
      return {
        success: false,
        status: "conflict",
        recovery: "durable",
        ref: { ...ref },
        message: message.conflict,
      };
    if (!room(ref.noteId))
      return {
        success: false,
        status: "pending",
        recovery: "durable",
        ref: { ...ref },
        message: message.pending,
      };
    const state = cached || {
      record,
      durableRef: refOf(record),
      saved: false,
      committedBaseline: null,
    };
    states.set(ref.noteId, state);
    return attempt(state);
  };
  return {
    listPending: () => enqueue(inventory),
    save: (request) => enqueue(() => save(request)),
    retry: (ref) => enqueue(() => retry(ref)),
  };
}

module.exports = { captureMeetingNoteBaseline, createMeetingTranscriptRecoveryService };
