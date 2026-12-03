const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

test("durable source IDs dedupe before history load, after load and after acknowledgment", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-event-receipts-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const payload = {
    text: "Cobalt",
    sessionId: "voice-1234",
    sourceEventId: "relay:question:message0001",
    responseType: "question",
  };
  new HandsFreeSession({ archive: new ReadbackArchive(dir) }).receive("relay", payload);
  const restored = new HandsFreeSession({ archive: new ReadbackArchive(dir) });
  assert.equal(restored.receive("relay", { ...payload, recovered: true }), null);
  assert.equal(restored.archive.count, 1);
  restored.loadSaved();
  assert.equal(restored.items.length, 1);
  assert.equal(restored.receive("relay", payload), null);
  restored.ack(restored.items[0], "read");
  const final = new HandsFreeSession({ archive: new ReadbackArchive(dir) });
  assert.equal(final.receive("relay", payload), null);
  assert.equal(final.archive.count, 0);
  assert.equal(final.archive.load(10).length, 0);
  assert.equal(
    final.receive("orchestrator", payload).kind,
    "orchestrator",
    "provider namespace is part of event identity"
  );
});

test("legacy duplicated source events load once across pages and retire together", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-legacy-events-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const records = [1000, 1001, 1002].map((receivedAt, i) => ({
    id: randomUUID(),
    receivedAt,
    text: "Reply",
    kind: "relay",
    sourceEventId: i < 2 ? "same-event" : "other-event",
  }));
  for (const item of records)
    fs.writeFileSync(
      path.join(dir, `${String(item.receivedAt).padStart(13, "0")}-${item.id}.json`),
      JSON.stringify(item)
    );
  const archive = new ReadbackArchive(dir);
  assert.equal(archive.count, 2);
  const first = archive.loadPage(1);
  assert.equal(first.items[0].id, records[0].id);
  const second = archive.loadPage(1, new Set(), first.nextCursor);
  assert.equal(second.items[0].id, records[2].id);
  archive.remove(first.items[0].archiveKey);
  assert.equal(archive.count, 1);
  assert.equal(new ReadbackArchive(dir).count, 1);
  assert.equal(fs.readdirSync(dir).filter((entry) => entry.endsWith(".json")).length, 1);
});

test("failed acknowledgment receipt preserves the archived reply", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-event-ack-failure-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = new ReadbackArchive(dir);
  const key = archive.save({
    id: randomUUID(),
    receivedAt: 1000,
    text: "Reply",
    kind: "relay",
    sourceEventId: "receipt-test",
  });
  fs.writeFileSync(path.join(dir, "event-receipts"), "blocked directory");
  assert.throws(() => archive.remove(key));
  assert.ok(fs.existsSync(path.join(dir, key)));
  assert.equal(archive.count, 1);
});

test("acknowledged leftover cleanup never decrements another unread event after restart", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-event-cleanup-retry-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const session = new HandsFreeSession({ archive: new ReadbackArchive(dir) });
  const first = session.receive("relay", { text: "First", sourceEventId: "first-event" });
  session.receive("relay", { text: "Second", sourceEventId: "second-event" });
  const key = first.archiveKey;
  const file = path.join(dir, key);
  const unlink = fs.unlinkSync;
  const blocked = t.mock.method(fs, "unlinkSync", (candidate) => {
    if (candidate === file) throw Object.assign(new Error("sharing violation"), { code: "EPERM" });
    return unlink(candidate);
  });
  session.ack(first, "read");
  assert.ok(fs.existsSync(file), "failed physical cleanup preserves its bytes");
  assert.equal(session.archive.count, 1, "successful durable ACK decrements exactly once");
  assert.equal(
    session.items[0].archiveKey,
    undefined,
    "logical ACK does not retain a stale badge subtraction"
  );
  session.archive.remove(key);
  assert.equal(session.archive.count, 1, "same-process cleanup retries never decrement again");
  const restarted = new ReadbackArchive(dir);
  assert.equal(restarted.count, 1);
  assert.equal(restarted.load(10)[0].sourceEventId, "second-event");
  blocked.mock.restore();
  restarted.remove(key);
  assert.equal(restarted.count, 1, "restart cleanup must not decrement the unrelated event");
  assert.equal(restarted.load(10).length, 1);
  assert.equal(fs.existsSync(file), false);
});

test("Windows-compatible receipt writes replace an existing receipt without resurrecting events", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const { createHash } = require("node:crypto");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-event-replace-receipt-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = new ReadbackArchive(dir);
  const token = createHash("sha256")
    .update(JSON.stringify(["relay", "same-event"]))
    .digest("hex");
  archive.acknowledgeEvent(token);
  archive.acknowledgeEvent(token);
  assert.equal(archive.eventAcknowledged(token), true);
  assert.deepEqual(fs.readdirSync(path.join(dir, "event-receipts")), [`${token}.json`]);
});

test("Orchestrator finals remain available after restart until acknowledged", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-orchestrator-archive-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const session = new HandsFreeSession({ archive: new ReadbackArchive(dir) });
  const item = session.receive("orchestrator", {
    text: "Result",
    sessionId: "voice-1234",
    sourceEventId: "voice-1234:final:job",
    responseType: "final",
  });
  assert.equal(session.archive.count, 1);
  const restored = new HandsFreeSession({ archive: new ReadbackArchive(dir) });
  restored.loadSaved();
  assert.equal(restored.items[0].sourceEventId, item.sourceEventId);
  assert.equal(restored.items[0].responseType, "final");
  restored.ack(restored.items[0], "read");
  assert.equal(restored.archive.count, 0);
});

test("archive retains overflow across restart and loads bounded oldest-first pages", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-readback-archive-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = new ReadbackArchive(dir);
  for (let i = 0; i < 6; i++)
    archive.save({ id: randomUUID(), text: `Reply ${i}`, receivedAt: i, kind: "codex" });
  const restarted = new ReadbackArchive(dir);
  assert.equal(restarted.count, 6);
  const first = restarted.load(2);
  assert.deepEqual(
    first.map((item) => item.text),
    ["Reply 0", "Reply 1"]
  );
  assert.equal(restarted.count, 6, "loading alone must not delete durable replies");
  const next = restarted.load(2, new Set(first.map((item) => item.archiveKey)));
  assert.deepEqual(
    next.map((item) => item.text),
    ["Reply 2", "Reply 3"]
  );
  restarted.remove(first[0].archiveKey);
  assert.equal(restarted.count, 5);
  assert.throws(() => restarted.remove("../private.json"));
});

for (const kind of ["codex", "claude-code"])
  test(`a saved ${kind} helper keeps its parent and alternate-speaker identity after restart and replay`, (t) => {
    const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
    const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-helper-archive-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const session = new HandsFreeSession({ maxActive: 1, archive: new ReadbackArchive(dir) });
    const parent = session.receive(kind, { text: "Lead answer", sessionId: "parent" });
    session.selectConversation(parent.conversationId);
    const saved = session.receive(kind, {
      text: "Echo: I verified the final paragraph.",
      sessionId: "parent",
      helperSessionId: "worker",
      speakerRole: "helper",
      speakerName: "Echo",
    });
    assert.equal(saved.status, "saved");
    const archive = new ReadbackArchive(dir);
    const restarted = new HandsFreeSession({ maxActive: 1, archive });
    const dispatched = [];
    restarted.on("dispatch", (item) => dispatched.push(item));
    restarted.loadSaved();
    assert.equal(dispatched.length, 0, "loading is silent");
    assert.equal(archive.count, 1, "loading keeps the durable copy");
    const loaded = restarted.snapshot().items[0];
    for (const field of [
      "text",
      "sessionId",
      "conversationId",
      "speakerRole",
      "speakerName",
      "helperSessionId",
    ])
      assert.equal(loaded[field], saved[field], field);
    restarted.selectConversation(parent.conversationId);
    const replay = restarted.replay(loaded.id);
    assert.equal(dispatched[0].speakerRole, "helper");
    assert.equal(dispatched[0].speakerName, "Echo");
    assert.equal(dispatched[0].helperSessionId, "worker");
    assert.equal(replay.conversationId, parent.conversationId);
    assert.equal(restarted.canRead(replay), true);
    restarted.ack(replay, "read");
    assert.equal(archive.count, 0, "only successful acknowledgement removes the saved helper");
  });

test("a saved local Astra final keeps its accent attribution for explicit replay", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-astra-readback-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const session = new HandsFreeSession({ maxActive: 1, archive: new ReadbackArchive(dir) });
  session.receive("codex", { text: "Queued reply.", sessionId: "parent" });
  const saved = session.receive("codex", {
    text: "Archived reply.",
    sessionId: "parent",
    speakerModel: "gpt-6-astra",
  });
  assert.equal(saved.status, "saved");
  const restarted = new HandsFreeSession({ archive: new ReadbackArchive(dir) });
  restarted.loadSaved();
  const item = restarted.replay(saved.id);
  restarted.ack(item, "reading");
  assert.equal(restarted.readingSpeaker(item.text).speakerModel, "gpt-6-astra");
});

test("Relay replies remain available after restart with their type and source event", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-relay-archive-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const session = new HandsFreeSession({ archive: new ReadbackArchive(dir) });
  session.receive("relay", {
    text: "Relay asks: Which day?",
    sessionId: "voice-1234",
    sourceEventId: "relay:abc123def456",
    responseType: "question",
  });
  const restored = new HandsFreeSession({ archive: new ReadbackArchive(dir) });
  restored.loadSaved();
  assert.equal(restored.items[0].kind, "relay");
  assert.equal(restored.items[0].sourceEventId, "relay:abc123def456");
  assert.equal(restored.items[0].responseType, "question");
});

test("overflow preserves Codex question identity and Claude acknowledgment metadata", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-overflow-metadata-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const session = new HandsFreeSession({ archive: new ReadbackArchive(dir), maxActive: 1 });
  session.receive("codex", { text: "Keep active" });
  session.receive("codex", {
    text: "Choose one",
    sessionId: "question",
    responseType: "question",
    questionPrompt: "One or two?",
    questionCount: 2,
    sourceEventId: "question-event",
  });
  session.receive("claude-code", {
    text: "Working on it",
    sessionId: "claude",
    responseType: "acknowledgment",
    sourceEventId: "ack-event",
  });
  const restored = new HandsFreeSession({ archive: new ReadbackArchive(dir) });
  restored.loadSaved();
  const question = restored.items.find((item) => item.kind === "codex");
  assert.equal(question.responseType, "question");
  assert.equal(question.questionPrompt, "One or two?");
  assert.equal(question.questionCount, 2);
  assert.equal(question.sourceEventId, "question-event");
  const acknowledgment = restored.items.find((item) => item.kind === "claude-code");
  assert.equal(acknowledgment.responseType, "acknowledgment");
  assert.equal(acknowledgment.sourceEventId, "ack-event");
});
