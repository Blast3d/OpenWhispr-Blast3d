const fs = require("node:fs");
const path = require("node:path");

const KEY = /^\d{13}-[a-f0-9-]{36}\.json$/;
const MAX_ENTRY_BYTES = 128 * 1024;

// Overflow only, in the app's private userData directory. No growing index or
// transcript is loaded into RAM. Loading is explicit and does not acknowledge
// a reply: its durable copy stays until it is read or deliberately skipped.
class ReadbackArchive {
  constructor(directory) {
    this.directory = directory;
    this.count = 0;
    fs.mkdirSync(directory, { recursive: true });
    this.scan(() => this.count++);
  }

  scan(visit) {
    const dir = fs.opendirSync(this.directory);
    try {
      let entry;
      while ((entry = dir.readSync()))
        if (entry.isFile() && KEY.test(entry.name)) visit(entry.name);
    } finally {
      dir.closeSync();
    }
  }

  file(key) {
    if (!KEY.test(key)) throw new Error("Invalid saved readback identity.");
    return path.join(this.directory, key);
  }

  save(item) {
    const key = `${String(item.receivedAt).padStart(13, "0")}-${item.id}.json`;
    const file = this.file(key);
    const body = JSON.stringify(item);
    if (Buffer.byteLength(body) > MAX_ENTRY_BYTES)
      throw new Error("Saved reply exceeds the size limit.");
    // A interrupted write must never appear as a completed archive entry.
    const temp = `${file}.tmp`;
    try {
      fs.writeFileSync(temp, body, { flag: "wx", mode: 0o600 });
      fs.renameSync(temp, file);
      this.count++;
    } catch (error) {
      try {
        fs.unlinkSync(temp);
      } catch {
        /* Only our exact temporary file. */
      }
      throw error;
    }
  }

  load(limit, excluded = new Set()) {
    const keys = [];
    this.scan((key) => {
      if (excluded.has(key)) return;
      keys.push(key);
      keys.sort();
      if (keys.length > limit) keys.pop();
    });
    return keys.map((key) => {
      const file = this.file(key);
      if (fs.statSync(file).size > MAX_ENTRY_BYTES)
        throw new Error("Saved reply exceeds the size limit.");
      const item = JSON.parse(fs.readFileSync(file, "utf8"));
      if (typeof item.text !== "string" || typeof item.id !== "string")
        throw new Error("A saved reply is invalid. Its file has been preserved.");
      return { ...item, archiveKey: key };
    });
  }

  remove(key) {
    const file = this.file(key);
    try {
      fs.unlinkSync(file);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    this.count = Math.max(0, this.count - 1);
  }
}

module.exports = { ReadbackArchive };
