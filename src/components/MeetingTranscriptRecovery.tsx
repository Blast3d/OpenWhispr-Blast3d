import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  initializeMeetingTranscriptRecovery,
  retryPendingMeetingTranscriptSaves,
  useMeetingRecordingStore,
} from "../stores/meetingRecordingStore";
import type { MeetingTranscriptRecoveryEntry } from "../helpers/meetingTranscriptPersistence";
import { useToast } from "./ui/useToast";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

// Human-readable review/copy is explicit. The saver retains the original exact
// structured snapshot; this display conversion never writes it back to a note.
function recoveredTranscriptText(transcript: string): string {
  try {
    const segments: unknown = JSON.parse(transcript);
    if (
      Array.isArray(segments) &&
      segments.every(
        (segment) => segment && typeof segment === "object" && typeof segment.text === "string"
      )
    ) {
      return segments
        .map(
          (segment) =>
            `${typeof segment.speakerName === "string" && segment.speakerName ? `${segment.speakerName}: ` : ""}${segment.text}`
        )
        .join("\n\n");
    }
  } catch {
    // Legacy plain-text transcripts are already suitable for review.
  }
  return transcript;
}

export default function MeetingTranscriptRecovery() {
  const { t } = useTranslation();
  const { toast, dismiss } = useToast();
  const notice = useRef<string | null>(null);
  const dismissRef = useRef(dismiss);
  const retryLock = useRef(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const entries = useMeetingRecordingStore((state) => state.transcriptRecoveryEntries);
  const issues = useMeetingRecordingStore((state) => state.transcriptRecoveryIssues);
  const warnings = useMeetingRecordingStore((state) => state.transcriptRecoveryWarnings);
  const initialization = useMeetingRecordingStore(
    (state) => state.transcriptRecoveryInitialization
  );
  const errorNonce = useMeetingRecordingStore((state) => state.errorNonce);
  const retryable = entries.some((entry) => entry.retryable);
  const memoryOnly = entries.some((entry) => entry.recovery === "memory-only");
  const conflicts = entries.some((entry) => entry.status === "conflict");
  const stale = entries.some((entry) => entry.status === "stale");

  const description = memoryOnly
    ? t("notes.meeting.recoveryMemoryOnly", {
        defaultValue:
          "The latest meeting transcript is only kept in this window. Keep OpenWhispr open until saving succeeds.",
      })
    : conflicts
      ? t("notes.meeting.recoveryConflict", {
          defaultValue:
            "This note changed or was removed. The recovered transcript was kept and has not replaced the note.",
        })
      : stale
        ? t("notes.meeting.recoveryStale", {
            defaultValue:
              "The recovery version changed. Your retained transcript has not replaced the note. Review it and check storage again.",
          })
        : entries.length > 0
          ? t("notes.meeting.recoveryFound", {
              defaultValue:
                "An unsaved meeting transcript was recovered on this computer. Retry saving it.",
            })
          : warnings.length > 0
            ? t("notes.meeting.recoverySavedWarning", {
                defaultValue:
                  "The meeting transcript is saved, but recovery cleanup or a follow-up action needs attention.",
              })
            : t("notes.meeting.recoveryStorageWarning", {
                defaultValue:
                  "Meeting recovery storage needs attention. Existing recovery copies have been kept.",
              });

  const retry = useCallback(
    async (noteId?: number) => {
      if (retryLock.current) return;
      retryLock.current = true;
      setBusy(true);
      try {
        if (await retryPendingMeetingTranscriptSaves(noteId)) {
          toast({
            title: t("notes.meeting.title"),
            description: t("notes.meeting.transcriptSaved", {
              defaultValue: "Meeting transcript saved.",
            }),
            variant: "success",
            presentation: "standard",
          });
        }
      } finally {
        retryLock.current = false;
        setBusy(false);
      }
    },
    [toast, t]
  );

  useEffect(() => {
    dismissRef.current = dismiss;
  }, [dismiss]);
  useEffect(() => {
    void initializeMeetingTranscriptRecovery();
  }, []);
  useEffect(() => {
    if (notice.current) {
      dismissRef.current(notice.current);
      notice.current = null;
    }
    if (
      entries.length === 0 &&
      issues.length === 0 &&
      warnings.length === 0 &&
      initialization !== "unavailable"
    )
      return;
    notice.current = toast({
      title: t("notes.meeting.recoveryTitle", { defaultValue: "Meeting transcript recovery" }),
      description,
      variant: "destructive",
      presentation: "standard",
      duration: 0,
      action: (
        <div className="flex flex-wrap gap-2">
          {retryable && initialization !== "loading" && (
            <button
              type="button"
              className="rounded border px-2 py-1 text-xs"
              onClick={() => {
                void retry();
              }}
              disabled={busy}
            >
              {t("common.retry")}
            </button>
          )}
          <button
            type="button"
            className="rounded border px-2 py-1 text-xs"
            onClick={() => setOpen(true)}
          >
            {t("notes.meeting.recoveryReview", { defaultValue: "Review recovery" })}
          </button>
        </div>
      ),
    });
    // Retry is a user action, never an effect. The toast is refreshed only by
    // observable recovery state, without replacing the retained transcript.
  }, [
    entries,
    issues,
    warnings,
    initialization,
    errorNonce,
    description,
    retryable,
    busy,
    retry,
    toast,
    t,
  ]);

  const copy = async (entry: MeetingTranscriptRecoveryEntry) => {
    try {
      await navigator.clipboard.writeText(recoveredTranscriptText(entry.transcript));
      setCopyMessage(
        t("notes.meeting.recoveryCopied", { defaultValue: "Transcript text copied." })
      );
    } catch {
      setCopyMessage(
        t("notes.meeting.recoveryCopyFailed", {
          defaultValue: "Copy failed. Select the transcript text and copy it manually.",
        })
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogTitle>
          {t("notes.meeting.recoveryTitle", { defaultValue: "Meeting transcript recovery" })}
        </DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        {(initialization !== "ready" || issues.length > 0 || warnings.length > 0 || stale) && (
          <div className="space-y-2 rounded border p-3 text-sm">
            {[...issues, ...warnings].map((issue, index) => (
              <p key={`${issue.code}:${index}`}>{issue.message}</p>
            ))}
            <Button
              variant="outline"
              size="sm"
              disabled={busy || initialization === "loading"}
              onClick={async () => {
                setBusy(true);
                try {
                  await initializeMeetingTranscriptRecovery(true);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t("notes.meeting.recoveryCheckStorage", { defaultValue: "Check storage again" })}
            </Button>
          </div>
        )}
        {open &&
          entries.map((entry) => (
            <section
              key={`${entry.draftId}:${entry.snapshotId}`}
              className="space-y-2 rounded border p-3"
            >
              <h3 className="font-medium">
                {t("notes.meeting.recoveryNote", {
                  defaultValue: "Meeting note {{noteId}}",
                  noteId: entry.noteId,
                })}
              </h3>
              <p className="text-sm">
                {entry.recovery === "memory-only"
                  ? t("notes.meeting.recoveryMemoryOnly", {
                      defaultValue:
                        "The latest meeting transcript is only kept in this window. Keep OpenWhispr open until saving succeeds.",
                    })
                  : t("notes.meeting.recoveryLocalCopy", {
                      defaultValue:
                        "A recovery copy is saved on this computer. The note save is still unresolved.",
                    })}
              </p>
              {entry.status === "conflict" && (
                <p className="text-sm">
                  {t("notes.meeting.recoveryConflict", {
                    defaultValue:
                      "This note changed or was removed. The recovered transcript was kept and has not replaced the note.",
                  })}
                </p>
              )}
              {entry.status === "stale" && (
                <p className="text-sm">
                  {t("notes.meeting.recoveryStale", {
                    defaultValue:
                      "The recovery version changed. Your retained transcript has not replaced the note. Review it and check storage again.",
                  })}
                </p>
              )}
              {entry.message && <p className="text-sm">{entry.message}</p>}
              <textarea
                dir="auto"
                readOnly
                className="min-h-36 w-full rounded border bg-background p-2 text-sm"
                aria-label={t("notes.meeting.recoveryTranscriptLabel", {
                  defaultValue: "Recovered transcript, read only",
                })}
                value={recoveredTranscriptText(entry.transcript)}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void copy(entry);
                  }}
                >
                  {t("notes.meeting.recoveryCopy", { defaultValue: "Copy transcript text" })}
                </Button>
                {entry.retryable && (
                  <Button
                    size="sm"
                    disabled={busy || initialization === "loading"}
                    onClick={() => {
                      void retry(entry.noteId);
                    }}
                  >
                    {t("common.retry")}
                  </Button>
                )}
              </div>
            </section>
          ))}
        {copyMessage && (
          <p role="status" className="text-sm">
            {copyMessage}
          </p>
        )}
        {entries.length === 0 &&
          initialization === "ready" &&
          issues.length === 0 &&
          warnings.length === 0 && (
            <p>
              {t("notes.meeting.recoveryClear", {
                defaultValue: "No unsaved meeting transcripts need recovery.",
              })}
            </p>
          )}
      </DialogContent>
    </Dialog>
  );
}
