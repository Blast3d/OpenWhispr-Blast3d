const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("Windows chat helper checks each action and only releases keys after a partial send", {
  skip: process.platform !== "win32",
}, (t) => {
  const { compile } = require("../../scripts/build-windows-chat-input");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chat-guards-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const binary = path.join(dir, "test.exe");
  compile(binary, ["/main:GuardTests", path.join(__dirname, "../fixtures/chatInputGuards.cs")]);
  const result = spawnSync(binary, [], { encoding: "utf8", windowsHide: true, timeout: 5000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), ["PASTE_SENT", "ENTER_SENT"]);
});
