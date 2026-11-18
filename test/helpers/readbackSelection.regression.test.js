const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
const { ReadbackArchive } = require("../../src/helpers/readbackArchive");

for (const kind of ["orchestrator", "relay", "codex"]) {
  test(`selection preserves ${kind} saved replies and permits later replay`, (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ow-selection-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

    const archive = new ReadbackArchive(directory);
    const overflow = kind === "codex";
    const session = new HandsFreeSession({
      archive,
      maxActive: overflow ? 1 : 3,
    });
    const selected = session.receive("codex", { text: "Selected", sessionId: "a" });
    const received = session.receive(kind, {
      text: "Keep this reply",
      sessionId: "b",
      sourceEventId: "selection-event",
    });

    if (overflow) {
      assert.equal(received.status, "saved");
      session.skip(selected.id);
      session.loadSaved();
    }

    const item = session.snapshot().items.find((entry) => entry.id === received.id);
    assert.ok(item.archiveKey);
    const file = archive.file(item.archiveKey);
    assert.equal(archive.count, 1);
    assert.equal(fs.existsSync(file), true);

    session.ack(item, "reading");
    const before = session.snapshot().items.find((entry) => entry.id === item.id);
    const cancelled = [];
    const dispatched = [];
    session.on("cancel", (ref) => cancelled.push(ref));
    session.on("dispatch", (ref) => dispatched.push(ref));

    session.selectConversation(selected.conversationId);

    const filtered = session.snapshot().items.find((entry) => entry.id === item.id);
    assert.equal(filtered.status, "filtered");
    assert.equal(filtered.archiveKey, item.archiveKey);
    assert.equal(session.canRead(item), false);
    assert.deepEqual(cancelled, [before]);
    assert.equal(cancelled[0].status, "reading");
    assert.equal(dispatched.length, 0);
    assert.equal(archive.count, 1);
    assert.equal(fs.existsSync(file), true);
    assert.equal(new ReadbackArchive(directory).count, 1);

    let receipt;
    if (!overflow) {
      const token = createHash("sha256")
        .update(JSON.stringify([kind, "selection-event"]))
        .digest("hex");
      receipt = path.join(directory, "event-receipts", `${token}.json`);
      assert.equal(fs.existsSync(receipt), false);
    }

    assert.throws(() => session.replay(item.id), /Select this conversation/);
    session.selectConversation(item.conversationId);
    assert.equal(dispatched.length, 0);
    const replayed = session.replay(item.id);

    assert.equal(replayed.status, "pending");
    assert.equal(replayed.attempt, before.attempt + 1);
    assert.equal(session.canRead(replayed), true);
    assert.deepEqual(dispatched, [replayed]);
    assert.equal(archive.count, 1);
    assert.equal(fs.existsSync(file), true);

    session.ack(replayed, "read");
    assert.equal(archive.count, 0);
    assert.equal(fs.existsSync(file), false);
    if (receipt) assert.equal(fs.existsSync(receipt), true);
  });
}
