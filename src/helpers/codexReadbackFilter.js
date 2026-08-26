// Decides whether a Codex `task_complete` payload is something a person
// should hear.
//
// The watcher sees every session under ~/.codex/sessions, and not all of them
// are conversations. Codex's own command-approval evaluator runs as a session
// and emits final "answers" that are raw JSON policy decisions:
//
//   {"risk_level":"low","user_authorization":"high","outcome":"allow",
//    "rationale":"This narrowly scoped local edit ..."}
//
// Spoken by SAPI that becomes "quote risk underscore level quote colon quote
// low quote comma ..." - the punctuation chatter and the endlessly repeated
// security level the readback was reported to produce. One of these is emitted
// per approved command, so a busy turn reads a dozen of them aloud.
//
// Filtering on content rather than on session id keeps this working if Codex
// renames or relocates those internal sessions.

const APPROVAL_DECISION_KEYS = [
  "risk_level",
  "user_authorization",
  "outcome",
  "rationale",
  "sandbox",
  "approval",
];

function parsesAsJsonValue(text) {
  const trimmed = text.trim();
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  const looksStructural =
    (first === "{" && last === "}") || (first === "[" && last === "]");
  if (!looksStructural) return false;
  try {
    const parsed = JSON.parse(trimmed);
    return typeof parsed === "object" && parsed !== null;
  } catch {
    // Truncated or malformed JSON is still machine output, not an answer.
    return true;
  }
}

/**
 * True when the text reads as a human answer worth speaking.
 */
function shouldSpeakCodexMessage(text) {
  const message = String(text ?? "").trim();
  if (!message) return false;

  // A JSON object/array is data, never prose.
  if (parsesAsJsonValue(message)) return false;

  // An approval decision that arrived without its braces (truncated, or
  // wrapped) still reads as machine output: several of these keys together is
  // a shape no human answer has.
  const matchedKeys = APPROVAL_DECISION_KEYS.filter((key) =>
    new RegExp(`["']?\\b${key}\\b["']?\\s*[:=]`, "i").test(message)
  );
  if (matchedKeys.length >= 2) return false;

  return true;
}

module.exports = { shouldSpeakCodexMessage };
