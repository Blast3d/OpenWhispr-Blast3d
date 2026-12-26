import { useEffect, useState } from "react";
import { empty, type Snapshot } from "./model";
import type { HandsFreeState } from "../../types/handsFree";

export function usePanelActivity() {
  const [mode, setMode] = useState<"desktop" | "mirror" | "hidden">("desktop");
  useEffect(() => window.electronAPI?.onPanelActivity?.(setMode), []);
  return mode;
}

export function useMission(enabled: boolean, pinProject = false) {
  const [run, setRun] = useState("");
  const [snapshot, setSnapshot] = useState<Snapshot>(empty);
  const [error, setError] = useState("");
  const [stamp, setStamp] = useState(0);
  const [retry, setRetry] = useState(0);
  // Keep a newly started run from replacing an open proposal or unsaved review.
  useEffect(() => {
    if (pinProject && !run && snapshot.run?.id) setRun(snapshot.run.id);
  }, [pinProject, run, snapshot.run?.id]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: number;
    const poll = async () => {
      try {
        const result = await window.electronAPI.missionSnapshot({ run });
        if (cancelled) return;
        setSnapshot({ ...empty, ...result });
        setStamp(Date.now());
        setError("");
      } catch {
        if (!cancelled)
          setError(
            "Workspace data unavailable. Check the local Orchestrator installation or return to the latest run."
          );
      } finally {
        if (!cancelled) timer = window.setTimeout(poll, 12000);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [run, retry, enabled]);
  return {
    snapshot,
    error,
    stamp,
    run,
    refresh: () => setRetry((r) => r + 1),
    select: (id: string) => {
      if (id !== run) {
        setStamp(0);
        setError("");
        setSnapshot(empty);
        setRun(id);
      }
    },
  };
}
const channels: Record<string, string> = {
  "vscode-codex": "codex",
  "vscode-claude-code": "claude-code",
  "vscode-antigravity": "antigravity",
  cursor: "cursor",
  discord: "discord",
  notepad: "notepad",
  teams: "teams",
  antigravity: "antigravity",
  relay: "chatgpt",
};
export function useLiveFocus(enabled: boolean, state: HandsFreeState | null) {
  const hidden = usePanelActivity() === "hidden";
  const [focus, setFocus] = useState<{
    focusLabel?: string;
    focusSource: string;
    speakerKind?: string;
    harness?: string;
    model?: string;
  } | null>(null);
  useEffect(() => {
    if (!enabled || hidden) return;
    let cancelled = false;
    let timer: number;
    async function poll() {
      try {
        const f = await window.electronAPI.resolveStartupGreeting?.();
        if (!cancelled) setFocus(f?.focusSource === "current" ? f : null);
      } catch {
        if (!cancelled) setFocus(null);
      }
      if (!cancelled) timer = window.setTimeout(poll, 4500);
    }
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, hidden, state?.target?.kind]);
  const destination = channels[state?.target.kind || ""];
  const channel = focus?.speakerKind || focus?.focusLabel?.toLowerCase();
  return {
    focus,
    mismatch: !!(channel && destination && destination !== channel && channel !== "vs code"),
  };
}
