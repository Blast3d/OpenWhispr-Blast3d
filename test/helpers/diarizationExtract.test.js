"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const DiarizationManager = require("../../src/helpers/diarization");

// Minimal valid .tar.bz2 containing a single file: model/weights.txt ("tar-v8-ok\n")
const SAMPLE_TAR_BZ2 = Buffer.from(
  "QlpoOTFBWSZTWQQEBd8AAHV9gMqQAEBAA/dAAADm7p/ACAggAFQ0kA0DQDQNGNT1BJU0GgAAAAH3MoxCBryEIm4phKZImoEOBqwth53qaKBwQbIQ2lyYTGspioaCBug986uougKz+4RDRaLzIiA/F3JFOFCQBAQF3w==",
  "base64"
);

test("diarization JS tar.bz2 fallback extracts archives cleanly with tar v8 and rejects corrupt input", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-diar-extract-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const archivePath = path.join(dir, "sample.tar.bz2");
  const destDir = path.join(dir, "extracted");
  fs.writeFileSync(archivePath, SAMPLE_TAR_BZ2);
  fs.mkdirSync(destDir, { recursive: true });

  const manager = new DiarizationManager();
  manager._runSystemTar = async () => {
    throw new Error("force JS fallback");
  };

  await manager._extractTarBz2(archivePath, destDir);
  assert.equal(fs.readFileSync(path.join(destDir, "model", "weights.txt"), "utf8"), "tar-v8-ok\n");

  const corruptPath = path.join(dir, "corrupt.tar.bz2");
  const corruptDest = path.join(dir, "corrupt-out");
  fs.writeFileSync(corruptPath, Buffer.from("not-a-valid-bzip2-archive"));
  fs.mkdirSync(corruptDest, { recursive: true });
  await assert.rejects(() => manager._extractTarBz2(corruptPath, corruptDest));
});
