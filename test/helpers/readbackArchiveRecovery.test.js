const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const {
  ReadbackArchive,
  INSPECT_BUDGET,
  MAX_ENTRY_BYTES,
} = require("../../src/helpers/readbackArchive");

function tempArchive(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-readback-recovery-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, archive: new ReadbackArchive(dir) };
}

function writeRaw(dir, receivedAt, id, body) {
  const key = `${String(receivedAt).padStart(13, "0")}-${id}.json`;
  fs.writeFileSync(path.join(dir, key), body);
  return key;
}

test("healthy replies load around a malformed neighbor without deleting bytes", (t) => {
  const { dir, archive } = tempArchive(t);
  const a = randomUUID();
  const b = randomUUID();
  const c = randomUUID();
  archive.save({ id: a, text: "first", receivedAt: 1, kind: "codex" });
  const badKey = writeRaw(dir, 2, b, "{not-json");
  const before = fs.readFileSync(path.join(dir, badKey));
  archive.save({ id: c, text: "third", receivedAt: 3, kind: "codex" });
  const page = archive.loadPage(50);
  assert.deepEqual(
    page.items.map((item) => item.text),
    ["first", "third"]
  );
  assert.equal(page.damagedCount, 1);
  assert.equal(page.inspected, 3);
  assert.equal(page.hasMore, false);
  assert.equal(page.nextCursor, null);
  assert.deepEqual(fs.readFileSync(path.join(dir, badKey)), before);
});

test("oversized content and wrong schema stay on disk and are skipped", (t) => {
  const { dir, archive } = tempArchive(t);
  const good = randomUUID();
  const huge = randomUUID();
  const typed = randomUUID();
  archive.save({ id: good, text: "ok", receivedAt: 10, kind: "cursor" });
  const hugeKey = writeRaw(
    dir,
    11,
    huge,
    JSON.stringify({ id: huge, text: "x", receivedAt: 11, kind: "cursor" })
  );
  fs.writeFileSync(path.join(dir, hugeKey), Buffer.alloc(MAX_ENTRY_BYTES + 8, 0x61));
  const typedKey = writeRaw(
    dir,
    12,
    typed,
    JSON.stringify({ id: typed, text: 99, receivedAt: 12, kind: "cursor" })
  );
  const typedBytes = fs.readFileSync(path.join(dir, typedKey));
  const page = archive.loadPage(10);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].text, "ok");
  assert.equal(page.damagedCount, 2);
  assert.equal(fs.statSync(path.join(dir, hugeKey)).size, MAX_ENTRY_BYTES + 8);
  assert.deepEqual(fs.readFileSync(path.join(dir, typedKey)), typedBytes);
});

test("wrong filenames and types do not masquerade as archive records", (t) => {
  const { dir, archive } = tempArchive(t);
  fs.writeFileSync(path.join(dir, "notes.txt"), "ignore");
  fs.writeFileSync(path.join(dir, "not-a-key.json"), "{}");
  const id = randomUUID();
  writeRaw(dir, 20, id, JSON.stringify({ id, text: "nope", receivedAt: "20", kind: "codex" }));
  const page = archive.loadPage(10);
  assert.equal(page.items.length, 0);
  assert.equal(page.damagedCount, 1);
});

test("legacy minimal records fill receive-consistent defaults", (t) => {
  const { dir, archive } = tempArchive(t);
  const id = randomUUID();
  writeRaw(dir, 30, id, JSON.stringify({ id, text: "legacy", receivedAt: 30, kind: "hermes" }));
  const [item] = archive.load(1);
  assert.equal(item.text, "legacy");
  assert.equal(item.kind, "hermes");
  assert.equal(item.sessionId, "unidentified");
  assert.equal(item.conversationId, JSON.stringify(["hermes", "unidentified"]));
  assert.equal(item.project, "");
  assert.equal(item.contactAlias, "");
  assert.equal(item.contactUserId, "");
  assert.equal(item.attempt, 1);
  assert.equal(item.archiveKey, `${String(30).padStart(13, "0")}-${id}.json`);
});

test("discord records without a usable identity stay ineligible", (t) => {
  const { dir, archive } = tempArchive(t);
  const id = randomUUID();
  writeRaw(dir, 31, id, JSON.stringify({ id, text: "hi", receivedAt: 31, kind: "discord" }));
  const page = archive.loadPage(10);
  assert.equal(page.items.length, 0);
  assert.equal(page.damagedCount, 1);
  const ok = randomUUID();
  writeRaw(
    dir,
    32,
    ok,
    JSON.stringify({
      id: ok,
      text: "hello",
      receivedAt: 32,
      kind: "discord",
      contactAlias: "friend",
    })
  );
  const loaded = archive.loadPage(10);
  assert.equal(loaded.items.length, 1);
  assert.equal(loaded.items[0].sessionId, "friend");
});

test("all-invalid pages retain cursor progress across bounded calls", (t) => {
  const { dir } = tempArchive(t);
  const ids = [];
  for (let i = 0; i < INSPECT_BUDGET + 25; i++) {
    const id = randomUUID();
    ids.push(id);
    writeRaw(dir, i, id, "{");
  }
  const archive = new ReadbackArchive(dir);
  const first = archive.loadPage(50);
  assert.equal(first.items.length, 0);
  assert.equal(first.damagedCount, INSPECT_BUDGET);
  assert.equal(first.inspected, INSPECT_BUDGET);
  assert.equal(first.hasMore, true);
  assert.ok(first.nextCursor);
  const second = archive.loadPage(50, new Set(), first.nextCursor);
  assert.equal(second.items.length, 0);
  assert.equal(second.damagedCount, 25);
  assert.equal(second.hasMore, false);
  assert.equal(second.nextCursor, null);
});

test("excluded currently loaded keys are skipped", (t) => {
  const { archive } = tempArchive(t);
  const first = randomUUID();
  const second = randomUUID();
  archive.save({ id: first, text: "A", receivedAt: 40, kind: "codex" });
  archive.save({ id: second, text: "B", receivedAt: 41, kind: "codex" });
  const loaded = archive.load(1);
  const rest = archive.loadPage(10, new Set(loaded.map((item) => item.archiveKey)));
  assert.deepEqual(
    rest.items.map((item) => item.text),
    ["B"]
  );
});

test("unavailable directory remains a visible page failure", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-readback-missing-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = new ReadbackArchive(dir);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.writeFileSync(dir, "not-a-directory");
  t.after(() => {
    try {
      fs.unlinkSync(dir);
    } catch {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  assert.throws(() => archive.loadPage(10));
});

test("a file that disappears between scan and read is a per-entry miss", (t) => {
  const { dir, archive } = tempArchive(t);
  const gone = randomUUID();
  const stay = randomUUID();
  const key = writeRaw(
    dir,
    50,
    gone,
    JSON.stringify({ id: gone, text: "temp", receivedAt: 50, kind: "codex" })
  );
  archive.save({ id: stay, text: "kept", receivedAt: 51, kind: "codex" });
  const original = archive.readRecord.bind(archive);
  archive.readRecord = function (k) {
    if (k === key) {
      fs.unlinkSync(path.join(dir, key));
    }
    return original.call(this, k);
  };
  const page = archive.loadPage(10);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].text, "kept");
  assert.equal(page.damagedCount, 1);
});

test("rejected conversationId does not rewrite the stored record", (t) => {
  const { dir, archive } = tempArchive(t);
  const id = randomUUID();
  const body = JSON.stringify({
    id,
    text: "x",
    receivedAt: 60,
    kind: "codex",
    sessionId: "s",
    conversationId: "wrong",
  });
  const key = writeRaw(dir, 60, id, body);
  const page = archive.loadPage(5);
  assert.equal(page.items.length, 0);
  assert.equal(fs.readFileSync(path.join(dir, key), "utf8"), body);
});

test("oversized identity fields and unsafe attempts are preserved as invalid", (t) => {
  const { dir, archive } = tempArchive(t);
  for (const [index, fields] of [
    { project: "p".repeat(513) },
    { contactUserId: "1".repeat(21) },
    { attempt: Number.MAX_SAFE_INTEGER },
    { kind: "discord", sessionId: "arbitrary" },
  ].entries()) {
    const id = randomUUID();
    writeRaw(
      dir,
      100 + index,
      id,
      JSON.stringify({ id, text: "keep", receivedAt: 100 + index, kind: "codex", ...fields })
    );
  }
  const page = archive.loadPage(50);
  assert.equal(page.items.length, 0);
  assert.equal(page.damagedCount, 4);
  assert.equal(fs.readdirSync(dir).length, 4);
});

test("failed exclusive temp creation never deletes an earlier saved attempt", (t) => {
  const { dir, archive } = tempArchive(t);
  const item = { id: randomUUID(), text: "new", receivedAt: 200, kind: "codex" };
  const key = `${String(item.receivedAt).padStart(13, "0")}-${item.id}.json`;
  const temp = path.join(dir, key + ".tmp");
  fs.writeFileSync(temp, "previous recovery evidence");
  assert.throws(() => archive.save(item));
  assert.equal(fs.readFileSync(temp, "utf8"), "previous recovery evidence");
  assert.equal(fs.existsSync(path.join(dir, key)), false);
});

test("damaged helper metadata stays on disk instead of loading with the lead voice", (t) => {
  const { dir, archive } = tempArchive(t);
  const invalid = [
    { speakerRole: undefined }, { speakerRole: "lead" }, { speakerRole: null },
    { speakerName: undefined }, { speakerName: 42 }, { speakerName: " " },
    { speakerName: "n".repeat(81) }, { helperSessionId: undefined },
    { helperSessionId: " " }, { helperSessionId: "s".repeat(513) },
    { helperSessionId: "parent" }, { sessionId: undefined }, { sessionId: "" },
    { kind: "claude-code" },
  ];
  const preserved = [];
  for (const [index, patch] of invalid.entries()) {
    const id = randomUUID();
    const receivedAt = 300 + index;
    const body = JSON.stringify({
      id, text: "Echo: A saved summary.", receivedAt, kind: "codex", sessionId: "parent",
      speakerRole: "helper", speakerName: "Echo", helperSessionId: "worker", ...patch,
    });
    preserved.push([writeRaw(dir, receivedAt, id, body), body]);
  }
  archive.save({ id: randomUUID(), text: "Ordinary root answer", receivedAt: 400, kind: "codex" });
  const page = archive.loadPage(50);
  assert.equal(page.damagedCount, invalid.length);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].text, "Ordinary root answer");
  assert.equal(Object.hasOwn(page.items[0], "speakerRole"), false);
  for (const [key, body] of preserved)
    assert.equal(fs.readFileSync(path.join(dir, key), "utf8"), body);
});
