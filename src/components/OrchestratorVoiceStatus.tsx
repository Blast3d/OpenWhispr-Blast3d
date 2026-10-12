import React, { useState } from "react";
import type { OrchestratorVoiceStatus as VoiceStatus } from "../types/handsFree";
import { copyAdmissionId } from "../utils/orchestratorAdmission";

export default function OrchestratorVoiceStatus({ status }: { status: VoiceStatus }) {
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const copy = async () => {
    setNotice("");
    setError("");
    try {
      await copyAdmissionId(status.admission);
      setNotice("Admission ID copied.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not copy the ID.");
    }
  };
  return (
    <div className="space-y-1" aria-label="Orchestrator voice recipient">
      {status.mode === "answer" && status.question && (
        <div>
          <p>Next voice submission answers this Orchestrator question:</p>
          <p className="whitespace-pre-wrap break-words max-h-24 overflow-y-auto">
            {status.question.text}
          </p>
          <p className="text-muted-foreground break-all">
            Request {status.question.requestId} · Question {status.question.questionId}
          </p>
        </div>
      )}
      {status.mode === "blocked" && (
        <p role="alert">
          {status.questionCount} questions await answers. Voice submission is blocked until one
          question remains.
        </p>
      )}
      {status.mode === "new-request" && <p>New request → Orchestrator (OpenWhispr project)</p>}
      <p className="text-muted-foreground">Recipient is checked again when submitting.</p>
      {status.admission && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-all">Admitted request: {status.admission.requestId}</span>
          <button type="button" className="underline" onClick={() => void copy()}>
            Copy admission ID
          </button>
          <span className="text-muted-foreground">
            Admission confirms receipt; the task may still be running.
          </span>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
