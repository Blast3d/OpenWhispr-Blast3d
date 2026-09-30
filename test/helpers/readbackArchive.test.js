const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

test("Orchestrator finals remain available after restart until acknowledged", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-orchestrator-archive-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const session = new HandsFreeSession({ archive: new ReadbackArchive(dir) });
  const item = session.receive("orchestrator", {
    text: "Result", sessionId: "voice-1234", sourceEventId: "voice-1234:final:job", responseType: "final",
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

test("a saved helper keeps its parent and alternate-speaker identity after restart and replay", (t) => {
  const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
  const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-helper-archive-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const session = new HandsFreeSession({ maxActive: 1, archive: new ReadbackArchive(dir) });
  const parent = session.receive("codex", { text: "Lead answer", sessionId: "parent" });
  session.selectConversation(parent.conversationId);
  const saved = session.receive("codex", {
    text: "Echo: I verified the final paragraph.", sessionId: "parent",
    helperSessionId: "worker", speakerRole: "helper", speakerName: "Echo",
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
  for (const field of ["text", "sessionId", "conversationId", "speakerRole", "speakerName", "helperSessionId"])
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
