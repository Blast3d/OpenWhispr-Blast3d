const fs = require("node:fs/promises");
const path = require("node:path");

const EXTENSIONS = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/mp4": "m4a",
};

async function saveRecordingRecovery(root, parts) {
  if (!Array.isArray(parts) || !parts.length || parts.length > 100)
    throw new Error("Invalid recovery audio parts.");
  let total = 0;
  const normalized = parts.map((part) => {
    const extension = EXTENSIONS[String(part?.mimeType || "").split(";")[0]];
    const buffer = part?.buffer;
    if (!extension || !(buffer instanceof ArrayBuffer || ArrayBuffer.isView(buffer)))
      throw new Error("Invalid recovery audio format.");
    total += buffer.byteLength;
    if (total > 96 * 1024 * 1024) throw new Error("Recovery audio exceeds the safety limit.");
    return {
      extension,
      buffer: Buffer.from(buffer.buffer || buffer, buffer.byteOffset || 0, buffer.byteLength),
    };
  });
  await fs.mkdir(root, { recursive: true });
  const folderPath = await fs.mkdtemp(path.join(root, "capture-"));
  for (let i = 0; i < normalized.length; i++) {
    const { extension, buffer } = normalized[i];
    const file = path.join(folderPath, `part-${String(i + 1).padStart(3, "0")}.${extension}`);
    await fs.writeFile(file + ".tmp", buffer, { flag: "wx", mode: 0o600 });
    await fs.rename(file + ".tmp", file);
  }
  return { success: true, folderPath };
}

module.exports = { saveRecordingRecovery };
