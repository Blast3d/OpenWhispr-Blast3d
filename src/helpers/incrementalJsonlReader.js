const fs = require("node:fs");

// Byte offsets (not UTF-16 string positions) preserve split UTF-8 writes. Each
// poll and each retained partial line is bounded, even for huge tool outputs.
class IncrementalJsonlReader {
  constructor(options = {}) {
    this.fs = options.fs || fs;
    this.maxFiles = options.maxFiles || 64;
    this.chunkBytes = options.chunkBytes || 64 * 1024;
    this.maxReadBytes = options.maxReadBytes || 256 * 1024;
    this.maxLineBytes = options.maxLineBytes || 1024 * 1024;
    this.files = new Map();
  }

  clear() {
    this.files.clear();
  }

  poll(file, onLine) {
    let fd;
    try {
      fd = this.fs.openSync(file, "r");
      const stat = this.fs.fstatSync(fd);
      const identity = `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
      let state = this.files.get(file);
      this.files.delete(file);
      if (!state || state.identity !== identity || stat.size < state.offset) {
        state = {
          identity,
          offset: stat.size,
          tail: Buffer.alloc(0),
          skipLine: false,
          metadata: {},
        };
        if (stat.size) {
          const head = Buffer.alloc(Math.min(this.chunkBytes, stat.size));
          const n = this.fs.readSync(fd, head, 0, head.length, 0);
          const newline = head.subarray(0, n).indexOf(10);
          if (newline >= 0) {
            try {
              const entry = JSON.parse(head.subarray(0, newline).toString("utf8"));
              if (entry.type === "session_meta") state.metadata = entry.payload || {};
            } catch {
              /* The header is optional; filename remains a stable ID. */
            }
          }
          const last = Buffer.alloc(1);
          this.fs.readSync(fd, last, 0, 1, stat.size - 1);
          state.skipLine = last[0] !== 10;
        }
        this.files.set(file, state);
        this.prune();
        return { state, hasMore: false }; // Never replay historical content.
      }
      this.files.set(file, state);
      let remaining = Math.min(stat.size - state.offset, this.maxReadBytes);
      while (remaining > 0) {
        const buffer = Buffer.allocUnsafe(Math.min(remaining, this.chunkBytes));
        const n = this.fs.readSync(fd, buffer, 0, buffer.length, state.offset);
        if (!n) break;
        state.offset += n;
        remaining -= n;
        let from = 0;
        while (from < n) {
          const end = buffer.subarray(0, n).indexOf(10, from);
          const part = buffer.subarray(from, end < 0 ? n : end);
          if (!state.skipLine) {
            if (state.tail.length + part.length > this.maxLineBytes) {
              state.skipLine = true;
              state.tail = Buffer.alloc(0);
            } else {
              state.tail = Buffer.concat([state.tail, part]);
            }
          }
          if (end < 0) break;
          if (!state.skipLine) onLine(state.tail.toString("utf8"), state);
          state.tail = Buffer.alloc(0);
          state.skipLine = false;
          from = end + 1;
        }
      }
      return { state, hasMore: state.offset < stat.size };
    } catch (error) {
      if (["ENOENT", "EACCES", "EPERM"].includes(error.code)) {
        this.files.delete(file);
        return { hasMore: false };
      }
      throw error;
    } finally {
      if (fd !== undefined) this.fs.closeSync(fd);
    }
  }

  prune() {
    while (this.files.size > this.maxFiles) this.files.delete(this.files.keys().next().value);
  }
}

module.exports = { IncrementalJsonlReader };
