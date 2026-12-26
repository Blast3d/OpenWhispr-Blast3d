const { createHash } = require("node:crypto");
const { createCallGuard } = require("./completionCallGuard");

const MODES = new Set(["off", "call", "message"]);
const MAX_TEXT = 100000;
const GREETING = "Hey Jake, it's Clanker. Your answer is ready. Should I read it?";
const PROJECT_GREETING = "Hey Jake, it's Clanker. Your project's done. Should I read the update?";
const CALL_RETRY_WINDOW_MS = 10 * 60 * 1000;
const SILENT_ROUTES = new Set([
  "return_off",
  "input_muted",
  "return_muted",
  "mixer_stopped",
  "voice_missing",
]);
const MESSAGE_STATUSES = new Set([
  "verified",
  "draft_blocked",
  "identity_unverified",
  "channel_unverified",
  "receipt_unverified",
  "authorization_revoked",
  "unavailable",
]);
const MESSAGE_STAGES = new Set([
  "validate_identity",
  "verify_window",
  "verify_composer",
  "validate_message",
  "verify_sender",
  "verify_channel",
  "check_draft",
  "authorize_prepare_send",
  "focus_composer",
  "focus_edit",
  "verify_foreground",
  "authorize_set_draft",
  "verify_set_draft",
  "set_draft",
  "paste_draft",
  "verify_draft",
  "authorize_submit_message",
  "verify_submit",
  "submit_message",
  "verify_receipt",
]);

// Both greetings ask the same positive question. Only a complete, unambiguous
// reply can opt in to reading private text. Never search dictation for "yes".
const AFFIRMATIONS = ["yes", "yeah", "yep", "sure"];
const READ_PHRASES = [
  "go ahead", "go ahead and read it", "read it", "read it out", "read the result",
  "read the update", "i'm free", "i am free", "i'm available", "i am available",
  "i'm not busy", "i am not busy",
];
const REFUSALS = ["no", "nope", "not now", "not right now", "i'm busy", "i am busy", "busy"];
const MESSAGE_PHRASES = [
  "text me", "text it to me", "send it", "send it to me", "send a message",
  "send the message", "send me a message", "send me the message", "send me a text",
  "message me", "message it to me",
].flatMap((phrase) => [phrase, "just " + phrase, phrase + " instead"]);

function replies(leads, phrases) {
  return new Set([
    ...leads,
    ...phrases,
    ...leads.flatMap((lead) => phrases.map((phrase) => lead + " " + phrase)),
  ]);
}
const READ_REPLIES = replies(AFFIRMATIONS, READ_PHRASES);
const MESSAGE_REPLIES = replies(REFUSALS, MESSAGE_PHRASES);

// Pickup and consent are two separate turns. A greeting can never opt in
// to reading the result. Ignore background sentences that mention "hello".
function pickupHello(text) {
  if (typeof text !== "string" || text.length > 96) return false;
  const phrase = text.toLowerCase().replace(/[\s.,!?:…–—-]+/g, " ").trim();
  return /^(?:hey )?hello(?: hello){0,2}(?: there| clanker| can you hear me| are you there)?$/.test(phrase);
}

function availabilityReply(text) {
  if (typeof text !== "string" || text.length > 80) return null;
  const phrase = text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\bim\b/g, "i'm")
    .replace(/[\s.,!;:\u2026\u2013\u2014-]+/g, " ")
    .trim()
    .replace(/^please /, "")
    .replace(/ (please|thanks|thank you)$/, "");
  if (READ_REPLIES.has(phrase)) return "read";
  if (MESSAGE_REPLIES.has(phrase) || /^(yes|no|nope) (i'm busy|i am busy|not now)$/.test(phrase))
    return "message";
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
    if (event.type === "question" && end < value.length) {
      // Keep each prompt with its choices if it fits in a Discord message.
      // A very long question can instead break between choices or words.
      const chunk = value.slice(offset, end);
      const group = chunk.lastIndexOf("\n\n");
      const line = chunk.lastIndexOf("\n");
      const word = chunk.lastIndexOf(" ");
      if (group > 0) end = offset + group + 2;
      else if (line > 0) end = offset + line + 1;
      else if (word > 0) end = offset + word + 1;
    }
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
    callPollMs = 750,
    callCheckTimeoutMs = 5000,
    onConversation = () => {},
    onDeliveryAttention = () => {},
    checkAudio = () => "unknown",
    // Optional: synthesize the fixed greeting while the phone rings. Prepared
    // speech never plays by itself; the gated greeting request consumes it.
    prepareGreeting = () => {},
    discardGreeting = () => {},
  }) {
    this.save = save;
    this.checkAudio = checkAudio;
    this.prepareGreeting = prepareGreeting;
    this.discardGreeting = discardGreeting;
    this.resolveContact = resolveContact;
    this.transport = transport;
    this.onConversation = onConversation;
    this.onDeliveryAttention = onDeliveryAttention;
    this.speak = speak;
    this.context = context;
    this.now = now;
    this.answerTimeoutMs = answerTimeoutMs;
    this.callPollMs = callPollMs;
    this.callCheckTimeoutMs = callCheckTimeoutMs;
    this.activeCall = null;
    this.startedAt = now();
    this.settings = { mode: "off", contactAlias: "", onlyAway: true, trigger: "turn" };
    this.records = [];
    this.active = null;
    this.activeRecord = null;
    this.greetingAudioRecorded = new WeakSet();
    this.reply = null;
    this.running = null;
    this.stopped = false;
    this.retryEligibleIds = new Set();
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
        .map(
          ({
            id,
            type,
            status,
            reason,
            callStatus,
            callReason,
            callEndStatus,
            callTimeline,
            callAttempt,
            callCompletedAt,
            callRetryCount,
            messageStatus,
            messageStage,
            receiptVerified,
            sentParts,
            createdAt,
          }) => ({
            id,
            type,
            status,
            reason,
            callStatus,
            callReason,
            callEndStatus,
            callAttempt: callAttempt
              ? {
                  started: callAttempt.started === true,
                  ringingObserved: callAttempt.ringingObserved === true,
                  answeredObserved: callAttempt.answeredObserved === true,
                  unknownObserved: callAttempt.unknownObserved !== false,
                }
              : undefined,
            callCompletedAt,
            callRetryCount: callRetryCount || 0,
            callTimeline: Array.isArray(callTimeline)
              ? callTimeline
                  .slice(-32)
                  .map(({ at, phase, status, reason }) => ({ at, phase, status, reason }))
              : undefined,
            messageStatus,
            messageStage,
            receiptVerified,
            sentParts,
            createdAt,
          })
        ),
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

  retryCall(input) {
    const record = this.records.find((entry) => entry.id === input?.id);
    if (!record) return { accepted: false, reason: "notification_not_found" };
    if (this.active || this.running || this.records.some((entry) => entry.status === "pending"))
      return { accepted: false, reason: "delivery_active" };
    if (!this.deliveryAllowed(record, { call: true }))
      return { accepted: false, reason: "call_policy_inactive" };
    const age = this.now() - record.callCompletedAt;
    if (
      !this.retryEligibleIds.has(record.id) ||
      !Number.isFinite(age) ||
      age < 0 ||
      age > CALL_RETRY_WINDOW_MS
    )
      return { accepted: false, reason: "call_retry_stale" };
    if (record.callRetryCount) return { accepted: false, reason: "call_retry_exhausted" };
    const proof = record.callAttempt;
    if (
      record.type !== "result" ||
      record.callStatus !== "unanswered" ||
      proof?.started !== true ||
      proof.ringingObserved !== true ||
      proof.answeredObserved !== false ||
      proof.unknownObserved !== false ||
      record.status !== "messaged" ||
      record.receiptVerified !== true ||
      record.messageStatus !== "verified" ||
      record.sentParts !== messageParts(record).length
    )
      return { accepted: false, reason: "call_retry_unverified" };
    const index = this.records.indexOf(record);
    this.records[index] = {
      ...record,
      status: "pending",
      reason: undefined,
      callRetryCount: 1,
      retryCallOnly: true,
    };
    try {
      // Consume the one extra attempt durably before it can reach the desktop.
      this.persist();
    } catch (error) {
      this.records[index] = record;
      throw error;
    }
    this.drain();
    return { accepted: true, status: "pending", callRetryCount: 1 };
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
    if (status === "greeting" && record.status !== "greeting")
      this.greetingAudioRecorded.delete(record);
    record.status = status;
    if (reason) record.reason = reason;
    if (["calling", "greeting", "awaiting_availability", "speaking", "spoken"].includes(status)) {
      record.callTimeline ||= [];
      record.callTimeline.push({ at: this.now(), phase: status });
      record.callTimeline = record.callTimeline.slice(-32);
    }
    this.persist();
  }

  noteGreetingAudio() {
    let record;
    let previous;
    let appended = false;
    try {
      record = this.activeRecord;
      if (!record || record.status !== "greeting" || this.greetingAudioRecorded.has(record))
        return false;
      previous = record.callTimeline;
      record.callTimeline = [
        ...(Array.isArray(previous) ? previous : []),
        { at: this.now(), phase: "greeting_audio" },
      ].slice(-32);
      appended = true;
      this.persist();
      this.greetingAudioRecorded.add(record);
      return true;
    } catch {
      if (appended) record.callTimeline = previous;
      return false;
    }
  }

  async canSpeakInCall({ verify = true } = {}) {
    const guard = this.activeCall;
    const record = this.activeRecord;
    if (!guard || !record || !this.deliveryAllowed(record, { call: true })) return false;
    const verified = verify ? await guard.check("playback") : !this.active?.signal.aborted;
    return (
      verified &&
      this.activeCall === guard &&
      !this.active?.signal.aborted &&
      this.deliveryAllowed(record, { call: true })
    );
  }

  noteCallObservation(record, phase, state) {
    const status = ["answered", "ringing", "idle", "unanswered", "unavailable"].includes(
      state?.status
    )
      ? state.status
      : "unknown";
    const reason = /^[a-z_]{1,64}$/.test(state?.reason || "") ? state.reason : undefined;
    record.callTimeline ||= [];
    const previous = record.callTimeline.at(-1);
    if (previous?.phase === phase && previous.status === status && previous.reason === reason)
      return;
    record.callTimeline.push({ at: this.now(), phase, status, ...(reason ? { reason } : {}) });
    record.callTimeline = record.callTimeline.slice(-32);
    if (status === "unavailable") {
      record.callStatus = status;
      record.callReason = reason;
    }
    this.persist();
  }

  acceptTranscript(text) {
    const phase = this.activeRecord?.status;
    if (this.finishingCall) return { consumed: true, understood: false };
    if (!["calling", "greeting", "awaiting_availability", "speaking"].includes(phase))
      return { consumed: false };
    const command = String(text || "")
      .toLowerCase()
      .replace(/[.,:!?]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (["clanker busy", "clanker message only", "clanker notifications off"].includes(command)) {
      this.configure({ mode: command === "clanker notifications off" ? "off" : "message" });
      return { consumed: true, understood: true };
    }
    if (phase === "calling" && this.pickup && pickupHello(text)) {
      this.pickup.heard = true;
      return { consumed: true, understood: true };
    }
    const answer = availabilityReply(text);
    const understood = !!answer && !!this.reply && phase === "awaiting_availability";
    if (understood) this.reply(answer);
    // During the availability question, even an unrecognized answer must never
    // be pasted into the selected coding agent or sent as a Discord message.
    return { consumed: true, understood };
  }

  async waitForReply(signal, guard) {
    // Playback has finished. Capture one quick reply while the fresh call check
    // runs, but never act on it until that check succeeds. Leave the full answer
    // window available if the desktop check is slow.
    const { promise, resolve } = Promise.withResolvers();
    const finish = (answer) => {
      if (this.reply !== finish) return;
      this.reply = null;
      resolve(answer);
    };
    const cancel = () => finish("message");
    let timer;
    this.reply = finish;
    signal.addEventListener("abort", cancel, { once: true });
    try {
      if (signal.aborted || !(await guard.check("availability")) || signal.aborted)
        return "message";
      if (this.reply) timer = setTimeout(cancel, this.answerTimeoutMs);
      return await promise;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      cancel();
    }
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
    let conversationOpen = false;
    let ringing = false;
    let callAttempted = false;
    let started = false;
    const ownership = {};
    try {
      if (this.settings.mode === "off" || !this.context()?.away)
        return this.setState(record, "held", "notifications_inactive");
      this.contactFor(record);
      if (this.settings.mode === "call" && record.type === "result" && this.context()?.canSpeak) {
        try {
          callAttempted = true;
          delete record.callEndStatus;
          this.setState(record, "calling");
          // Never announce a completed project for an ordinary final turn.
          // Prepare and play the same fixed text even if settings change mid-call.
          const greeting =
            this.settings.trigger === "project" && !record.automatic ? PROJECT_GREETING : GREETING;
          try {
            this.prepareGreeting(greeting);
          } catch {
            // The greeting is then synthesized when it is spoken.
          }
          // Check the return path before dialing, while the local voice warms up.
          // Unknown hardware is not evidence that the user's route is silent.
          const audio = await this.checkAudio();
          const authorized = () =>
            !controller.signal.aborted && this.deliveryAllowed(record, { call: true });
          let call;
          if (!authorized()) {
            call = { status: "unavailable", reason: "authorization_revoked" };
          } else if (SILENT_ROUTES.has(audio)) {
            call = { status: "unavailable", reason: audio };
          } else {
            call = await this.transport.call(this.contactFor(record), {
              signal: controller.signal,
              ownership,
              heardHello: () => this.pickup?.heard === true && authorized(),
              requireIdle: record.retryCallOnly === true,
              onObservation: (state) => {
                started ||= state.started === true;
                this.noteCallObservation(record, "answer_detection", state);
                if (state.reason === "awaiting_hello" && authorized()) {
                  if (!this.pickup) {
                    this.pickup = { heard: false };
                    ringing = true;
                    this.onConversation({ id: record.id, active: true, listeningForHello: true });
                  }
                  return;
                }
                // Discord can briefly report idle just after it accepted the dial.
                // Only hold passive listening here. Speaking still requires the
                // answered connection and its independent, fresh confirmation.
                if (
                  !ringing &&
                  (state.status === "ringing" ||
                    (state.started === true && ["idle", "unknown"].includes(state.status))) &&
                  authorized()
                ) {
                  ringing = true;
                  this.onConversation({ id: record.id, active: true, ringing: true });
                }
              },
              authorize: authorized,
            });
          }
          started ||= call.attempt?.started === true;
          this.pickup = null;
          // Keep bounded diagnostic codes, not contact details or desktop text.
          record.callStatus = ["answered", "unanswered", "unavailable"].includes(call.status)
            ? call.status
            : "unavailable";
          record.callReason = /^[a-z_]{1,64}$/.test(call.reason || "") ? call.reason : undefined;
          record.callAttempt = {
            started: call.attempt?.started === true,
            ringingObserved: call.attempt?.ringingObserved === true,
            answeredObserved: call.attempt?.answeredObserved === true || call.status === "answered",
            unknownObserved: call.attempt?.unknownObserved !== false,
          };
          record.callCompletedAt = this.now();
          if (!record.retryCallOnly && record.callStatus === "unanswered")
            this.retryEligibleIds.add(record.id);
          this.persist();
          if (
            call.status === "answered" &&
            !controller.signal.aborted &&
            this.deliveryAllowed(record, { call: true })
          ) {
            const guard = createCallGuard({
              token: call.token,
              signal: controller.signal,
              intervalMs: this.callPollMs,
              timeoutMs: this.callCheckTimeoutMs,
              verify: async () => {
                const allowed = () =>
                  !controller.signal.aborted && this.deliveryAllowed(record, { call: true });
                if (!allowed()) return { reason: "authorization_revoked" };
                if (typeof this.transport.verifyCall !== "function")
                  return { reason: "call_check_unavailable" };
                const state = await this.transport.verifyCall(this.contactFor(record), {
                  token: call.token,
                  signal: controller.signal,
                  authorize: allowed,
                });
                return allowed() ? state : { reason: "authorization_revoked" };
              },
              onObservation: (phase, state) => this.noteCallObservation(record, phase, state),
              onLost: () => controller.abort(),
            });
            this.activeCall = guard;
            try {
              if (await guard.check("confirm_answer")) {
                conversationOpen = true;
                this.onConversation({ id: record.id, active: true });
                guard.start();
                this.setState(record, "greeting");
                const greeted = await this.speak(greeting, {
                  signal: controller.signal,
                  phase: "greeting",
                });
                if (greeted === true && !controller.signal.aborted) {
                  this.setState(record, "awaiting_availability");
                  const answer = await this.waitForReply(controller.signal, guard);
                  if (
                    answer === "read" &&
                    !controller.signal.aborted &&
                    this.deliveryAllowed(record, { call: true }) &&
                    (await guard.check("result"))
                  ) {
                    this.setState(record, "speaking");
                    if (
                      (await this.speak(record.text, {
                        signal: controller.signal,
                        phase: "result",
                      })) &&
                      !controller.signal.aborted &&
                      (await guard.check("complete"))
                    )
                      return this.setState(record, "spoken");
                  }
                }
              }
            } finally {
              guard.stop();
              if (this.activeCall === guard) this.activeCall = null;
            }
          }
        } catch {
          // A call or speech failure still takes the full-text message route.
          // The contact and active policy are checked again before any send.
        } finally {
          this.pickup = null;
          this.finishingCall = started;
          if (ringing && !conversationOpen && !this.transport.finishCall) {
            this.onConversation({ id: record.id, active: false });
            ringing = false;
          }
          try { this.discardGreeting(); } catch { /* best effort */ }
        }
      }
      if (this.stopped || this.settings.mode === "off" || !this.context()?.away)
        return this.setState(record, "held", "notifications_inactive");
      // This explicit retry already has a complete verified DM. Never replay it.
      if (record.retryCallOnly) return this.setState(record, "messaged");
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
        record.receiptVerified = result?.success === true && result?.receiptVerified === true;
        record.messageStatus = MESSAGE_STATUSES.has(result?.messageStatus)
          ? result.messageStatus
          : record.receiptVerified
            ? "verified"
            : result?.success || result?.uncertain
              ? "receipt_unverified"
              : "unavailable";
        record.messageStage = MESSAGE_STAGES.has(result?.messageStage)
          ? result.messageStage
          : undefined;
        this.persist();
        if (!record.receiptVerified) {
          const reason =
            result?.reason === "authorization_revoked"
              ? "notifications_inactive"
              : record.messageStatus === "draft_blocked"
                ? "composer_contains_draft"
                : record.messageStatus === "identity_unverified"
                  ? "sender_not_verified"
                  : record.messageStatus === "channel_unverified"
                    ? "channel_not_verified"
                    : "message_not_verified";
          this.setState(
            record,
            result?.uncertain || result?.success === true
              ? "uncertain"
              : record.sentParts > 0
                ? "partial"
                : result?.reason === "authorization_revoked"
                  ? "held"
                  : "failed",
            reason
          );
          this.onDeliveryAttention({
            reason,
            messageStatus: record.messageStatus,
            sentParts: record.sentParts,
          });
          return;
        }
        record.sentParts = index + 1;
        this.setState(record, "sent_part");
      }
      this.setState(record, "messaged");
    } finally {
      // Run after playback completion or the DM attempt. Closing a call can
      // never undo a confirmed receipt, trigger another message or redial.
      if (started && this.transport.finishCall) {
        record.callEndStatus = "unverified";
        try {
          const outcome = await this.transport.finishCall(this.contactFor(record), {
            ownership,
            authorize: () => this.activeRecord === record && this.deliveryAllowed(record),
          });
          if (["disconnected", "already_ended", "blocked"].includes(outcome))
            record.callEndStatus = outcome;
        } catch {
          // Do not repeat a potentially successful disconnect.
        }
        try { this.persist(); } catch { /* delivery itself was already saved */ }
      }
      if (callAttempted) {
        try { this.transport.endCall?.(); } catch { /* release only */ }
      }
      this.finishingCall = false;
      if (conversationOpen || ringing) this.onConversation({ id: record.id, active: false });
      this.active = null;
      this.activeRecord = null;
    }
  }

  stop() {
    this.stopped = true;
    this.active?.abort();
  }
}

module.exports = {
  CompletionNotifications,
  pickupHello,
  availabilityReply,
  messageParts,
  GREETING,
  PROJECT_GREETING,
  MAX_TEXT,
  MESSAGE_STAGES,
};
