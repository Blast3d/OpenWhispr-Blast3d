const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { HELPER_READBACK_KINDS, MAX_READBACK_CHARS } = require("./readbackText");
const { readbackSpeakerModel } = require("./handsFreeSession");

const KEY = /^\d{13}-[a-f0-9-]{36}\.json$/;
const KINDS = new Set([
  "codex",
  "claude-code",
  "cursor",
  "antigravity",
  "hermes",
  "orchestrator",
  "relay",
  "discord",
]);
// Mailbox-backed kinds keep their reply type and source event for de-duplication.
const TYPED_KINDS = new Set(["orchestrator", "relay"]);
const MAX_ENTRY_BYTES = 128 * 1024;
const MAX_TEXT = MAX_READBACK_CHARS;
const MAX_FIELD = 512;
const MAX_SPEAKER_NAME = 80;
const MAX_CONTACT_USER = 20;
const MAX_HEALTHY_PAGE = 50;
const INSPECT_BUDGET = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function keyParts(key) {
  return { receivedAt: Number(key.slice(0, 13)), id: key.slice(14, -5) };
}

function boundedString(value, max) {
  if (typeof value !== "string" || value.length > max) return null;
  return value.trim();
}

function eventToken(item) {
  const source = boundedString(item?.sourceEventId, 256);
  return TYPED_KINDS.has(item?.kind) && source
    ? createHash("sha256")
        .update(JSON.stringify([item.kind, source]))
        .digest("hex")
    : null;
}

// Overflow only, in the app's private userData directory. No growing index or
// transcript is loaded into RAM. Loading is explicit and does not acknowledge
// a reply: its durable copy stays until it is read or deliberately skipped.
// Event identity is checked against durable records, including legacy records.
// A tiny receipt remains after an explicit read/skip so a delayed mailbox retry
// cannot resurrect it. No text is stored in those receipts. Startup briefly
// keeps identity hashes to count legacy duplicates, never transcript contents.
class ReadbackArchive {
  constructor(directory) {
    this.directory = directory;
    this.count = 0;
    this.damagedReceipts = 0;
    this.damagedReceiptTokens = new Set();
    fs.mkdirSync(directory, { recursive: true });
    const seen = new Set();
    this.scan((key) => {
      const token = eventToken(this.readRecord(key));
      if (token && (seen.has(token) || this.eventAcknowledged(token))) return;
      if (token) seen.add(token);
      this.count++;
    });
  }

  eventAcknowledged(token) {
    const file = path.join(this.directory, "event-receipts", `${token}.json`);
    let st;
    try {
      st = fs.lstatSync(file);
    } catch {
      return false;
    }
    if (st.isSymbolicLink() || !st.isFile() || st.size > 1024) return false;
    try {
      const receipt = JSON.parse(fs.readFileSync(file, "utf8"));
      if (receipt?.event === token && receipt?.acknowledged === true) return true;
    } catch (error) {
      if (error.code === "ENOENT") return false;
    }
    if (!this.damagedReceiptTokens.has(token)) {
      this.damagedReceiptTokens.add(token);
      this.damagedReceipts++;
    }
    return true;
  }

  acknowledgeEvent(token) {
    const directory = path.join(this.directory, "event-receipts");
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, `${token}.json`);
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify({ event: token, acknowledged: true }), {
        flag: "wx",
        mode: 0o600,
      });
      fs.renameSync(temporary, file);
    } finally {
      try {
        fs.unlinkSync(temporary);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  }

  findSourceEvent(kind, sourceEventId) {
    const token = eventToken({ kind, sourceEventId });
    if (!token) return null;
    if (this.eventAcknowledged(token)) return { acknowledged: true, key: null };
    let key = null;
    this.scan((candidate) => {
      if (key !== null && candidate >= key) return;
      if (eventToken(this.readRecord(candidate)) === token) key = candidate;
    });
    return key ? { key, acknowledged: false } : null;
  }

  scan(visit) {
    const dir = fs.opendirSync(this.directory);
    try {
      let entry;
      while ((entry = dir.readSync())) {
        if (entry.isSymbolicLink && entry.isSymbolicLink()) continue;
        if (!entry.isFile() || !KEY.test(entry.name)) continue;
        visit(entry.name);
      }
    } finally {
      dir.closeSync();
    }
  }

  file(key) {
    if (!KEY.test(key)) throw new Error("Invalid saved readback identity.");
    const resolved = path.resolve(this.directory, key);
    const root = path.resolve(this.directory);
    if (resolved !== root && !resolved.startsWith(root + path.sep))
      throw new Error("Invalid saved readback identity.");
    return resolved;
  }

  save(item) {
    const previous = this.findSourceEvent(item.kind, item.sourceEventId);
    if (previous) return previous.key;
    const key = `${String(item.receivedAt).padStart(13, "0")}-${item.id}.json`;
    const file = this.file(key);
    const body = JSON.stringify(item);
    if (Buffer.byteLength(body) > MAX_ENTRY_BYTES)
      throw new Error("Saved reply exceeds the size limit.");
    const temp = `${file}.tmp`;
    let created = false;
    try {
      const fd = fs.openSync(
        temp,
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
        0o600
      );
      created = true;
      try {
        fs.writeFileSync(fd, body, "utf8");
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(temp, file);
      this.count++;
      return key;
    } catch (error) {
      if (created) {
        try {
          fs.unlinkSync(temp);
        } catch {
          /* Only the temporary file this call created. */
        }
      }
      throw error;
    }
  }

  load(limit, excluded = new Set()) {
    return this.loadPage(limit, excluded).items;
  }

  loadPage(limit, excluded = new Set(), cursor = null) {
    if (cursor != null) {
      if (typeof cursor !== "string" || !KEY.test(cursor))
        throw new Error("Invalid saved readback identity.");
    }
    if (!Number.isSafeInteger(limit) || limit < 1)
      throw new Error("Choose a positive saved-reply page size.");
    const healthyLimit = Math.min(limit, MAX_HEALTHY_PAGE);
    const candidates = [];
    let dropped = false;
    this.scan((key) => {
      if (excluded.has(key)) return;
      if (cursor != null && key <= cursor) return;
      candidates.push(key);
      candidates.sort();
      if (candidates.length > INSPECT_BUDGET) {
        candidates.pop();
        dropped = true;
      }
    });

    const items = [];
    let damagedCount = 0;
    let inspected = 0;
    let lastKey = null;
    for (const key of candidates) {
      if (items.length >= healthyLimit) break;
      inspected++;
      lastKey = key;
      const item = this.readRecord(key);
      if (item) {
        // Old builds may have saved the same source event under several UUIDs.
        // Keep the oldest valid copy visible, across pages and process restarts.
        const previous = this.findSourceEvent(item.kind, item.sourceEventId);
        if (!previous || previous.key === key) items.push(item);
      } else damagedCount++;
    }

    const stoppedEarly =
      items.length >= healthyLimit &&
      lastKey != null &&
      lastKey < candidates[candidates.length - 1];
    const hasMore =
      stoppedEarly || (dropped && lastKey != null && lastKey === candidates[candidates.length - 1]);
    return {
      items,
      nextCursor: hasMore ? lastKey : null,
      damagedCount,
      inspected,
      hasMore,
    };
  }

  readRecord(key) {
    let fd;
    try {
      const file = this.file(key);
      let st;
      try {
        st = fs.lstatSync(file);
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
      if (st.isSymbolicLink() || !st.isFile()) return null;
      fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      const opened = fs.fstatSync(fd);
      if (!opened.isFile() || opened.dev !== st.dev || opened.ino !== st.ino) return null;
      if (!Number.isSafeInteger(opened.size) || opened.size < 0 || opened.size > MAX_ENTRY_BYTES)
        return null;
      const buf = Buffer.alloc(opened.size);
      let offset = 0;
      while (offset < buf.length) {
        const n = fs.readSync(fd, buf, offset, buf.length - offset, offset);
        if (n <= 0) break;
        offset += n;
      }
      if (offset !== buf.length || fs.fstatSync(fd).size !== opened.size) return null;
      const after = fs.lstatSync(file);
      if (after.isSymbolicLink() || after.dev !== opened.dev || after.ino !== opened.ino)
        return null;
      return this.parseRecord(key, buf.toString("utf8"));
    } catch (error) {
      if (error && error.code === "ENOENT") return null;
      if (error && error.message === "Invalid saved readback identity.") throw error;
      return null;
    } finally {
      if (fd != null) {
        try {
          fs.closeSync(fd);
        } catch {
          /* ignore */
        }
      }
    }
  }

  parseRecord(key, raw) {
    let item;
    try {
      item = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const { receivedAt: keyAt, id: keyId } = keyParts(key);
    if (!UUID.test(keyId) || item.id !== keyId || typeof item.id !== "string") return null;
    if (typeof item.text !== "string") return null;
    if (!item.text.trim() || item.text.length > MAX_TEXT) return null;
    if (!Number.isSafeInteger(item.receivedAt) || item.receivedAt < 0 || item.receivedAt !== keyAt)
      return null;
    if (typeof item.kind !== "string" || !KINDS.has(item.kind)) return null;

    let attempt = 1;
    if (Object.prototype.hasOwnProperty.call(item, "attempt") && item.attempt !== undefined) {
      if (
        !Number.isSafeInteger(item.attempt) ||
        item.attempt < 1 ||
        item.attempt >= Number.MAX_SAFE_INTEGER
      )
        return null;
      attempt = item.attempt;
    }

    const project =
      Object.prototype.hasOwnProperty.call(item, "project") && item.project !== undefined
        ? boundedString(item.project, MAX_FIELD)
        : "";
    if (project == null) return null;

    const contactAlias =
      Object.prototype.hasOwnProperty.call(item, "contactAlias") && item.contactAlias !== undefined
        ? boundedString(item.contactAlias, MAX_FIELD)
        : "";
    if (contactAlias == null) return null;

    const contactUserId =
      Object.prototype.hasOwnProperty.call(item, "contactUserId") &&
      item.contactUserId !== undefined
        ? boundedString(item.contactUserId, MAX_CONTACT_USER)
        : "";
    if (contactUserId == null) return null;

    let sessionId;
    if (Object.prototype.hasOwnProperty.call(item, "sessionId") && item.sessionId !== undefined) {
      sessionId = boundedString(item.sessionId, MAX_FIELD);
      if (sessionId == null) return null;
    } else {
      sessionId = item.kind === "discord" ? contactAlias : "unidentified";
    }
    if (!sessionId) {
      if (item.kind === "discord") return null;
      sessionId = "unidentified";
    }
    if (item.kind === "discord" && !contactAlias && !contactUserId) return null;

    const speaker = {};
    if (
      ["speakerRole", "speakerName", "helperSessionId"].some((field) => item[field] !== undefined)
    ) {
      const speakerName = boundedString(item.speakerName, MAX_SPEAKER_NAME);
      const helperSessionId = boundedString(item.helperSessionId, MAX_FIELD);
      if (
        !HELPER_READBACK_KINDS.has(item.kind) ||
        item.speakerRole !== "helper" ||
        !speakerName ||
        !helperSessionId ||
        !boundedString(item.sessionId, MAX_FIELD) ||
        helperSessionId === sessionId
      )
        return null;
      speaker.speakerRole = "helper";
      speaker.speakerName = speakerName;
      speaker.helperSessionId = helperSessionId;
    }

    const expectedConversation = JSON.stringify([item.kind, sessionId]);
    let conversationId = expectedConversation;
    if (
      Object.prototype.hasOwnProperty.call(item, "conversationId") &&
      item.conversationId !== undefined
    ) {
      if (typeof item.conversationId !== "string" || item.conversationId !== expectedConversation)
        return null;
      conversationId = item.conversationId;
    }

    const speakerModel = readbackSpeakerModel(item.kind, item);
    const loaded = {
      id: item.id,
      attempt,
      kind: item.kind,
      text: item.text,
      sessionId,
      conversationId,
      ...speaker,
      ...(speakerModel ? { speakerModel } : {}),
      project,
      contactAlias,
      contactUserId,
      receivedAt: item.receivedAt,
      archiveKey: key,
      ...(TYPED_KINDS.has(item.kind) ? { recovered: item.recovered === true } : {}),
      responseType:
        ["codex", "claude-code"].includes(item.kind) && item.responseType === "acknowledgment"
          ? "acknowledgment"
          : ["orchestrator", "codex", "relay"].includes(item.kind) &&
              ["question", "failure"].includes(item.responseType)
            ? item.responseType
            : "final",
      ...(item.kind === "codex" && item.responseType === "question"
        ? {
            questionPrompt: boundedString(item.questionPrompt, 4096) || "",
            questionCount:
              Number.isSafeInteger(item.questionCount) &&
              item.questionCount > 0 &&
              item.questionCount <= 10
                ? item.questionCount
                : 0,
          }
        : {}),
      ...(boundedString(item.sourceEventId, 256)
        ? { sourceEventId: boundedString(item.sourceEventId, 256) }
        : {}),
    };
    if (
      Object.prototype.hasOwnProperty.call(item, "status") &&
      item.status !== undefined &&
      typeof item.status === "string" &&
      !["read", "skipped"].includes(item.status)
    ) {
      loaded.status = item.status;
    }
    return loaded;
  }

  remove(key) {
    const file = this.file(key);
    const token = eventToken(this.readRecord(key));
    const files = [file];
    if (token) {
      // Receipt before deletion: a crash cannot make an acknowledged event new.
      // Existing archive copies are kept if writing this receipt fails.
      if (!this.eventAcknowledged(token)) {
        this.acknowledgeEvent(token);
        // Count logical unread events, not physical files. A leftover file is
        // already excluded after restart and must not decrement count again.
        this.count = Math.max(0, this.count - 1);
      }
      this.scan((candidate) => {
        if (candidate !== key && eventToken(this.readRecord(candidate)) === token)
          files.push(this.file(candidate));
      });
    }
    let removed = false;
    for (const entry of files) {
      try {
        fs.unlinkSync(entry);
        removed = true;
      } catch (error) {
        // A durable receipt completes read/skip even if Windows temporarily
        // holds the archived file open. Its leftover copy stays ineligible;
        // cleanup can be retried without changing the logical count.
        if (error.code !== "ENOENT" && !token) throw error;
      }
    }
    if (removed && !token) this.count = Math.max(0, this.count - 1);
  }
}

module.exports = { ReadbackArchive, INSPECT_BUDGET, MAX_ENTRY_BYTES, MAX_HEALTHY_PAGE };
