/**
 * Keeps always-listening dictation alive across the two ways it used to die
 * silently and need a manual restart.
 *
 * 1. The re-arm timer gave up for good whenever the AudioManager snapshot was
 *    momentarily un-startable (a stop still settling, a transcription still in
 *    flight, a capture stuck at isRecording). Nothing rescheduled it, so a
 *    single bad sample ended always-listening for the rest of the session.
 *
 * 2. A capture that never hears speech never stops: the hands-free auto-stop
 *    only fires once speech has started, so an unattended session holds one
 *    MediaRecorder open indefinitely, accumulating silence. Recycling it on a
 *    timer bounds that growth and re-acquires a fresh mic track, which is also
 *    the cheapest way to recover from a track the OS quietly killed.
 *
 * Pure module so both policies are unit-testable without a microphone
 * (test/utils/alwaysListeningWatchdog.test.js).
 */
import { canStartDictation, type DictationReadinessState } from "./dictationReadiness";

/** How long an idle capture (no speech ever detected) may run before recycling. */
export const IDLE_CAPTURE_RECYCLE_MS = 120000;

/** Delay between re-arm attempts while the state is not yet startable. */
export const REARM_RETRY_DELAY_MS = 1500;

/**
 * Retry ceiling. At the delay above this is ~2 minutes of trying, which
 * outlasts any legitimate transcription or stop, while still bounding the
 * timer so a genuinely wedged AudioManager cannot spin forever.
 */
export const REARM_MAX_ATTEMPTS = 80;

export type RearmAction = "start" | "retry" | "give-up";

export interface RearmDecision {
  action: RearmAction;
  /** Set only for "retry". */
  delayMs?: number;
}

export function resolveRearmAction(
  state: DictationReadinessState | null | undefined,
  attempts: number,
  maxAttempts: number = REARM_MAX_ATTEMPTS,
  retryDelayMs: number = REARM_RETRY_DELAY_MS
): RearmDecision {
  if (canStartDictation(state)) return { action: "start" };
  // A missing snapshot means the AudioManager is not mounted yet (startup, or
  // a renderer reload); that is exactly the transient case worth retrying.
  if (attempts < maxAttempts) return { action: "retry", delayMs: retryDelayMs };
  return { action: "give-up" };
}

export interface IdleCaptureState {
  recordingAgeMs: number;
  /** Whether this capture has ever crossed the speech threshold. */
  speechDetected: boolean;
  maxIdleMs?: number;
}

export function shouldRecycleIdleCapture({
  recordingAgeMs,
  speechDetected,
  maxIdleMs = IDLE_CAPTURE_RECYCLE_MS,
}: IdleCaptureState): boolean {
  // Never discard a capture that has heard something - that audio is a real
  // utterance the user expects to be transcribed.
  if (speechDetected) return false;
  if (!Number.isFinite(recordingAgeMs) || recordingAgeMs < 0) return false;
  return recordingAgeMs >= maxIdleMs;
}
