// Reject duplicate delivery attempts for one dictation result. The caller
// supplies a per-recording ID, so intentionally repeating the same words in a
// later recording still sends normally.
class OutboundSubmissionGuard {
  constructor({ now = () => Date.now(), ttlMs = 60_000, maxEntries = 256 } = {}) {
    this.now = now;
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.entries = new Map();
  }

  claim(submissionId) {
    const key = String(submissionId || "").trim();
    if (!key) return true;

    const now = this.now();
    for (const [existingKey, claimedAt] of this.entries) {
      if (now - claimedAt > this.ttlMs) this.entries.delete(existingKey);
    }

    if (this.entries.has(key)) return false;

    this.entries.set(key, now);
    while (this.entries.size > this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value);
    }
    return true;
  }
}

module.exports = { OutboundSubmissionGuard };
