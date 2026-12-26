const { isAstraModel } = require("./astraModels");
const { EventEmitter } = require("node:events");
const { randomUUID } = require("node:crypto");
const { HELPER_READBACK_KINDS, boundReadbackText } = require("./readbackText");
const { ReadbackBookmark } = require("./readbackNavigation");

const RESPONSE_CHANNELS = {
  "codex-response-ready": "codex",
  "claude-code-response-ready": "claude-code",
  "cursor-response-ready": "cursor",
  "antigravity-response-ready": "antigravity",
  "hermes-response-ready": "hermes",
  "orchestrator-response-ready": "orchestrator",
  "relay-response-ready": "relay",
  "discord-response-ready": "discord",
};
// Mailbox-backed targets: replies are saved before acknowledgment and carry a type.
const DURABLE_KINDS = new Set(["orchestrator", "relay"]);
const active = (item) => ["pending", "queued", "reading"].includes(item.status);
const clean = (value, max = 512) => (typeof value === "string" ? value.trim().slice(0, max) : "");

function helperMetadata(kind, payload) {
  const fields = ["speakerRole", "speakerName", "helperSessionId"];
  if (!fields.some((field) => payload[field] !== undefined)) return {};
  const boundedIdentity = (value, max) =>
    typeof value === "string" && value.length <= max && value.trim();
  if (
    !HELPER_READBACK_KINDS.has(kind) ||
    payload.speakerRole !== "helper" ||
    !boundedIdentity(payload.speakerName, 80) ||
    !boundedIdentity(payload.helperSessionId, 512) ||
    !boundedIdentity(payload.sessionId, 512) ||
    payload.helperSessionId.trim() === payload.sessionId.trim()
  )
    return null;
  return {
    speakerRole: "helper",
    speakerName: payload.speakerName.trim(),
    helperSessionId: payload.helperSessionId.trim(),
  };
}

function readbackSpeakerModel(kind, payload) {
  if (
    kind !== "codex" ||
    payload.speakerRole === "helper" ||
    payload.remoteDelivery === true ||
    payload.recovered === true ||
    (payload.responseType !== undefined && payload.responseType !== "final")
  ) {
    return undefined;
  }
  const { speakerModel } = payload;
  return isAstraModel(speakerModel) ? speakerModel : undefined;
}

class HandsFreeSession extends EventEmitter {
  constructor({ maxActive = 500, archive = null } = {}) {
    super();
    this.items = [];
    this.conversations = new Map();
    this.selectedConversation = "all";
    this.readingRef = null;
    this.bookmarks = new WeakMap();
    this.processing = { stage: "idle", timings: {}, lastTimings: {} };
    this.version = 0;
    this.maxActive = maxActive;
    this.archive = archive;
    this.archiveError = "";
    this.archiveCursor = null;
    this.archiveDamagedCount = 0;
  }

  changed() {
    let excess = this.items.filter((entry) => !active(entry)).length - 100;
    this.items = this.items.filter((entry) => active(entry) || excess-- <= 0);
    const retained = new Set(this.items.map((entry) => entry.conversationId));
    retained.add(this.selectedConversation);
    for (const id of this.conversations.keys())
      if (!retained.has(id)) this.conversations.delete(id);
    this.version++;
    this.emit("changed");
  }

  snapshot() {
    const bookmark = this.navigationTarget();
    return structuredClone({
      version: this.version,
      ...(bookmark
        ? { navigation: { ...this.readingRef, resume: bookmark.cursor < bookmark.body.length } }
        : {}),
      items: this.items,
      conversations: [...this.conversations.values()],
      selectedConversation: this.selectedConversation,
      pipeline: this.processing,
      archive: {
        pending: Math.max(
          0,
          (this.archive?.count || 0) - this.items.filter((item) => item.archiveKey).length
        ),
        error: this.archiveError,
        warning: this.archiveDamagedCount
          ? `${this.archiveDamagedCount} saved ${this.archiveDamagedCount === 1 ? "reply could" : "replies could"} not be opened. No saved files were changed.${this.archiveCursor ? " Continue loading to check the remaining replies." : ""}`
          : "",
        hasMore: this.archiveCursor !== null,
        activeLimit: this.maxActive,
      },
    });
  }

  markCodexQuestionAnswered(sessionId, { id, prompt }) {
    const item = this.items.find((entry) =>
      entry.kind === "codex" && entry.responseType === "question" &&
      entry.sessionId === sessionId && entry.sourceEventId === `codex-question:${sessionId}:${id}` &&
      entry.questionCount === 1 && entry.questionPrompt === prompt
    );
    if (item) item.questionAnswered = true;
  }

  receive(kind, payload = {}) {
    let text = boundReadbackText(payload.text);
    if (!Object.values(RESPONSE_CHANNELS).includes(kind) || !text) return null;
    if (
      ["codex", "orchestrator", "relay"].includes(kind) &&
      payload.responseType === "question" &&
      !text.startsWith("Question for you. Please answer.")
    )
      text = boundReadbackText(`Question for you. Please answer. ${text}`);
    const sourceEventId = clean(payload.sourceEventId, 256);
    if (
      sourceEventId &&
      this.items.some((item) => item.kind === kind && item.sourceEventId === sourceEventId)
    )
      return null;
    const speaker = helperMetadata(kind, payload);
    // Never turn a malformed helper summary into an ordinary lead reply.
    if (!speaker) return null;
    const speakerModel = readbackSpeakerModel(kind, payload);
    const sessionId =
      clean(payload.sessionId) ||
      (kind === "discord" ? clean(payload.contactAlias) : "unidentified");
    const conversationId = JSON.stringify([kind, sessionId]);
    this.conversations.set(conversationId, {
      id: conversationId,
      kind,
      sessionId,
      project: clean(payload.project),
    });
    const item = {
      id: randomUUID(),
      attempt: 1,
      kind,
      text,
      sourceEventId,
      ...(kind === "codex" && payload.responseType === "question"
        ? {
            questionPrompt: clean(payload.questionPrompt, 4096),
            questionCount:
              Number.isSafeInteger(payload.questionCount) &&
              payload.questionCount > 0 &&
              payload.questionCount <= 10
                ? payload.questionCount
                : 0,
          }
        : {}),
      // Restart recovery belongs in the inbox, not automatic speech. Preserve
      // this through normalization; explicit replay uses its own dispatch path.
      ...(DURABLE_KINDS.has(kind) || payload.recovered === true
        ? { recovered: payload.recovered === true }
        : {}),
      ...(payload.remoteDelivery === true ? { remoteDelivery: true } : {}),
      responseType:
        ["codex", "claude-code"].includes(kind) && payload.responseType === "acknowledgment"
          ? "acknowledgment"
          : ["orchestrator", "codex", "relay"].includes(kind) &&
              ["question", "failure"].includes(payload.responseType)
            ? payload.responseType
            : "final",
      sessionId,
      conversationId,
      ...speaker,
      ...(speakerModel ? { speakerModel } : {}),
      project: clean(payload.project),
      contactAlias: clean(payload.contactAlias),
      contactUserId: clean(payload.contactUserId, 20),
      receivedAt: Date.now(),
      status:
        kind !== "discord" &&
        this.selectedConversation !== "all" &&
        conversationId !== this.selectedConversation
          ? "filtered"
          : "pending",
    };
    if (DURABLE_KINDS.has(kind)) {
      try {
        if (!this.archive) throw new Error("Local readback storage is unavailable.");
        if (sourceEventId && this.archive.findSourceEvent?.(kind, sourceEventId)) return null;
        // Commit before acknowledging the gateway or mailbox event. A reply survives
        // an app restart until the user reads or deliberately skips it.
        item.archiveKey = this.archive.save(item);
      } catch (error) {
        this.archiveError = `${kind === "relay" ? "A Cogo" : "An Orchestrator"} reply could not be saved. Check local readback storage.`;
        this.changed();
        throw error;
      }
    }
    // While the mic is busy, keep only the latest automatic update. The
    // renderer rechecks canRead before playback. Never interrupt active speech,
    // discard an explicit replay, or let a helper retire its lead's update.
    if (
      ["codex", "claude-code"].includes(kind) &&
      sessionId !== "unidentified" &&
      !item.speakerRole && !item.recovered && !item.remoteDelivery &&
      item.status === "pending"
    ) {
      for (const prior of this.items) {
        if (
          prior.conversationId === conversationId &&
          prior.responseType === "acknowledgment" &&
          prior.attempt === 1 &&
          !prior.speakerRole && !prior.recovered && !prior.remoteDelivery &&
          ["pending", "queued"].includes(prior.status)
        ) prior.status = "skipped";
      }
    }
    if (active(item) && this.items.filter(active).length >= this.maxActive) {
      try {
        if (!this.archive) throw new Error("Local readback storage is unavailable.");
        if (!item.archiveKey) this.archive.save(item);
        this.changed();
        return { ...item, status: "saved" };
      } catch {
        this.archiveError =
          "A reply could not be saved because local storage is unavailable. Read it in the source app; existing saved replies are preserved.";
        this.changed();
        return null;
      }
    }
    // Only replies received live can acquire a playback bookmark. An archive
    // import, contact, question or remote delivery must never become a target.
    if (
      kind !== "discord" &&
      sessionId !== "unidentified" &&
      !item.remoteDelivery &&
      !item.recovered &&
      !payload.questionPrompt &&
      (payload.responseType === undefined || payload.responseType === "final") &&
      item.responseType === "final"
    ) this.bookmarks.set(item, null);
    this.items.push(item);
    this.changed();
    return { ...item };
  }

  find(ref) {
    return this.items.find((item) => item.id === ref?.id && item.attempt === ref?.attempt);
  }

  // The dictation window marks a reply "reading" just before asking for its
  // speech, so the latest such reply, if its text matches, is the one playing.
  readingSpeaker(text) {
    const item = this.readingRef && this.find(this.readingRef);
    if (item?.status !== "reading" || (this.bookmarks.get(item)?.text ?? item.text) !== text)
      return null;
    const speakerModel = readbackSpeakerModel(item.kind, item);
    return {
      kind: item.kind,
      speakerRole: item.speakerRole || "main",
      ...(speakerModel ? { speakerModel } : {}),
    };
  }

  canRead(ref) {
    const item = this.find(ref);
    return (
      !!item &&
      active(item) &&
      (item.kind === "discord" ||
        this.selectedConversation === "all" ||
        item.conversationId === this.selectedConversation)
    );
  }

  ack(ref, status) {
    const item = this.find(ref);
    if (
      !item ||
      !active(item) ||
      !["pending", "queued", "reading", "read", "skipped", "error"].includes(status)
    )
      return;
    item.status = status;
    if (status === "reading") {
      this.readingRef = { id: item.id, attempt: item.attempt };
      if (this.bookmarks.get(item) === null)
        this.bookmarks.set(item, new ReadbackBookmark(item.text));
    } else this.bookmarks.get(item)?.pause(status === "read");
    if (["read", "skipped"].includes(status)) this.releaseSaved(item);
    this.changed();
  }

  skip(id) {
    const item = this.items.find((entry) => entry.id === id);
    if (!item) throw new Error("Message is no longer in this session.");
    const ref = { ...item };
    this.bookmarks.get(item)?.pause(false);
    item.status = "skipped";
    this.releaseSaved(item);
    this.changed();
    this.emit("cancel", ref);
  }

  stop({ preserveSaved = false } = {}) {
    if (preserveSaved) {
      // A restored renderer must be able to load durable replies from the start.
      this.archiveCursor = null;
      this.archiveDamagedCount = 0;
      this.readingRef = null;
    }
    for (const item of this.items.filter(active)) {
      if (preserveSaved && item.archiveKey) {
        this.items = this.items.filter((entry) => entry !== item);
        this.emit("cancel", item);
      } else this.skip(item.id);
    }
    this.changed();
  }

  progressListener(ref) {
    const item = this.find(ref);
    const bookmark = this.bookmarks.get(item);
    if (!bookmark) return undefined;
    return (event) => {
      if (this.readingRef === ref && item.status === "reading" && item.attempt === ref.attempt)
        bookmark.progress(event);
    };
  }

  navigationTarget() {
    const item = this.find(this.readingRef);
    if (
      !item ||
      !["read", "skipped", "error", "pending"].includes(item.status) ||
      (this.selectedConversation !== "all" && item.conversationId !== this.selectedConversation)
    ) return null;
    const bookmark = this.bookmarks.get(item);
    return bookmark?.body ? bookmark : null;
  }

  navigate(mode, source = this.readingRef) {
    const bookmark = this.navigationTarget();
    if (!bookmark || !source || source.id !== this.readingRef.id ||
        source.attempt !== this.readingRef.attempt)
      throw new Error("Interrupt the current agent reply or replay it first.");
    return this.replay(source.id, bookmark.navigate(mode));
  }

  replay(id, bookmark = null) {
    const item = this.items.find((entry) => entry.id === id);
    if (!item) throw new Error("Message is no longer in this session.");
    if (["queued", "reading"].includes(item.status))
      throw new Error("This message is already queued or reading.");
    if (!active(item) && this.items.filter(active).length >= this.maxActive)
      throw new Error("Read or skip pending replies before adding another replay.");
    if (
      item.kind !== "discord" &&
      this.selectedConversation !== "all" &&
      item.conversationId !== this.selectedConversation
    )
      throw new Error("Select this conversation before replaying.");
    item.attempt++;
    item.status = "pending";
    if (this.bookmarks.has(item)) this.bookmarks.set(item, bookmark);
    this.changed();
    const request = { ...item, text: bookmark?.text ?? item.text };
    this.emit("dispatch", request);
    return { ...request };
  }

  releaseSaved(item) {
    if (!item.archiveKey) return;
    try {
      this.archive.remove(item.archiveKey);
      delete item.archiveKey;
    } catch {
      this.archiveError =
        "A completed reply could not be removed from local storage. Its saved copy is still available.";
    }
  }

  loadSaved() {
    if (!this.archive) throw new Error("Local readback storage is unavailable.");
    const room = Math.min(50, this.maxActive - this.items.filter(active).length);
    if (room <= 0) throw new Error("Read or skip pending replies before loading saved replies.");
    const excluded = new Set(this.items.map((item) => item.archiveKey).filter(Boolean));
    let saved;
    if (typeof this.archive.loadPage === "function") {
      // Only a successful explicit page advances recovery. A storage failure
      // leaves the previous cursor and warning available for another attempt.
      const page = this.archive.loadPage(room, excluded, this.archiveCursor);
      this.archiveDamagedCount =
        (this.archiveCursor === null ? 0 : this.archiveDamagedCount) + page.damagedCount;
      this.archiveCursor = page.hasMore ? page.nextCursor : null;
      saved = page.items;
    } else {
      // Keep existing in-memory archive adapters compatible.
      saved = this.archive.load(room, excluded);
      this.archiveCursor = null;
      this.archiveDamagedCount = 0;
    }
    for (const item of saved) {
      if (
        item.sourceEventId &&
        this.items.some(
          (existing) => existing.kind === item.kind && existing.sourceEventId === item.sourceEventId
        )
      )
        continue;
      item.status = "pending";
      item.attempt++;
      this.items.push(item);
      this.conversations.set(item.conversationId, {
        id: item.conversationId,
        kind: item.kind,
        sessionId: item.sessionId,
        project: item.project || "",
      });
    }
    this.changed(); // Loading never dispatches speech, even after a restart.
  }

  selectConversation(id) {
    if (
      id !== "all" &&
      (!this.conversations.has(id) || this.conversations.get(id).kind === "discord")
    ) {
      throw new Error("Choose an available agent conversation.");
    }
    this.selectedConversation = id;
    for (const item of this.items.filter(active)) {
      if (item.kind !== "discord" && id !== "all" && item.conversationId !== id) {
        const ref = { ...item };
        item.status = "filtered";
        this.emit("cancel", ref);
      }
    }
    this.changed();
  }

  pipeline(update = {}) {
    if (!update || typeof update !== "object") return;
    const previous = JSON.stringify(this.processing);
    if (
      !["idle", "listening", "transcribing", "cleaning", "sending", "error", "paused"].includes(
        update.stage
      )
    )
      return;
    if (update.stage === "listening" && this.processing.stage !== "listening")
      this.processing.timings = {};
    this.processing.stage = update.stage;
    const budget = update.captureBudget;
    if (
      update.stage === "listening" &&
      Number.isFinite(budget?.remainingMs) &&
      budget.remainingMs >= 0 &&
      budget.remainingMs <= 30 * 60 * 1000 &&
      Number.isFinite(budget?.remainingBytes) &&
      budget.remainingBytes >= 0 &&
      budget.remainingBytes <= 64 * 1024 * 1024
    ) {
      this.processing.captureBudget = {
        remainingMs: budget.remainingMs,
        remainingBytes: budget.remainingBytes,
      };
    } else {
      delete this.processing.captureBudget;
    }
    for (const key of ["transcription", "cleanup", "send"]) {
      const value = update.timings?.[key];
      if (Number.isFinite(value) && value >= 0) this.processing.timings[key] = value;
    }
    if (["idle", "error"].includes(update.stage) && Object.keys(this.processing.timings).length) {
      this.processing.lastTimings = { ...this.processing.timings };
    }
    if (JSON.stringify(this.processing) !== previous) this.changed();
  }
}

module.exports = {
  HandsFreeSession,
  handsFreeSession: new HandsFreeSession(),
  RESPONSE_CHANNELS,
  readbackSpeakerModel,
};
