const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

// Exercise the actual method with a synthetic IPC boundary: never paste into
// the running app or change the user's clipboard during this regression test.
function setup(pasteText) {
  const source = fs.readFileSync(require.resolve("../../src/helpers/audioManager"), "utf8");
  const start = source.indexOf("  async safePaste(");
  const end = source.indexOf("\n  async saveTranscription(", start);
  const notices = [];
  const warnings = [];
  const manager = vm.runInNewContext(`({${source.slice(start, end)}})`, {
    window: { electronAPI: { pasteText } },
    logger: { warn: (...args) => warnings.push(args) },
  });
  manager.onError = (notice) => notices.push(notice);
  return { manager, notices, warnings };
}

test("held question paste preserves recovery instructions without blaming permissions or retrying", async () => {
  let calls = 0;
  const message =
    "Question answer routing needs to be selected again. Say command answer question to retry, or command switch to Codex to resume normal chat. Your text is on the clipboard.";
  const { manager, notices, warnings } = setup(async () => {
    calls++;
    throw new Error(message);
  });
  assert.equal(await manager.safePaste("a private draft"), false);
  assert.equal(calls, 1);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].description, message);
  assert.doesNotMatch(notices[0].description, /accessibility permissions/i);
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(JSON.stringify(warnings), /a private draft/);
});

test("declined and duplicate sends retain their specific explanation", async () => {
  for (const duplicate of [false, true]) {
    const { manager, notices } = setup(async () => ({
      success: false,
      duplicate,
      message: "Fixture send declined",
    }));
    assert.equal(await manager.safePaste("fixture"), false);
    assert.equal(notices[0].description, "Fixture send declined");
    assert.equal(notices[0].title, duplicate ? "Duplicate send stopped" : "Paste Error");
    assert.equal(notices[0].variant, duplicate ? "default" : undefined);
  }
});

test("successful paste produces no error notice or warning", async () => {
  const { manager, notices, warnings } = setup(async () => ({ success: true }));
  assert.equal(await manager.safePaste("fixture"), true);
  assert.equal(notices.length, 0);
  assert.equal(warnings.length, 0);
});
