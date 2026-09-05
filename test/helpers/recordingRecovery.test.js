const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("recovery saves only bounded audio parts under its own directory", async (t) => {
  const { saveRecordingRecovery } = require("../../src/helpers/recordingRecovery");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-recording-recovery-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const saved = await saveRecordingRecovery(dir, [
    { buffer: Buffer.from("audio"), mimeType: "audio/webm" },
  ]);
  assert.equal(saved.success, true);
  assert.ok(saved.folderPath.startsWith(dir + path.sep));
  const files = fs.readdirSync(saved.folderPath);
  assert.deepEqual(files, ["part-001.webm"]);
  assert.equal(fs.readFileSync(path.join(saved.folderPath, files[0]), "utf8"), "audio");
  await assert.rejects(saveRecordingRecovery(dir, []));
  await assert.rejects(
    saveRecordingRecovery(dir, [{ buffer: Buffer.from("bad"), mimeType: "../../secret" }])
  );
});
