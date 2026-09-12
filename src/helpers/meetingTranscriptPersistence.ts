import type { TranscriptSegment } from "../stores/meetingRecordingStore";
import { createSerialQueue } from "../utils/serialQueue";

export interface MeetingTranscriptSnapshotRef {
  noteId: number;
  draftId: string;
  snapshotId: string;
  sequence: number;
}

export interface MeetingTranscriptSnapshot extends MeetingTranscriptSnapshotRef {
  transcript: string;
}

export interface MeetingTranscriptSaveResult {
  success: boolean;
  status: "saved" | "already-saved" | "pending" | "conflict" | "stale";
  recovery: "none" | "durable" | "memory-only";
  ref?: MeetingTranscriptSnapshotRef;
  message?: string;
}

export interface MeetingTranscriptRecoveryRecord extends MeetingTranscriptSnapshot {
  version: 1;
  baseline: null | { clientNoteId: string; createdAt: string; revision: string };
  createdAt: string;
  updatedAt: string;
  failureCode: "save-failed" | "baseline-unavailable" | "conflict";
}

export interface MeetingTranscriptRecoveryIssue {
  code: string;
  noteId?: number;
  message: string;
}

export interface MeetingTranscriptRecoveryInventory {
  available: boolean;
  entries: MeetingTranscriptRecoveryRecord[];
  issues: MeetingTranscriptRecoveryIssue[];
  blockedNoteIds: number[];
}

export interface MeetingTranscriptRecoveryEntry extends MeetingTranscriptSnapshot {
  status: "pending" | "conflict" | "stale";
  recovery: "durable" | "memory-only";
  restored: boolean;
  retryable: boolean;
  message?: string;
}

interface PendingSnapshot {
  request: Readonly<MeetingTranscriptSnapshot>;
  status: MeetingTranscriptRecoveryEntry["status"];
  recovery: MeetingTranscriptRecoveryEntry["recovery"];
  restored: boolean;
  message?: string;
}

const sameRef = (a: MeetingTranscriptSnapshotRef, b: MeetingTranscriptSnapshotRef) =>
  a.noteId === b.noteId &&
  a.draftId === b.draftId &&
  a.snapshotId === b.snapshotId &&
  a.sequence === b.sequence;

const snapshotRef = (request: MeetingTranscriptSnapshot): MeetingTranscriptSnapshotRef => ({
  noteId: request.noteId,
  draftId: request.draftId,
  snapshotId: request.snapshotId,
  sequence: request.sequence,
});

// One queue still owns periodic, final and late-enrichment writes. Metadata
// belongs to each immutable snapshot, not the microphone session or retry click.
export function createMeetingTranscriptSaver({
  persist,
  retryRecovery,
  onFailure,
  onPendingChange,
  onRecoveryChange = () => {},
  createId = () => globalThis.crypto.randomUUID(),
}: {
  persist: (request: MeetingTranscriptSnapshot) => Promise<MeetingTranscriptSaveResult | undefined>;
  retryRecovery?: (
    ref: MeetingTranscriptSnapshotRef
  ) => Promise<MeetingTranscriptSaveResult | undefined>;
  onFailure: (noteId: number, error: unknown) => void;
  onPendingChange: (noteIds: number[]) => void;
  onRecoveryChange?: (
    entries: MeetingTranscriptRecoveryEntry[],
    warnings: MeetingTranscriptRecoveryIssue[]
  ) => void;
  createId?: () => string;
}) {
  const enqueue = createSerialQueue();
  const snapshots = new Map<number, PendingSnapshot>();
  const failed = new Set<number>();
  const drafts = new Map<number, { draftId: string; sequence: number }>();
  // Different recovered lineages must remain reviewable, never replace live text.
  const otherRecovered = new Map<string, MeetingTranscriptRecoveryEntry>();
  const warnings = new Map<number, MeetingTranscriptRecoveryIssue>();

  const recoveryEntries = () => [
    ...[...failed].flatMap((noteId) => {
      const snapshot = snapshots.get(noteId);
      return snapshot
        ? [
            {
              ...snapshot.request,
              status: snapshot.status,
              recovery: snapshot.recovery,
              restored: snapshot.restored,
              retryable: snapshot.status === "pending",
              message: snapshot.message,
            },
          ]
        : [];
    }),
    ...otherRecovered.values(),
  ];
  const notify = () => {
    onPendingChange([...new Set(recoveryEntries().map((entry) => entry.noteId))]);
    onRecoveryChange(recoveryEntries(), [...warnings.values()]);
  };
  const createSnapshot = (noteId: number, transcript: string): PendingSnapshot => {
    let draft = drafts.get(noteId);
    if (!draft) {
      // Retire only idle metadata; unresolved transcript copies are never evicted.
      if (drafts.size >= 50) {
        for (const id of drafts.keys()) {
          if (!snapshots.has(id) && !failed.has(id)) drafts.delete(id);
          if (drafts.size < 50) break;
        }
      }
      draft = { draftId: createId(), sequence: 0 };
      drafts.set(noteId, draft);
    }
    draft.sequence++;
    const request = Object.freeze({
      noteId,
      draftId: draft.draftId,
      snapshotId: createId(),
      sequence: draft.sequence,
      transcript,
    });
    return { request, status: "pending", recovery: "memory-only", restored: false };
  };

  const persistSnapshot = async (
    noteId: number,
    snapshot: PendingSnapshot,
    explicitRetry = false
  ): Promise<boolean> => {
    if (snapshots.get(noteId) !== snapshot) return false;
    if (explicitRetry && snapshot.status !== "pending") return false;
    try {
      const result =
        explicitRetry && snapshot.recovery === "durable" && retryRecovery
          ? await retryRecovery(snapshotRef(snapshot.request))
          : await persist(snapshot.request);
      if (result?.ref && !sameRef(result.ref, snapshot.request)) {
        throw new Error("The save receipt did not match this transcript. Keep this window open.");
      }
      if (result?.success && ["saved", "already-saved"].includes(result.status)) {
        if (result.message) {
          warnings.set(noteId, { code: "saved-needs-attention", noteId, message: result.message });
        } else warnings.delete(noteId);
        // An A receipt cannot clear a newer B queued while A was in flight.
        if (snapshots.get(noteId) === snapshot) {
          snapshots.delete(noteId);
          failed.delete(noteId);
        }
        notify();
        return true;
      }
      if (!result || result.success) throw new Error("Meeting transcript save was not confirmed.");
      if (snapshots.get(noteId) === snapshot) {
        snapshot.status =
          result.status === "conflict" || result.status === "stale" ? result.status : "pending";
        snapshot.recovery = result.recovery === "durable" && result.ref ? "durable" : "memory-only";
        snapshot.message = result.message;
      }
      failed.add(noteId);
      notify();
      onFailure(noteId, new Error("Meeting transcript save was not confirmed."));
      return false;
    } catch {
      // An IPC exception is not proof that the journal was written. Preserve an
      // earlier positive durability receipt only for this exact unchanged copy.
      failed.add(noteId);
      notify();
      onFailure(noteId, new Error("Meeting transcript save was not confirmed."));
      return false;
    }
  };
  const write = (noteId: number, snapshot: PendingSnapshot, explicitRetry = false) =>
    enqueue(() => persistSnapshot(noteId, snapshot, explicitRetry));

  return {
    save(noteId: number, transcript: string): Promise<boolean> {
      const snapshot = createSnapshot(noteId, transcript);
      snapshots.set(noteId, snapshot);
      if (failed.has(noteId)) notify();
      return write(noteId, snapshot);
    },
    async retry(noteId?: number): Promise<boolean> {
      const targets = [...failed].filter((id) => noteId == null || id === noteId);
      const results = await Promise.all(targets.map((id) => write(id, snapshots.get(id)!, true)));
      return (
        results.every(Boolean) &&
        !recoveryEntries().some((entry) => noteId == null || entry.noteId === noteId)
      );
    },
    importRecovery(records: MeetingTranscriptRecoveryRecord[]): void {
      for (const record of records) {
        const current = snapshots.get(record.noteId);
        if (current) {
          if (
            sameRef(current.request, record) &&
            current.request.transcript === record.transcript
          ) {
            // Discovery may confirm durability, but cannot erase a known conflict.
            current.recovery = "durable";
          } else if (
            current.request.draftId !== record.draftId ||
            record.sequence > current.request.sequence
          ) {
            otherRecovered.set(`${record.noteId}:${record.draftId}:${record.snapshotId}`, {
              noteId: record.noteId,
              draftId: record.draftId,
              snapshotId: record.snapshotId,
              sequence: record.sequence,
              transcript: record.transcript,
              status: "conflict",
              recovery: "durable",
              restored: true,
              retryable: false,
              message:
                "Another recovered version is also present. Review the copies before continuing.",
            });
          }
          continue;
        }
        const conflict = record.baseline == null || record.failureCode === "conflict";
        const request = Object.freeze({
          noteId: record.noteId,
          draftId: record.draftId,
          snapshotId: record.snapshotId,
          sequence: record.sequence,
          transcript: record.transcript,
        });
        snapshots.set(record.noteId, {
          request,
          status: conflict ? "conflict" : "pending",
          recovery: "durable",
          restored: true,
        });
        drafts.set(record.noteId, { draftId: record.draftId, sequence: record.sequence });
        failed.add(record.noteId);
      }
      notify();
    },
    update(
      noteId: number,
      read: () => Promise<(latestTranscript: string | null) => string | null>
    ): Promise<boolean> {
      return enqueue(async () => {
        const transform = await read();
        // A periodic save may arrive during read. Merge its newest text before
        // creating the next immutable snapshot in the same draft lineage.
        const transcript = transform(snapshots.get(noteId)?.request.transcript ?? null);
        if (transcript == null) return false;
        const snapshot = createSnapshot(noteId, transcript);
        snapshots.set(noteId, snapshot);
        return persistSnapshot(noteId, snapshot);
      });
    },
    hasPending(noteId: number): boolean {
      return (
        failed.has(noteId) || [...otherRecovered.values()].some((entry) => entry.noteId === noteId)
      );
    },
    getRecoveryEntries: recoveryEntries,
  };
}

// The final transcript is persisted from the store's stop path, not from a
// notes-view effect: a recording can stop without the user driving it
// (auto-end, owner loss) while another view is open, and any persistence keyed
// to a mounted editor would silently drop the tail since the last periodic
// save. Delayed diarization results are handled by the store's #1495 listener.
//
// Save the current segments immediately so switching to the stored transcript
// does not hide recent text. Main can still publish final segments while it
// flushes its buffers, so save the refreshed snapshot after stop as well.
export async function persistFinalTranscriptAroundStop<T>({
  segments,
  serializeSegments,
  persist,
  stop,
  fallbackTranscript,
  finalSegments,
}: {
  segments: TranscriptSegment[];
  serializeSegments: (segments: TranscriptSegment[]) => string;
  persist: (transcript: string) => Promise<void>;
  stop: () => Promise<T>;
  fallbackTranscript: () => string;
  finalSegments?: () => TranscriptSegment[];
}): Promise<T> {
  const initialTranscript = segments.length > 0 ? serializeSegments(segments) : null;
  // Attach the rejection handler immediately, even if main takes seconds to
  // stop. A rejected save must not become an unhandled rejection mid-flush.
  const segmentWrite =
    initialTranscript == null
      ? null
      : (async () => persist(initialTranscript))().then(
          () => ({ success: true as const }),
          (error: unknown) => ({ success: false as const, error })
        );

  let result: T;
  try {
    result = await stop();
  } catch (error) {
    await segmentWrite;
    throw error;
  }

  const earlyWrite = await segmentWrite;
  const latestSegments = finalSegments?.() ?? segments;
  if (latestSegments.length > 0 || initialTranscript != null) {
    const latestTranscript = serializeSegments(latestSegments);
    if (latestTranscript !== initialTranscript) {
      await persist(latestTranscript);
      return result;
    }
  } else if (!segmentWrite) {
    const fallback = fallbackTranscript();
    if (fallback) await persist(fallback);
  }
  if (earlyWrite && "error" in earlyWrite) throw earlyWrite.error;
  return result;
}
