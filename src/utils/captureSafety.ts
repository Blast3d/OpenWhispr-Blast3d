// Independent of speech detection: sustained background noise must not defeat
// the guard. This pauses and preserves audio; it is never an auto-send trigger.
export const MAX_CONTINUOUS_CAPTURE_MS = 30 * 60 * 1000;
export const MAX_CAPTURE_BYTES = 64 * 1024 * 1024;

export function captureBudget(ageMs: number, bytes: number) {
  if (!Number.isFinite(ageMs) || ageMs < 0 || !Number.isFinite(bytes) || bytes < 0) return null;
  return {
    remainingMs: Math.max(0, MAX_CONTINUOUS_CAPTURE_MS - ageMs),
    remainingBytes: Math.max(0, MAX_CAPTURE_BYTES - bytes),
  };
}

export function captureSafetyDescription(reason: "duration" | "memory") {
  return reason === "memory"
    ? `Memory limit (${MAX_CAPTURE_BYTES / 1024 / 1024} MiB) reached.`
    : `Duration limit (${MAX_CONTINUOUS_CAPTURE_MS / 60000} minutes) reached.`;
}

export function captureSafetyReason(ageMs: number, bytes: number): "duration" | "memory" | null {
  if (Number.isFinite(bytes) && bytes >= MAX_CAPTURE_BYTES) return "memory";
  if (Number.isFinite(ageMs) && ageMs >= MAX_CONTINUOUS_CAPTURE_MS) return "duration";
  return null;
}
