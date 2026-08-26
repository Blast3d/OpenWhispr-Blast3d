const test = require("node:test");
const assert = require("node:assert/strict");

const { shouldSpeakCodexMessage } = require("../../src/helpers/codexReadbackFilter");

test("speaks an ordinary final answer", () => {
  assert.equal(shouldSpeakCodexMessage("Done. I changed two things in the parser."), true);
  assert.equal(shouldSpeakCodexMessage("Found it. The global skill is at that path."), true);
});

test("stays silent for an empty or blank payload", () => {
  assert.equal(shouldSpeakCodexMessage(""), false);
  assert.equal(shouldSpeakCodexMessage("   \n  "), false);
  assert.equal(shouldSpeakCodexMessage(null), false);
  assert.equal(shouldSpeakCodexMessage(undefined), false);
});

test("stays silent for Codex approval-decision JSON", () => {
  // Verbatim payloads observed in ~/.codex/sessions; these were being read
  // aloud as "quote risk underscore level quote colon quote low quote ...".
  const decisions = [
    '{"risk_level":"low","user_authorization":"high","outcome":"allow","rationale":"This narrowly scoped local edit repairs only a malformed header comment in the sanitizer so the authorized cleanup code can parse."}',
    '{"risk_level":"low","user_authorization":"high","outcome":"allow","rationale":"This local test run validates the repaired sanitizer header and authorized cleanup behavior without external side effects."}',
    '{"risk_level":"low","user_authorization":"high","outcome":"allow","rationale":"This read-only inspection is narrowly scoped to locating the next syntax-breaking comment fragment for repair."}',
  ];

  for (const decision of decisions) {
    assert.equal(shouldSpeakCodexMessage(decision), false);
  }
});

test("stays silent for any JSON object or array", () => {
  assert.equal(shouldSpeakCodexMessage('{"status":"ok"}'), false);
  assert.equal(shouldSpeakCodexMessage("[1, 2, 3]"), false);
  assert.equal(shouldSpeakCodexMessage('  {"a": {"b": 1}}  '), false);
});

test("stays silent for truncated machine output", () => {
  // The speech budget can cut a payload mid-structure; it is still not prose.
  assert.equal(shouldSpeakCodexMessage('{"risk_level":"low","outcome":"allo}'), false);
});

test("stays silent for an unbraced approval decision", () => {
  assert.equal(
    shouldSpeakCodexMessage('risk_level: low, user_authorization: high, outcome: allow'),
    false
  );
});

test("still speaks prose that merely mentions one of those words", () => {
  // A single keyword is not the machine shape - a real answer may discuss it.
  assert.equal(
    shouldSpeakCodexMessage("The outcome: the build passed and the tests are green."),
    true
  );
  assert.equal(
    shouldSpeakCodexMessage("I lowered the risk_level constant to zero in the config."),
    true
  );
});

test("still speaks an answer that happens to contain braces", () => {
  assert.equal(
    shouldSpeakCodexMessage("I set the config to {port: 5183} and restarted."),
    true
  );
  assert.equal(
    shouldSpeakCodexMessage("Use {} for an empty object, then run the tests."),
    true
  );
});
