const test = require("node:test");
const assert = require("node:assert/strict");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");

test("conversation filtering never changes send configuration or replays history", () => {
  const session = new HandsFreeSession();
  const a = session.receive("codex", { text: "A", sessionId: "a" });
  const b = session.receive("codex", { text: "B", sessionId: "b" });
  session.selectConversation(a.conversationId);
  assert.equal(session.canRead(a), true);
  assert.equal(session.canRead(b), false);
  assert.equal(session.snapshot().items[1].status, "skipped");
  assert.equal(session.receive("codex", { text: "New B", sessionId: "b" }).status, "filtered");
  assert.throws(() => session.selectConversation("nonexistent"));
});

test("skip and replay reject stale acknowledgements and duplicate replay", () => {
  const session = new HandsFreeSession();
  const first = session.receive("codex", { text: "Answer", sessionId: "a" });
  session.ack(first, "queued");
  assert.throws(() => session.replay(first.id));
  session.skip(first.id);
  assert.equal(session.canRead(first), false);
  const replay = session.replay(first.id);
  assert.notEqual(replay.attempt, first.attempt);
  session.ack(first, "read");
  assert.equal(session.snapshot().items[0].status, "pending");
  assert.equal(session.canRead(replay), true);
  session.ack(replay, "reading");
  session.stop();
  assert.equal(session.canRead(replay), false);
});

test("timings reset on a new recording and invalid telemetry is rejected", () => {
  const session = new HandsFreeSession();
  session.pipeline({ stage: "sending", timings: { transcription: 0, cleanup: 100, send: 20 } });
  assert.equal(session.snapshot().pipeline.timings.transcription, 0);
  session.pipeline({ stage: "listening" });
  assert.deepEqual(session.snapshot().pipeline.timings, {});
  session.pipeline({ stage: "delivered", timings: { send: -1 } });
  assert.equal(session.snapshot().pipeline.stage, "listening");
  session.pipeline(null);
  assert.equal(session.snapshot().pipeline.stage, "listening");
});

test("auto-rearming preserves the last completed timings and prunes only completed history", () => {
  const session = new HandsFreeSession();
  session.pipeline({ stage: "idle", timings: { transcription: 300, cleanup: 800, send: 90 } });
  session.pipeline({ stage: "listening" });
  assert.deepEqual(session.snapshot().pipeline.lastTimings, {
    transcription: 300,
    cleanup: 800,
    send: 90,
  });
  for (let i = 0; i < 130; i++) {
    const item = session.receive("codex", { text: `Answer ${i}` });
    session.ack(item, "read");
  }
  assert.equal(session.snapshot().items.length, 100);
});

test("session snapshots are isolated and pending messages are not evicted", () => {
  const session = new HandsFreeSession();
  for (let i = 0; i < 220; i++)
    session.receive("discord", { text: `Message ${i}`, contactAlias: "friend" });
  const snapshot = session.snapshot();
  snapshot.items[0].text = "mutated";
  assert.equal(session.snapshot().items.length, 220);
  assert.equal(session.snapshot().items[0].text, "Message 0");
});

test("overflow is durable, bounded in memory, and loads without automatic historical speech", () => {
  const stored = new Map();
  const archive = {
    get count() {
      return stored.size;
    },
    save(item) {
      stored.set(item.id, { ...item, archiveKey: item.id });
    },
    load(limit, excluded) {
      return [...stored.values()].filter((item) => !excluded.has(item.archiveKey)).slice(0, limit);
    },
    remove(key) {
      stored.delete(key);
    },
  };
  const session = new HandsFreeSession({ maxActive: 2, archive });
  const spoken = [];
  session.on("dispatch", (item) => spoken.push(item));
  const a = session.receive("codex", { text: "A", sessionId: "a" });
  const b = session.receive("codex", { text: "B", sessionId: "b" });
  assert.equal(session.receive("codex", { text: "C", sessionId: "c" }).status, "saved");
  session.receive("codex", { text: "D", sessionId: "d" });
  assert.equal(session.items.length, 2);
  assert.equal(session.snapshot().archive.pending, 2);
  session.ack(a, "read");
  session.loadSaved();
  const c = session.items.find((item) => item.text === "C");
  assert.ok(c);
  assert.equal(session.snapshot().archive.pending, 1);
  assert.equal(spoken.length, 0);
  assert.equal(stored.size, 2, "loaded replies survive a crash until acknowledged");
  session.ack(c, "read");
  assert.equal(stored.size, 1);
  session.skip(b.id);
  session.loadSaved();
  assert.ok(session.items.some((item) => item.text === "D"));
  session.stop({ preserveSaved: true });
  assert.equal(stored.size, 1, "renderer reload preserves a loaded durable reply");
  assert.equal(session.snapshot().archive.pending, 1);
  session.loadSaved();
  const d = session.items.find((item) => item.text === "D");
  session.ack(d, "error");
  assert.equal(stored.size, 1, "failed speech is not an acknowledgement");
  session.replay(d.id);
  session.skip(d.id);
  assert.equal(stored.size, 0);
});

test("archive failures report a visible error without growing the active inbox", () => {
  const session = new HandsFreeSession({
    maxActive: 1,
    archive: {
      count: 0,
      save() {
        throw new Error("Disk full");
      },
    },
  });
  const first = session.receive("codex", { text: "First" });
  session.receive("codex", { text: "Second" });
  assert.equal(session.items.length, 1);
  assert.equal(session.items[0].id, first.id);
  assert.match(session.snapshot().archive.error, /could not be saved/);
});

test("completed conversation metadata is pruned but the selected conversation is retained", () => {
  const session = new HandsFreeSession();
  const selected = session.receive("codex", { text: "Selected", sessionId: "selected" });
  session.selectConversation(selected.conversationId);
  session.ack(selected, "read");
  for (let i = 0; i < 500; i++)
    session.receive("codex", { text: "Filtered", sessionId: `other-${i}` });
  assert.ok(session.conversations.size <= 101);
  assert.ok(session.conversations.has(selected.conversationId));
});
