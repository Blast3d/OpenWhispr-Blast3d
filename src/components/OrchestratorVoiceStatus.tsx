import React, { useState } from "react";
import type { OrchestratorVoiceStatus as VoiceStatus } from "../types/handsFree";
import { copyAdmissionId } from "../utils/orchestratorAdmission";

function ReviewedPlanRequest() {
  const [request, setRequest] = useState("");
  const [sending, setSending] = useState(false);
  const [receipt, setReceipt] = useState("");
  const [error, setError] = useState("");
  const submit = window.electronAPI?.submitOrchestratorPlan;
  const valid = /^use skill plan [a-f0-9]{32}: [\s\S]{1,4000}$/.test(request.trim());
  const send = async () => {
    if (!valid || !submit || sending) return;
    setSending(true);
    setError("");
    setReceipt("");
    try {
      const result = await submit(request.trim());
      setReceipt(
        (result.reused ? "Already received. Request ID " : "Received by gateway. Request ID ") +
          result.requestId
      );
      setRequest("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Check the gateway for the request status.");
    } finally {
      setSending(false);
    }
  };
  return (
    <details className="max-h-48 max-w-xl overflow-auto rounded-md border border-border bg-background px-3 py-2">
      <summary className="cursor-pointer font-medium">Use a reviewed skill plan</summary>
      <label className="mt-2 block">
        Paste the request from Skill packs
        <textarea
          dir="ltr"
          rows={2}
          spellCheck={false}
          disabled={sending}
          className="mt-1 block w-full resize-y rounded-md border border-border bg-background px-2 py-1.5 text-sm focus-visible:outline-primary"
          value={request}
          onChange={(event) => {
            setRequest(event.target.value);
            setError("");
            setReceipt("");
          }}
        />
      </label>
      {request.trim() && !valid && (
        <p role="status">Use Copy OpenWhispr request and paste the entire text.</p>
      )}
      <p className="my-1 text-muted-foreground">
        This sends the task and reviewed instructions to the voice gateway’s worker. Project recall
        may incur JEV charges.
      </p>
      <button
        className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground disabled:opacity-50"
        type="button"
        onClick={() => void send()}
        disabled={!valid || !submit || sending}
      >
        {sending ? "Sending…" : "Send reviewed plan"}
      </button>
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
      {receipt && (
        <p role="status" className="break-all">
          {receipt}
        </p>
      )}
    </details>
  );
}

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
      {status.mode === "new-request" && <ReviewedPlanRequest />}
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
