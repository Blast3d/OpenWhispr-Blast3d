const test = require("node:test");
const assert = require("node:assert/strict");

const { OutboundSubmissionGuard } = require("../../src/helpers/outboundSubmissionGuard");

test("allows exactly one delivery attempt for a dictation submission ID", () => {
  const guard = new OutboundSubmissionGuard();

  assert.equal(guard.claim("dictation-1"), true);
  assert.equal(guard.claim("dictation-1"), false);
  assert.equal(guard.claim("dictation-2"), true);
});

test("allows a later attempt after the duplicate guard expires", () => {
  let now = 0;
  const guard = new OutboundSubmissionGuard({ now: () => now, ttlMs: 100 });

  assert.equal(guard.claim("dictation-1"), true);
  now = 101;
  assert.equal(guard.claim("dictation-1"), true);
});
