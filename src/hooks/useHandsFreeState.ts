import { useCallback, useEffect, useRef, useState } from "react";
import type { HandsFreeAction, HandsFreeState } from "../types/handsFree";

export function useHandsFreeState() {
  const [state, setState] = useState<HandsFreeState | null>(null);
  const [error, setError] = useState("");
  const latest = useRef<HandsFreeState | null>(null);
  const accept = useCallback((next: HandsFreeState) => {
    const current = latest.current;
    if (
      current &&
      (next.version < current.version ||
        (next.version === current.version && next.targetKey === current.targetKey))
    )
      return;
    latest.current = next;
    setState(next);
  }, []);
  useEffect(() => {
    let disposed = false;
    let fetching = false;
    const unsubscribe = window.electronAPI.onHandsFreeState?.((next) => {
      if (!disposed) accept(next);
    });
    const refresh = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const next = await window.electronAPI.getHandsFreeState?.(
          latest.current
            ? { version: latest.current.version, targetKey: latest.current.targetKey }
            : undefined
        );
        if (!disposed && next) {
          accept(next);
        }
        if (!disposed) setError("");
      } catch (err) {
        if (!disposed)
          setError(err instanceof Error ? err.message : "Could not load hands-free status.");
      } finally {
        fetching = false;
      }
    };
    void refresh();
    // The send target can also change via legacy environment-based commands.
    const timer = setInterval(() => void refresh(), 1000);
    return () => {
      disposed = true;
      clearInterval(timer);
      unsubscribe?.();
    };
  }, [accept]);
  const action = useCallback(
    async (value: HandsFreeAction) => {
      const next = await window.electronAPI.handsFreeAction?.(value);
      if (!next) throw new Error("Restart OpenWhispr to load the new hands-free controls.");
      accept(next);
    },
    [accept]
  );
  return { state, error, action };
}
