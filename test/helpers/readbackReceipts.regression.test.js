const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { ReadbackArchive } = require("../../src/helpers/readbackArchive");

function temporary(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ow-receipts-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function reply(sourceEventId) {
  return {
    id: randomUUID(),
    receivedAt: 1700000000000,
    kind: "orchestrator",
    sessionId: "receipt-test",
    text: `Reply ${sourceEventId}`,
    sourceEventId,
  };
}

function tokenFor(item) {
  return createHash("sha256")
    .update(JSON.stringify([item.kind, item.sourceEventId]))
    .digest("hex");
}

test("an empty receipt suppresses its leftover reply without disabling the archive", (t) => {
  const directory = temporary(t);
  const archive = new ReadbackArchive(directory);
  const acknowledged = reply("acknowledged");
  const healthy = reply("healthy");
  const leftoverKey = archive.save(acknowledged);
  archive.save(healthy);

  const token = tokenFor(acknowledged);
  const receipts = path.join(directory, "event-receipts");
  fs.mkdirSync(receipts);
  fs.writeFileSync(path.join(receipts, `${token}.json`), "");

  let reopened;
  assert.doesNotThrow(() => {
    reopened = new ReadbackArchive(directory);
  });
  assert.equal(reopened.count, 1);
  assert.equal(reopened.damagedReceipts, 1);
  assert.equal(fs.existsSync(reopened.file(leftoverKey)), true);
  assert.deepEqual(
    reopened.loadPage(10).items.map((item) => item.sourceEventId),
    ["healthy"]
  );
  assert.equal(reopened.eventAcknowledged(token), true);
  assert.equal(reopened.eventAcknowledged(token), true);
  assert.equal(reopened.damagedReceipts, 1);

  const further = reply("further");
  const key = reopened.save(further);
  assert.equal(fs.existsSync(reopened.file(key)), true);
  assert.equal(reopened.count, 2);
  assert.deepEqual(
    reopened
      .loadPage(10)
      .items.map((item) => item.sourceEventId)
      .sort(),
    ["further", "healthy"]
  );
  assert.equal(reopened.damagedReceipts, 1);
});

test("receipt classification accepts damaged small files and rejects non-receipts", (t) => {
  const directory = temporary(t);
  const archive = new ReadbackArchive(directory);
  const receipts = path.join(directory, "event-receipts");
  fs.mkdirSync(receipts);

  const bodies = ["", "{", "null", "{}", "x".repeat(1024)];
  bodies.forEach((body, index) => {
    const token = tokenFor(reply(`damaged-${index}`));
    fs.writeFileSync(path.join(receipts, `${token}.json`), body);
    assert.equal(archive.eventAcknowledged(token), true);
    assert.equal(archive.eventAcknowledged(token), true);
    assert.equal(archive.damagedReceipts, index + 1);
  });

  const valid = tokenFor(reply("valid"));
  archive.acknowledgeEvent(valid);
  assert.equal(archive.eventAcknowledged(valid), true);
  assert.equal(archive.damagedReceipts, bodies.length);

  const oversized = tokenFor(reply("oversized"));
  fs.writeFileSync(path.join(receipts, `${oversized}.json`), "x".repeat(1025));
  const directoryToken = tokenFor(reply("directory"));
  fs.mkdirSync(path.join(receipts, `${directoryToken}.json`));

  for (const token of [oversized, directoryToken, tokenFor(reply("missing"))]) {
    assert.equal(archive.eventAcknowledged(token), false);
  }
  assert.equal(archive.damagedReceipts, bodies.length);
});

test("a symbolic link is not an acknowledgment receipt", (t) => {
  const directory = temporary(t);
  const archive = new ReadbackArchive(directory);
  const receipts = path.join(directory, "event-receipts");
  fs.mkdirSync(receipts);
  const target = path.join(directory, "receipt-target.json");
  const token = tokenFor(reply("linked"));
  fs.writeFileSync(target, JSON.stringify({ event: token, acknowledged: true }));

  try {
    fs.symlinkSync(target, path.join(receipts, `${token}.json`), "file");
  } catch (error) {
    if (["EPERM", "EACCES", "ENOSYS"].includes(error.code)) {
      t.skip("File symlinks are unavailable in this test environment.");
      return;
    }
    throw error;
  }

  assert.equal(archive.eventAcknowledged(token), false);
  assert.equal(archive.damagedReceipts, 0);
});
