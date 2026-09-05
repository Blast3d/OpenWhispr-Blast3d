const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  readContactDocument,
  saveContactDocument,
} = require("../../src/helpers/approvedContactEditor");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-contact-editor-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, "contacts.local.json");
}
const contact = () => ({
  alias: "friend",
  discord: { userId: "123456789012345678", displayName: "Friend" },
});

test("save preserves unknown fields and makes a byte-exact backup", (t) => {
  const file = fixture(t);
  const original = JSON.stringify({
    version: 7,
    contacts: [{ ...contact(), teams: { id: "keep" } }],
  });
  fs.writeFileSync(file, original);
  const doc = readContactDocument(file);
  doc.contacts[0].aliases = ["buddy"];
  doc.contacts[0].readbackEnabled = false;
  const saved = saveContactDocument(file, doc);
  assert.equal(fs.readFileSync(saved.backupPath, "utf8"), original);
  assert.equal(JSON.parse(fs.readFileSync(file)).version, 7);
  assert.equal(saved.contacts[0].teams.id, "keep");
  assert.equal(saved.contacts[0].readbackEnabled, false);
});

test("reject collisions, bad IDs, and stale edits without overwriting", (t) => {
  const file = fixture(t);
  const saved = saveContactDocument(file, { revision: null, contacts: [contact()] });
  assert.throws(
    () =>
      saveContactDocument(file, {
        ...saved,
        contacts: [contact(), { ...contact(), alias: "other", aliases: ["FRIEND"] }],
      }),
    /alias/i
  );
  assert.throws(
    () =>
      saveContactDocument(file, {
        ...saved,
        contacts: [{ ...contact(), discord: { userId: "fake" } }],
      }),
    /Discord/i
  );
  assert.throws(() => saveContactDocument(file, { ...saved, revision: null }), /changed/i);
  assert.equal(readContactDocument(file).contacts.length, 1);
});

test("invalid existing files are never replaced", (t) => {
  const file = fixture(t);
  fs.writeFileSync(file, "broken json");
  assert.throws(() => saveContactDocument(file, { revision: null, contacts: [] }));
  assert.equal(fs.readFileSync(file, "utf8"), "broken json");
});
