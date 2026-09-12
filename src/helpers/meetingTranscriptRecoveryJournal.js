"use strict";

const nodeFs = require("fs");
const path = require("path");
const crypto = require("crypto");

const VERSION = 1;
const MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024;
const MAX_RECORD_BYTES = 3 * 1024 * 1024;
const MAX_VALID_RECORDS = 50;
const MAX_DIR_BYTES = 32 * 1024 * 1024;
const MAX_DIR_ENTRIES = 200;
const MAX_METADATA_CHARS = 256;
const OPAQUE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const HEX64_RE = /^[a-f0-9]{64}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const NOTE_FILE_RE = /^note-(\d+)-([a-f0-9]{64})\.json$/;
const TEMP_PREFIX = ".tmp-";
const ALLOWED_FAILURE_CODES = new Set(["save-failed", "baseline-unavailable", "conflict"]);
const RECORD_KEYS = [
  "version",
  "noteId",
  "draftId",
  "snapshotId",
  "sequence",
  "transcript",
  "baseline",
  "createdAt",
  "updatedAt",
  "failureCode",
];
const RECORD_KEY_SET = new Set(RECORD_KEYS);
const BASELINE_KEYS = ["clientNoteId", "createdAt", "revision"];
const BASELINE_KEY_SET = new Set(BASELINE_KEYS);
const TOKEN_KEYS = ["noteId", "draftId", "snapshotId", "sequence"];

function wrapFs(injected) {
  const base = injected || nodeFs;
  const p = base.promises || base;
  return {
    mkdir: (dir, opts) => p.mkdir(dir, opts),
    opendir: (dir, opts) => p.opendir(dir, opts),
    lstat: (target) => p.lstat(target),
    open: (file, flags, mode) => p.open(file, flags, mode),
    rename: (from, to) => p.rename(from, to),
    unlink: (file) => p.unlink(file),
    realpath: (target) => p.realpath(target),
    constants: base.constants || nodeFs.constants,
  };
}

function isPositiveSafeInteger(value) {
  return (
    typeof value === "number" && Number.isSafeInteger(value) && value > 0 && Number.isFinite(value)
  );
}

function isOpaqueId(value) {
  return (
    typeof value === "string" &&
    OPAQUE_ID_RE.test(value) &&
    value.match(OPAQUE_ID_RE)[0].length === value.length
  );
}

function isIsoTimestamp(value) {
  if (typeof value !== "string" || value.length > MAX_METADATA_CHARS || !ISO_RE.test(value))
    return false;
  const parts =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts || parts[0].length !== value.length) return false;
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return false;
  return Number.isFinite(Date.parse(value));
}

function isBoundedString(value, minLength) {
  return (
    typeof value === "string" && value.length >= minLength && value.length <= MAX_METADATA_CHARS
  );
}

function utf8Size(text) {
  return Buffer.byteLength(text, "utf8");
}

function hashDraftId(draftId) {
  return crypto.createHash("sha256").update(draftId, "utf8").digest("hex");
}

function derivedFileName(noteId, draftId) {
  return `note-${noteId}-${hashDraftId(draftId)}.json`;
}

function tokenFrom(record) {
  return {
    noteId: record.noteId,
    draftId: record.draftId,
    snapshotId: record.snapshotId,
    sequence: record.sequence,
  };
}

function tokensEqual(a, b) {
  return Boolean(
    a &&
    b &&
    a.noteId === b.noteId &&
    a.draftId === b.draftId &&
    a.snapshotId === b.snapshotId &&
    a.sequence === b.sequence
  );
}

function extraKeys(object, allowed) {
  return Object.keys(object).filter((key) => !allowed.has(key));
}

function validateBaseline(baseline) {
  if (baseline === null) {
    return { ok: true, value: null };
  }
  if (!baseline || typeof baseline !== "object" || Array.isArray(baseline)) {
    return { ok: false, message: "baseline must be null or an object" };
  }
  if (extraKeys(baseline, BASELINE_KEY_SET).length !== 0) {
    return { ok: false, message: "baseline has unexpected keys" };
  }
  for (const key of BASELINE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(baseline, key)) {
      return { ok: false, message: "baseline is missing required fields" };
    }
  }
  if (!isBoundedString(baseline.clientNoteId, 1)) {
    return { ok: false, message: "baseline.clientNoteId is invalid" };
  }
  if (!isBoundedString(baseline.createdAt, 1)) {
    return { ok: false, message: "baseline.createdAt is invalid" };
  }
  if (
    typeof baseline.revision !== "string" ||
    baseline.revision.length !== 64 ||
    !HEX64_RE.test(baseline.revision)
  ) {
    return { ok: false, message: "baseline.revision is invalid" };
  }
  return {
    ok: true,
    value: {
      clientNoteId: baseline.clientNoteId,
      createdAt: baseline.createdAt,
      revision: baseline.revision,
    },
  };
}

function validateToken(token) {
  if (token === null) {
    return { ok: true, value: null };
  }
  if (!token || typeof token !== "object" || Array.isArray(token)) {
    return { ok: false, message: "expectedToken must be null or a snapshot token" };
  }
  if (extraKeys(token, new Set(TOKEN_KEYS)).length !== 0) {
    return { ok: false, message: "expectedToken has unexpected keys" };
  }
  for (const key of TOKEN_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(token, key)) {
      return { ok: false, message: "expectedToken is missing required fields" };
    }
  }
  if (
    !isPositiveSafeInteger(token.noteId) ||
    !isOpaqueId(token.draftId) ||
    !isOpaqueId(token.snapshotId) ||
    !isPositiveSafeInteger(token.sequence)
  ) {
    return { ok: false, message: "expectedToken fields are invalid" };
  }
  return {
    ok: true,
    value: {
      noteId: token.noteId,
      draftId: token.draftId,
      snapshotId: token.snapshotId,
      sequence: token.sequence,
    },
  };
}

function validateRecord(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return { ok: false, message: "record must be a plain object" };
  }
  if (extraKeys(record, RECORD_KEY_SET).length !== 0) {
    return { ok: false, message: "record has unexpected keys" };
  }
  for (const key of RECORD_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      return { ok: false, message: `record is missing ${key}` };
    }
  }
  if (record.version !== VERSION) {
    return { ok: false, code: "unsupported-version", message: "unsupported record version" };
  }
  if (!isPositiveSafeInteger(record.noteId)) {
    return { ok: false, message: "noteId must be a positive safe integer" };
  }
  if (!isOpaqueId(record.draftId)) {
    return { ok: false, message: "draftId is not a bounded opaque identifier" };
  }
  if (!isOpaqueId(record.snapshotId)) {
    return { ok: false, message: "snapshotId is not a bounded opaque identifier" };
  }
  if (!isPositiveSafeInteger(record.sequence)) {
    return { ok: false, message: "sequence must be a positive safe integer" };
  }
  if (typeof record.transcript !== "string") {
    return { ok: false, message: "transcript must be a string" };
  }
  if (utf8Size(record.transcript) > MAX_TRANSCRIPT_BYTES) {
    return { ok: false, code: "limit-transcript", message: "transcript exceeds 2 MiB UTF-8" };
  }
  const baseline = validateBaseline(record.baseline);
  if (!baseline.ok) {
    return baseline;
  }
  if (!isIsoTimestamp(record.createdAt) || !isIsoTimestamp(record.updatedAt)) {
    return { ok: false, message: "createdAt and updatedAt must be ISO timestamps" };
  }
  if (!ALLOWED_FAILURE_CODES.has(record.failureCode)) {
    return { ok: false, message: "failureCode is not allowed" };
  }
  const normalized = {
    version: VERSION,
    noteId: record.noteId,
    draftId: record.draftId,
    snapshotId: record.snapshotId,
    sequence: record.sequence,
    transcript: record.transcript,
    baseline: baseline.value,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    failureCode: record.failureCode,
  };
  const serialized = JSON.stringify(normalized);
  const bytes = Buffer.from(serialized, "utf8");
  if (bytes.length > MAX_RECORD_BYTES) {
    return { ok: false, code: "limit-record", message: "serialized record exceeds 3 MiB" };
  }
  return { ok: true, record: normalized, serialized, bytes };
}

function parseNoteFileName(name) {
  const match = NOTE_FILE_RE.exec(name);
  if (!match) {
    return null;
  }
  const noteId = Number(match[1]);
  if (!isPositiveSafeInteger(noteId)) {
    return null;
  }
  return { noteId, draftHash: match[2] };
}

function recognizedNoteId(name) {
  if (typeof name !== "string") return undefined;
  const match = /^note-([1-9][0-9]*)-/.exec(name);
  const value = match ? Number(match[1]) : undefined;
  return isPositiveSafeInteger(value) ? value : undefined;
}

function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.dev !== undefined && a.ino !== undefined;
}

function sameRevision(a, b) {
  return a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

class MeetingTranscriptRecoveryJournal {
  constructor(directory, options = {}) {
    if (typeof directory !== "string" || directory.length === 0 || !path.isAbsolute(directory)) {
      throw new Error("directory must be a trusted absolute path");
    }
    if (directory.includes("\0")) {
      throw new Error("directory must be a trusted absolute path");
    }
    this.directory = path.normalize(directory);
    this._fs = wrapFs(options.fs);
    this._now = typeof options.now === "function" ? options.now : () => Date.now();
    this._uniqueTempName =
      typeof options.uniqueTempName === "function"
        ? options.uniqueTempName
        : () => `${TEMP_PREFIX}${crypto.randomBytes(16).toString("hex")}`;
    this._chain = Promise.resolve();
  }

  _enqueue(work) {
    const run = this._chain.then(work, work);
    this._chain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async list() {
    return this._enqueue(() => this._listUnlocked());
  }

  async put(record, expectedToken) {
    return this._enqueue(() => this._putUnlocked(record, expectedToken));
  }

  async removeExact(ref) {
    return this._enqueue(() => this._removeExactUnlocked(ref));
  }

  async _ensureDirectory(create = false) {
    let stats;
    try {
      stats = await this._fs.lstat(this.directory);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      if (!create) return false;
      await this._fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
      stats = await this._fs.lstat(this.directory);
    }
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw Object.assign(new Error("Unsafe journal directory."), { code: "unsafe-path" });
    }
    // A junction/symlink in the resolved directory path must not redirect I/O.
    const real = path.normalize(await this._fs.realpath(this.directory));
    const expected = path.resolve(this.directory);
    const normalize = (value) => (process.platform === "win32" ? value.toLowerCase() : value);
    if (normalize(real) !== normalize(expected)) {
      throw Object.assign(new Error("Unsafe journal directory."), { code: "unsafe-path" });
    }
    return true;
  }

  async _scanDirectory() {
    const scan = {
      available: true,
      names: [],
      entriesMeta: [],
      issues: [],
      blockedNoteIds: [],
      totalBytes: 0,
    };
    const blocked = new Set();
    let dir;
    try {
      dir = await this._fs.opendir(this.directory, { bufferSize: 1 });
      while (true) {
        const entry = await dir.read();
        if (!entry) break;
        const name = entry.name;
        const noteId = recognizedNoteId(name);
        if (scan.names.length === MAX_DIR_ENTRIES) {
          this._recordIssue(
            scan.issues,
            blocked,
            "limit-entries",
            noteId,
            "Recovery inventory exceeds the directory entry limit; it is incomplete."
          );
          scan.available = false;
          break;
        }
        scan.names.push(name);
        if (
          typeof name !== "string" ||
          name.includes("\0") ||
          name.includes("/") ||
          name.includes("\\") ||
          name === "." ||
          name === ".."
        ) {
          this._recordIssue(
            scan.issues,
            blocked,
            "unsafe",
            noteId,
            "An unsafe recovery entry was retained."
          );
          scan.available = false;
          continue;
        }
        const full = path.join(this.directory, name);
        let stats;
        try {
          stats = await this._fs.lstat(full);
        } catch {
          this._recordIssue(
            scan.issues,
            blocked,
            "unreadable",
            noteId,
            "A recovery entry could not be inspected."
          );
          scan.available = false;
          continue;
        }
        if (stats.isSymbolicLink() || !stats.isFile()) {
          this._recordIssue(
            scan.issues,
            blocked,
            "unsafe",
            noteId,
            "An unsafe recovery entry was retained without reading it."
          );
          scan.available = false;
          continue;
        }
        if (
          !Number.isSafeInteger(stats.size) ||
          stats.size < 0 ||
          !Number.isSafeInteger(scan.totalBytes + stats.size)
        ) {
          this._recordIssue(
            scan.issues,
            blocked,
            "unreadable",
            noteId,
            "Recovery entry size could not be established."
          );
          scan.available = false;
          continue;
        }
        scan.totalBytes += stats.size;
        scan.entriesMeta.push({ name, full, size: stats.size, stats });
      }
    } catch {
      scan.available = false;
      scan.issues.push({
        code: "directory-unreadable",
        message: "Recovery inventory could not be read completely.",
      });
    } finally {
      if (dir) {
        try {
          await dir.close();
        } catch {
          scan.available = false;
          scan.issues.push({
            code: "directory-unreadable",
            message: "Recovery inventory could not be closed safely.",
          });
        }
      }
    }
    if (scan.totalBytes > MAX_DIR_BYTES) {
      scan.available = false;
      scan.issues.push({
        code: "limit-bytes",
        message: "Recovery storage exceeds its directory byte limit.",
      });
    }
    scan.blockedNoteIds = [...blocked];
    return scan;
  }

  _recordIssue(issues, blocked, code, noteId, message) {
    const issue = { code, message };
    if (isPositiveSafeInteger(noteId)) {
      issue.noteId = noteId;
      blocked.add(noteId);
    }
    issues.push(issue);
  }

  async _readBounded(meta) {
    let handle;
    try {
      const flags = this._fs.constants.O_RDONLY | (this._fs.constants.O_NOFOLLOW || 0);
      handle = await this._fs.open(meta.full, flags);
      if (
        typeof handle?.stat !== "function" ||
        typeof handle?.read !== "function" ||
        typeof handle?.close !== "function"
      ) {
        throw Object.assign(new Error("Unreadable record."), { code: "unreadable" });
      }
      const stats = await handle.stat();
      if (!stats.isFile() || !sameFile(stats, meta.stats)) {
        throw Object.assign(new Error("Changed record."), { code: "changed" });
      }
      if (!Number.isSafeInteger(stats.size) || stats.size < 0 || stats.size > MAX_RECORD_BYTES) {
        throw Object.assign(new Error("Oversized record."), { code: "changed" });
      }
      // Confirm the opened descriptor is the inspected regular file before reading.
      const linked = await this._fs.lstat(meta.full);
      if (
        linked.isSymbolicLink() ||
        !linked.isFile() ||
        !sameFile(stats, linked) ||
        !sameRevision(stats, linked)
      ) {
        throw Object.assign(new Error("Changed record."), { code: "changed" });
      }
      if (!sameRevision(stats, meta.stats)) {
        throw Object.assign(new Error("Changed record."), { code: "changed" });
      }
      // One extra byte detects growth without an unbounded readFile allocation.
      const bytes = Buffer.alloc(stats.size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const requested = bytes.length - offset;
        const result = await handle.read(bytes, offset, requested, offset);
        const count = result?.bytesRead;
        if (!Number.isInteger(count) || count < 0 || count > requested) {
          throw Object.assign(new Error("Unreadable record."), { code: "unreadable" });
        }
        if (count === 0) break;
        offset += count;
      }
      const after = await handle.stat();
      const pathAfter = await this._fs.lstat(meta.full);
      if (
        offset !== stats.size ||
        !sameFile(stats, after) ||
        !sameRevision(stats, after) ||
        pathAfter.isSymbolicLink() ||
        !pathAfter.isFile() ||
        !sameFile(stats, pathAfter) ||
        !sameRevision(stats, pathAfter)
      ) {
        throw Object.assign(new Error("Changed record."), { code: "changed" });
      }
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, offset));
      return { ok: true, text, stats: after };
    } catch (error) {
      const code = ["changed", "oversized", "unreadable"].includes(error?.code)
        ? error.code
        : "unreadable";
      return { ok: false, code };
    } finally {
      if (typeof handle?.close === "function") {
        try {
          await handle.close();
        } catch {
          /* Read result remains conservative; no write follows this handle. */
        }
      }
    }
  }

  async _readValidRecord(meta, issues, blocked) {
    const parsedName = parseNoteFileName(meta.name);
    const noteId = recognizedNoteId(meta.name);
    if (meta.name.startsWith(TEMP_PREFIX)) {
      issues.push({
        code: "temp-file",
        message: "A temporary recovery file was retained and not loaded.",
      });
      return null;
    }
    if (!parsedName) {
      this._recordIssue(
        issues,
        blocked,
        "unsafe",
        noteId,
        "An unrecognized recovery file was retained and not loaded."
      );
      return null;
    }
    if (meta.size > MAX_RECORD_BYTES) {
      this._recordIssue(
        issues,
        blocked,
        "oversized",
        noteId,
        "A recovery file exceeds the record size limit."
      );
      return null;
    }
    const read = await this._readBounded(meta);
    if (!read.ok) {
      this._recordIssue(
        issues,
        blocked,
        read.code,
        noteId,
        "A recovery file could not be read as a stable bounded record."
      );
      return null;
    }
    let parsed;
    try {
      parsed = JSON.parse(read.text);
    } catch {
      this._recordIssue(
        issues,
        blocked,
        "malformed",
        noteId,
        "A recovery file contains invalid JSON."
      );
      return null;
    }
    const validated = validateRecord(parsed);
    if (!validated.ok) {
      const code = validated.code === "unsupported-version" ? "unsupported-version" : "malformed";
      this._recordIssue(
        issues,
        blocked,
        code,
        noteId,
        "A recovery file is malformed or uses an unsupported version."
      );
      return null;
    }
    if (derivedFileName(validated.record.noteId, validated.record.draftId) !== meta.name) {
      this._recordIssue(
        issues,
        blocked,
        "malformed",
        noteId,
        "A recovery filename does not match its note and draft identity."
      );
      return null;
    }
    return {
      record: validated.record,
      serialized: validated.serialized,
      bytes: validated.bytes,
      meta,
    };
  }

  async _listUnlocked() {
    try {
      if (!(await this._ensureDirectory()))
        return { available: true, entries: [], issues: [], blockedNoteIds: [] };
    } catch (error) {
      return {
        available: false,
        entries: [],
        issues: [
          {
            code: error?.code === "unsafe-path" ? "unsafe" : "directory-unreadable",
            message: "Recovery storage is unavailable.",
          },
        ],
        blockedNoteIds: [],
      };
    }
    const scan = await this._scanDirectory();
    const issues = scan.issues.slice();
    const blocked = new Set(scan.blockedNoteIds);
    const entries = [];
    let available = scan.available;
    let readBudget = MAX_DIR_BYTES;
    for (const meta of scan.entriesMeta) {
      if (
        parseNoteFileName(meta.name) &&
        (entries.length >= MAX_VALID_RECORDS || meta.size > readBudget)
      ) {
        available = false;
        this._recordIssue(
          issues,
          blocked,
          entries.length >= MAX_VALID_RECORDS ? "limit-records" : "limit-bytes",
          recognizedNoteId(meta.name),
          "Recovery inventory is incomplete; additional records were retained."
        );
        continue;
      }
      if (parseNoteFileName(meta.name)) readBudget -= Math.min(meta.size, MAX_RECORD_BYTES);

      const loaded = await this._readValidRecord(meta, issues, blocked);
      if (loaded) {
        if (entries.length < MAX_VALID_RECORDS) entries.push(loaded.record);
        else {
          available = false;
          this._recordIssue(
            issues,
            blocked,
            "limit-records",
            loaded.record.noteId,
            "Recovery inventory exceeds the active record limit; additional records were retained."
          );
        }
      }
    }
    if (issues.some((issue) => ["changed", "unreadable"].includes(issue.code))) available = false;
    return { available, entries, issues, blockedNoteIds: [...blocked].sort((a, b) => a - b) };
  }

  async _loadExistingForKey(fileName) {
    const full = path.join(this.directory, fileName);
    let stats;
    try {
      stats = await this._fs.lstat(full);
    } catch (error) {
      if (error?.code === "ENOENT") return { exists: false, full };
      return { exists: true, full, unreadable: true };
    }
    if (stats.isSymbolicLink() || !stats.isFile()) return { exists: true, full, unsafe: true };
    if (!Number.isSafeInteger(stats.size) || stats.size < 0 || stats.size > MAX_RECORD_BYTES) {
      return { exists: true, full, oversized: true, size: stats.size };
    }
    const meta = { name: fileName, full, size: stats.size, stats };
    const issues = [];
    const loaded = await this._readValidRecord(meta, issues, new Set());
    if (!loaded) return { exists: true, full, malformed: true, size: stats.size };
    return {
      exists: true,
      full,
      valid: true,
      record: loaded.record,
      serialized: loaded.serialized,
      bytes: loaded.bytes,
      size: stats.size,
      stats,
    };
  }

  async _putUnlocked(record, expectedToken) {
    if (arguments.length < 2 && expectedToken === undefined) {
      // put requires the explicit second argument; undefined is not create-if-absent.
    }
    if (expectedToken === undefined) {
      return {
        ok: false,
        code: "invalid-token",
        message: "put requires an explicit expectedToken of null or a snapshot token",
      };
    }
    const validated = validateRecord(record);
    if (!validated.ok) {
      return {
        ok: false,
        code: validated.code || "invalid-record",
        message: validated.message || "record is invalid",
      };
    }
    const tokenCheck = validateToken(expectedToken);
    if (!tokenCheck.ok) {
      return { ok: false, code: "invalid-token", message: tokenCheck.message };
    }
    const fileName = derivedFileName(validated.record.noteId, validated.record.draftId);
    try {
      await this._ensureDirectory(true);
    } catch (error) {
      return {
        ok: false,
        code: error && error.code ? error.code : "directory-unreadable",
        message: "journal directory could not be prepared",
      };
    }
    const scan = await this._scanDirectory();
    if (!scan.available) {
      return {
        ok: false,
        code: "inventory-incomplete",
        message: "Recovery inventory is incomplete; existing files were preserved.",
      };
    }
    if (scan.names.length >= MAX_DIR_ENTRIES) {
      const already = scan.names.includes(fileName);
      if (!already) {
        return {
          ok: false,
          code: "limit-entries",
          message:
            "journal directory entry limit would be exceeded; existing recovery was not evicted",
        };
      }
    }
    const existing = await this._loadExistingForKey(fileName);
    if (tokenCheck.value === null) {
      if (existing.exists) {
        return {
          ok: false,
          code: "exists",
          message: "create-only put cannot overwrite an existing journal file",
        };
      }
    } else {
      if (!existing.exists) {
        return {
          ok: false,
          code: "stale",
          message: "no journal record matches the expected token",
        };
      }
      if (
        existing.unsafe ||
        existing.unreadable ||
        existing.malformed ||
        existing.oversized ||
        !existing.valid
      ) {
        return {
          ok: false,
          code: "malformed-existing",
          message: "malformed or unsupported journal content cannot be replaced",
        };
      }
      const currentToken = tokenFrom(existing.record);
      if (!tokensEqual(currentToken, tokenCheck.value)) {
        return {
          ok: false,
          code: "stale",
          message: "expected token does not match the current journal record",
        };
      }
      const sameToken = tokensEqual(currentToken, tokenFrom(validated.record));
      if (sameToken) {
        if (existing.serialized === validated.serialized) {
          return { ok: true, ref: tokenFrom(validated.record) };
        }
        return {
          ok: false,
          code: "same-token-payload",
          message: "the same snapshot token cannot store a different payload",
        };
      }
      if (
        validated.record.noteId !== existing.record.noteId ||
        validated.record.draftId !== existing.record.draftId
      ) {
        return {
          ok: false,
          code: "identity-mismatch",
          message: "replacement must retain note and draft identity",
        };
      }
      if (!(validated.record.sequence > existing.record.sequence)) {
        return {
          ok: false,
          code: "sequence-not-increased",
          message: "replacement must increase sequence or be an idempotent same-token write",
        };
      }
    }

    const counted = await this._countValidRecords(scan.entriesMeta);
    if (!counted.stable)
      return {
        ok: false,
        code: "inventory-incomplete",
        message: "Recovery files changed while inventory was inspected.",
      };
    const validCount = counted.count;
    if (validCount > MAX_VALID_RECORDS || (!existing.valid && validCount >= MAX_VALID_RECORDS)) {
      return {
        ok: false,
        code: "limit-records",
        message: "journal already holds 50 valid records; existing recovery was not evicted",
      };
    }
    const projectedBytes = scan.totalBytes + validated.bytes.length;
    if (projectedBytes > MAX_DIR_BYTES) {
      return {
        ok: false,
        code: "limit-bytes",
        message:
          "journal directory byte limit would be exceeded; existing recovery was not evicted",
      };
    }
    if (!existing.exists && scan.names.length >= MAX_DIR_ENTRIES) {
      return {
        ok: false,
        code: "limit-entries",
        message:
          "journal directory entry limit would be exceeded; existing recovery was not evicted",
      };
    }

    if (scan.names.length + 1 > MAX_DIR_ENTRIES)
      return {
        ok: false,
        code: "limit-entries",
        message: "The atomic write needs one temporary directory entry.",
      };
    const writeResult = await this._atomicWrite(fileName, validated.bytes);
    if (!writeResult.ok) {
      return writeResult;
    }
    return { ok: true, ref: tokenFrom(validated.record) };
  }

  async _countValidRecords(entriesMeta) {
    let count = 0;
    const issues = [];
    const blocked = new Set();
    for (const meta of entriesMeta) {
      const loaded = await this._readValidRecord(meta, issues, blocked);
      if (loaded) {
        count += 1;
      }
    }
    return {
      count,
      stable: !issues.some((issue) => ["changed", "unreadable"].includes(issue.code)),
    };
  }

  async _atomicWrite(fileName, bytes) {
    const destination = path.join(this.directory, fileName);
    const tempName = this._uniqueTempName();
    if (
      typeof tempName !== "string" ||
      !/^[A-Za-z0-9._-]{1,128}$/.test(tempName) ||
      tempName.includes("..")
    ) {
      return { ok: false, code: "unsafe-path", message: "Temporary recovery filename is unsafe." };
    }
    const tempPath = path.join(
      this.directory,
      tempName.startsWith(TEMP_PREFIX) ? tempName : TEMP_PREFIX + tempName
    );
    let handle;
    let owned = false;
    let stage = "open-failed";
    try {
      handle = await this._fs.open(tempPath, "wx", 0o600);
      owned = true;
      stage = "write-failed";
      if (
        typeof handle?.write !== "function" ||
        typeof handle?.stat !== "function" ||
        typeof handle?.close !== "function"
      ) {
        throw new Error("Incomplete file handle.");
      }
      let offset = 0;
      while (offset < bytes.length) {
        const result = await handle.write(bytes, offset, bytes.length - offset, offset);
        const count = result?.bytesWritten;
        if (!Number.isInteger(count) || count <= 0 || count > bytes.length - offset)
          throw new Error("Incomplete write.");
        offset += count;
      }
      if ((await handle.stat()).size !== bytes.length) throw new Error("Incomplete write.");
      stage = "fsync-failed";
      if (typeof handle.sync !== "function") throw new Error("Missing flush.");
      await handle.sync();
      await handle.close();
      handle = null;
      stage = "rename-failed";
      await this._ensureDirectory();
      await this._fs.rename(tempPath, destination);
      owned = false;
      stage = "fsync-failed";
      await this._fsyncDirectory();
      return { ok: true };
    } catch {
      return { ok: false, code: stage, message: "Recovery journal write was not acknowledged." };
    } finally {
      if (typeof handle?.close === "function") {
        try {
          await handle.close();
        } catch {
          /* Keep original failure. */
        }
      }
      if (owned) {
        try {
          await this._fs.unlink(tempPath);
        } catch {
          /* Only this operation's temp may be left as evidence. */
        }
      }
    }
  }

  async _fsyncDirectory() {
    // Rename/file fsync are acknowledged; unsupported directory fsync does not
    // establish power-loss durability on Windows and some filesystems.
    let handle;
    try {
      handle = await this._fs.open(this.directory, "r");
      if (typeof handle?.sync !== "function")
        throw Object.assign(new Error("Unsupported directory sync."), { code: "ENOTSUP" });
      await handle.sync();
    } catch (error) {
      if (!["EACCES", "EPERM", "EINVAL", "EISDIR", "ENOTSUP", "ENOSYS"].includes(error?.code))
        throw error;
    } finally {
      if (typeof handle?.close === "function") await handle.close();
    }
  }

  async _removeExactUnlocked(ref) {
    const tokenCheck = validateToken(ref);
    if (!tokenCheck.ok || tokenCheck.value === null) {
      return {
        ok: false,
        code: "invalid-token",
        message: "removeExact requires a complete snapshot token",
      };
    }
    try {
      if (!(await this._ensureDirectory())) return { ok: true, removed: false };
    } catch {
      return {
        ok: false,
        code: "directory-unreadable",
        message: "journal directory could not be prepared",
      };
    }
    const fileName = derivedFileName(tokenCheck.value.noteId, tokenCheck.value.draftId);
    const existing = await this._loadExistingForKey(fileName);
    if (!existing.exists) {
      return { ok: true, removed: false };
    }
    if (!existing.valid) {
      return {
        ok: false,
        code: "malformed-existing",
        message: "current journal file does not match a removable record",
      };
    }
    if (!tokensEqual(tokenFrom(existing.record), tokenCheck.value)) {
      return {
        ok: false,
        code: "stale",
        message: "stale token cannot remove the current journal file",
      };
    }
    try {
      await this._fs.unlink(existing.full);
    } catch (error) {
      if (error && error.code === "ENOENT") {
        return { ok: true, removed: false };
      }
      return { ok: false, code: "io-error", message: "journal file could not be removed" };
    }
    try {
      await this._fsyncDirectory();
    } catch {
      return {
        ok: false,
        code: "fsync-failed",
        message: "Recovery removal could not be fully acknowledged.",
      };
    }
    return { ok: true, removed: true };
  }
}

module.exports = {
  MeetingTranscriptRecoveryJournal,
};
