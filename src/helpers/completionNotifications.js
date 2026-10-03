const { createHash } = require("node:crypto");

const MODES = new Set(["off", "call", "message"]);
const MAX_TEXT = 100000;
const GREETING = "Hey, are you busy?";

function availabilityReply(text) {
  const value = String(text || "")
    .toLowerCase()
    .replace(/[.,!?'\u2018\u2019]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (
    /^(yes|yeah|yep|yes im busy|im busy|i am busy|busy|message me|send (me )?(a |the )?message|text me)$/.test(
      value
    )
  )
    return "message";
  if (
    /^(no|nope|no im not busy|no go ahead|no read it|no im free|im not busy|i am not busy|not busy|im free|i am free|go ahead|go ahead and read it|read it|read the result|im available|i am available)$/.test(
      value
    )
  )
    return "read";
  return null;
}

function messageParts(event, limit = 1800) {
  if (!Number.isInteger(limit) || limit < 2 || limit > 1900)
    throw new Error("Invalid message part limit");
  const heading = `${event.type === "question" ? "Question" : "Result"}${event.project ? ` - ${event.project}` : ""}`;
  const value = event.text;
  const bodyLimit = limit - heading.length - 32;
  if (bodyLimit < 2) throw new Error("Message part limit is too small for its heading");
  const parts = [];
  for (let offset = 0; offset < value.length;) {
    let end = Math.min(offset + bodyLimit, value.length);
    if (end < value.length && /[\uD800-\uDBFF]/.test(value[end - 1])) end--;
    parts.push(value.slice(offset, end));
    offset = end;
  }
  return parts.map(
    (body, index) =>
      `${heading}${parts.length > 1 ? ` (${index + 1}/${parts.length})` : ""}\n${body}`
  );
}

// Delivery effects are injected. The ledger is written BEFORE each external
// action, so an uncertain send or restart cannot silently repeat that action.
class CompletionNotifications {
  constructor({
    load,
    save,
    resolveContact,
    transport,
    speak,
    context,
    now = Date.now,
    answerTimeoutMs = 20000,
  }) {
    this.save = save;
    this.resolveContact = resolveContact;
    this.transport = transport;
    this.speak = speak;
    this.context = context;
    this.now = now;
    this.answerTimeoutMs = answerTimeoutMs;
    this.startedAt = now();
    this.settings = { mode: "off", contactAlias: "", onlyAway: true, trigger: "turn" };
    this.records = [];
    this.active = null;
    this.activeRecord = null;
    this.reply = null;
    this.running = null;
    this.stopped = false;
    const saved = load();
    if (saved) {
      if (saved.version !== 1 || !Array.isArray(saved.records) || !MODES.has(saved.settings?.mode))
        throw new Error("Invalid notification store");
      this.settings = { ...this.settings, ...saved.settings };
      this.records = saved.records;
      for (const record of this.records) {
        if (
          !["spoken", "messaged", "held", "uncertain", "failed", "partial"].includes(record.status)
        ) {
          record.status = "held";
          record.reason = "restart_review_required";
        }
      }
      this.persist();
    }
  }

  persist() {
    this.save({ version: 1, settings: this.settings, records: this.records });
  }

  configure(input) {
    if (!input || !MODES.has(input.mode)) throw new Error("Mode must be off, call or message");
    const trigger = input.trigger ?? this.settings.trigger;
    if (!["turn", "project"].includes(trigger)) throw new Error("Trigger must be turn or project");
    let alias = input.contactAlias ?? this.settings.contactAlias;
    if (typeof alias !== "string" || alias.length > 64) throw new Error("Invalid contact alias");
    if (input.mode !== "off") {
      const contact = this.resolveContact(alias);
      if (!contact?.success || !contact.channelId)
        throw new Error("An approved contact with a Discord DM channel ID is required");
      alias = contact.alias;
    }
    const previous = this.settings;
    this.settings = { mode: input.mode, contactAlias: alias, onlyAway: true, trigger };
    try {
      this.persist();
    } catch (error) {
      this.settings = previous;
      throw error;
    }
    if (this.active && (input.mode !== "call" || previous.contactAlias !== alias))
      this.active.abort();
    return this.status();
  }

  status() {
    return {
      settings: { ...this.settings },
      awaitingAvailability: !!this.reply,
      deliveries: this.records
        .slice(-30)
        .map(({ id, type, status, reason, callStatus, callReason, sentParts, createdAt }) => ({
          id,
          type,
          status,
          reason,
          callStatus,
          callReason,
          sentParts,
          createdAt,
        })),
    };
  }

  submit(input, { automatic = false } = {}) {
    if (this.stopped || this.settings.mode === "off" || !this.context()?.away)
      return { accepted: false, reason: "inactive" };
    if (input?.recovered || input?.speakerRole === "helper")
      return { accepted: false, reason: "historical_or_helper" };
    const type = input?.type || "result";
    if (!["result", "question"].includes(type)) throw new Error("Invalid notification type");
    if (typeof input.text !== "string" || !input.text.trim() || input.text.length > MAX_TEXT)
      throw new Error("Notification text must contain 1 to 100000 characters");
    if (typeof input.id !== "string" || !input.id.trim() || input.id.length > 512)
      throw new Error("A stable notification ID is required");
    const project =
      typeof input.project === "string" ? input.project.replace(/[\r\n]/g, " ").slice(0, 160) : "";
    const digest = createHash("sha256")
      .update(JSON.stringify([type, input.text, project]))
      .digest("hex");
    const existing = this.records.find((record) => record.id === input.id);
    if (existing) {
      if (existing.digest !== digest)
        throw new Error("Notification ID already belongs to different content");
      return { accepted: true, duplicate: true, status: existing.status };
    }
    if (this.records.length >= 1000)
      throw new Error("Notification ledger is full; review it before clearing delivery history");
    const contact = this.resolveContact(this.settings.contactAlias);
    if (!contact?.success || !contact.channelId)
      throw new Error("Approved notification contact is unavailable");
    const record = {
      id: input.id,
      digest,
      type,
      text: input.text,
      project,
      createdAt: this.now(),
      status: "pending",
      sentParts: 0,
      alias: contact.alias,
      userId: contact.userId,
      channelId: contact.channelId,
      automatic,
    };
    this.records.push(record);
    try {
      this.persist();
    } catch (error) {
      this.records.pop();
      throw error;
    }
    // A returned acceptance means durable local admission, not delivery.
    this.drain();
    return { accepted: true, status: "pending" };
  }

  contactFor(record) {
    const contact = this.resolveContact(record.alias);
    if (
      !contact?.success ||
      contact.userId !== record.userId ||
      contact.channelId !== record.channelId ||
      this.settings.contactAlias !== record.alias
    )
      throw new Error("Approved notification identity changed");
    return contact;
  }

  deliveryAllowed(record, { call = false } = {}) {
    if (this.stopped || this.settings.mode === "off" || !this.context()?.away) return false;
    if (call && (this.settings.mode !== "call" || !this.context()?.canSpeak)) return false;
    try {
      this.contactFor(record);
      return true;
    } catch {
      return false;
    }
  }

  setState(record, status, reason) {
    record.status = status;
    if (reason) record.reason = reason;
    this.persist();
  }

  acceptTranscript(text) {
    const phase = this.activeRecord?.status;
    if (!this.reply && !["calling", "greeting", "speaking"].includes(phase))
      return { consumed: false };
    const command = String(text || "")
      .toLowerCase()
      .replace(/[.,:!?]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (["command busy", "command message only", "command notifications off"].includes(command)) {
      this.configure({ mode: command === "command notifications off" ? "off" : "message" });
      return { consumed: true, understood: true };
    }
    const answer = availabilityReply(text);
    if (answer && this.reply) this.reply(answer);
    // During the availability question, even an unrecognized answer must never
    // be pasted into the selected coding agent or sent as a Discord message.
    return { consumed: true, understood: !!answer && phase === "awaiting_availability" };
  }

  waitForReply(signal) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (answer) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        this.reply = null;
        resolve(answer);
      };
      const cancel = () => finish("message");
      const timer = setTimeout(() => finish("message"), this.answerTimeoutMs);
      this.reply = finish;
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
    });
  }

  drain() {
    if (this.running || this.stopped) return;
    this.running = Promise.resolve()
      .then(async () => {
        let record;
        while (
          !this.stopped &&
          (record = this.records.find((entry) => entry.status === "pending"))
        ) {
          try {
            await this.deliver(record);
          } catch {
            // Never include arbitrary adapter errors, contact IDs or output text
            // in logs/status; evidence remains in the private local ledger.
            record.status =
              record.status === "sending"
                ? "uncertain"
                : record.sentParts > 0
                  ? "partial"
                  : "failed";
            record.reason = "delivery_needs_review";
            try {
              this.persist();
            } catch {
              this.stopped = true;
            }
          }
        }
      })
      .finally(() => {
        this.running = null;
        // A submit can arrive after the loop exits but before this finalizer.
        // Only new pending work is admitted; terminal/uncertain effects never retry.
        if (!this.stopped && this.records.some((record) => record.status === "pending"))
          this.drain();
      });
  }

  async deliver(record) {
    const controller = new AbortController();
    this.active = controller;
    this.activeRecord = record;
    try {
      if (this.settings.mode === "off" || !this.context()?.away)
        return this.setState(record, "held", "notifications_inactive");
      this.contactFor(record);
      if (this.settings.mode === "call" && record.type === "result" && this.context()?.canSpeak) {
        try {
          this.setState(record, "calling");
          const call = await this.transport.call(this.contactFor(record), {
            signal: controller.signal,
            authorize: () =>
              !controller.signal.aborted && this.deliveryAllowed(record, { call: true }),
          });
          // Keep bounded diagnostic codes, not contact details or desktop text.
          record.callStatus = ["answered", "unanswered", "unavailable"].includes(call.status)
            ? call.status
            : "unavailable";
          record.callReason = /^[a-z_]{1,64}$/.test(call.reason || "") ? call.reason : undefined;
          this.persist();
          if (
            call.status === "answered" &&
            !controller.signal.aborted &&
            this.deliveryAllowed(record, { call: true })
          ) {
            this.setState(record, "greeting");
            const greeted = await this.speak(GREETING, { signal: controller.signal });
            if (greeted && !controller.signal.aborted) {
              this.setState(record, "awaiting_availability");
              const answer = await this.waitForReply(controller.signal);
              if (
                answer === "read" &&
                !controller.signal.aborted &&
                this.deliveryAllowed(record, { call: true })
              ) {
                this.contactFor(record);
                this.setState(record, "speaking");
                if (await this.speak(record.text, { signal: controller.signal }))
                  return this.setState(record, "spoken");
              }
            }
          }
          // Answered calls belong to the user. No disconnect occurs here,
          // including busy replies, timeouts, speech failure or mode changes.
        } catch {
          // A call or speech failure still takes the full-text message route.
          // The contact and active policy are checked again before any send.
        }
      }
      if (this.stopped || this.settings.mode === "off" || !this.context()?.away)
        return this.setState(record, "held", "notifications_inactive");
      const parts = messageParts(record);
      for (let index = record.sentParts; index < parts.length; index++) {
        if (this.stopped || this.settings.mode === "off" || !this.context()?.away)
          return this.setState(
            record,
            record.sentParts > 0 ? "partial" : "held",
            "notifications_inactive"
          );
        const contact = this.contactFor(record);
        this.setState(record, "sending");
        const result = await this.transport.send(contact, parts[index], {
          // A call abort also means "Busy: send me a message", so sending is
          // authorized by fresh message policy, not the call's abort signal.
          authorize: () => this.deliveryAllowed(record),
        });
        if (result?.success !== true)
          return this.setState(
            record,
            result?.uncertain
              ? "uncertain"
              : record.sentParts > 0
                ? "partial"
                : result?.reason === "authorization_revoked"
                  ? "held"
                  : "failed",
            result?.reason === "authorization_revoked"
              ? "notifications_inactive"
              : "message_not_verified"
          );
        record.sentParts = index + 1;
        this.setState(record, "sent_part");
      }
      this.setState(record, "messaged");
    } finally {
      this.active = null;
      this.activeRecord = null;
    }
  }

  stop() {
    this.stopped = true;
    this.active?.abort();
  }
}

module.exports = { CompletionNotifications, availabilityReply, messageParts, GREETING, MAX_TEXT };
