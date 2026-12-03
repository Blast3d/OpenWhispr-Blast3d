const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { CompletionNotifications } = require("./completionNotifications");
const { createDiscordNotificationTransport } = require("./discordNotificationTransport");
const { resolveApprovedContact } = require("./approvedContacts");
const { toSpokenText } = require("./speechTextSanitizer");
const { setCompletionNotificationObserver } = require("./windowBroadcast");

function createStore(file) {
  return {
    load() {
      try {
        const stat = fs.statSync(file);
        if (stat.size > 20 * 1024 * 1024)
          throw new Error("Notification store exceeds its size limit");
        return JSON.parse(fs.readFileSync(file, "utf8"));
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
    save(value) {
      const data = JSON.stringify(value);
      if (Buffer.byteLength(data) > 20 * 1024 * 1024)
        throw new Error("Notification store exceeds its size limit");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const temporary = file + "." + randomUUID() + ".tmp";
      try {
        const fd = fs.openSync(temporary, "wx", 0o600);
        try {
          fs.writeFileSync(fd, data, "utf8");
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        fs.renameSync(temporary, file);
      } finally {
        try {
          fs.unlinkSync(temporary);
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
    },
  };
}

function registerCompletionNotifications({
  directory,
  ipcMain,
  windowManager,
  clipboardManager,
  openExternal,
  transport: suppliedTransport,
  // { prepare(text, options), discard() } from speechFeedback; optional.
  // Also accepts onPlayback(listener), returning an unsubscribe function.
  speech = {},
}) {
  let voiceContext = { away: false, canSpeak: false, piperOutputDevice: "", updatedAt: 0 };
  const speeches = new Map();
  let pendingGreeting = null;
  const normalizePlaybackText = (text) =>
    typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  const context = () =>
    Date.now() - voiceContext.updatedAt < 10000 ? voiceContext : { away: false, canSpeak: false };
  const frame = (event) => {
    const win = windowManager.mainWindow;
    return (
      !!win &&
      !win.isDestroyed() &&
      event.sender === win.webContents &&
      event.senderFrame === win.webContents.mainFrame
    );
  };
  const requireFrame = (event) => {
    if (!frame(event)) throw new Error("Unauthorized notification request");
  };
  const send = (channel, payload) => {
    const win = windowManager.mainWindow;
    if (!win || win.isDestroyed()) return false;
    win.webContents.send(channel, payload);
    return true;
  };
  const store = createStore(path.join(directory, "completion-notifications.json"));
  const transport =
    suppliedTransport ||
    createDiscordNotificationTransport({
      openExternal,
      serialize: (fn) => clipboardManager.runClipboardOperation(fn),
      senderDisplayName: process.env.OPENWHISPR_DISCORD_NOTIFICATION_SENDER || "",
    });
  const notifier = new CompletionNotifications({
    ...store,
    transport,
    context,
    resolveContact: (alias) => resolveApprovedContact(alias, "discord"),
    onConversation: (payload) => send("completion-conversation", payload),
    // Same text and output device the renderer will request, so the gated
    // greeting finds the prepared audio instead of starting Piper cold.
    prepareGreeting: (text) => {
      const current = context();
      if (!current.canSpeak || typeof speech.prepare !== "function") return;
      speech.prepare(toSpokenText(text).trim(), {
        piperOutputDevice: current.piperOutputDevice || "",
      });
    },
    discardGreeting: () => speech.discard?.(),
    onDeliveryAttention: ({ messageStatus, sentParts }) =>
      send("completion-notification-error", {
        message:
          messageStatus === "draft_blocked"
            ? "Discord has an existing draft. The notification was not sent; your draft was preserved."
            : messageStatus === "identity_unverified"
              ? "The configured Discord sender could not be verified. The notification was not sent."
              : messageStatus === "receipt_unverified"
                ? "Discord submission was not confirmed. Check the DM before resending."
                : `Discord delivery needs attention${sentParts > 0 ? "; only part of the report was confirmed" : ""}. The complete report is saved locally.`,
      }),
    speak: (text, { signal, phase = "result" }) =>
      new Promise((resolve) => {
        const spoken = toSpokenText(text).trim();
        // Deliver long answers in full by DM rather than silently truncating.
        if (!context().canSpeak || signal.aborted || !spoken || spoken.length > 12000)
          return resolve(false);
        const id = randomUUID();
        const finish = (ok) => {
          if (!speeches.has(id)) return;
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          speeches.delete(id);
          if (pendingGreeting?.speechId === id) pendingGreeting = null;
          resolve(ok);
        };
        const abort = () => {
          send("completion-speech-cancel", { id });
          finish(false);
        };
        const timer = setTimeout(abort, Math.min(15 * 60 * 1000, 30000 + spoken.length * 90));
        speeches.set(id, { finish, abort });
        signal.addEventListener("abort", abort, { once: true });
        if (phase === "greeting") {
          pendingGreeting = {
            speechId: id,
            text: normalizePlaybackText(spoken),
            playbackId: null,
          };
        }
        if (!send("completion-speech", { id, text: spoken, phase })) finish(false);
      }),
  });
  let unsubscribePlayback =
    typeof speech.onPlayback === "function"
      ? speech.onPlayback((event) => {
          const pending = pendingGreeting;
          if (!pending || !event) return;
          if (event.type === "reset") {
            pending.playbackId = null;
          } else if (
            event.type === "ready" &&
            event.id != null &&
            event.speakerRole !== "helper" &&
            normalizePlaybackText(event.text) === pending.text
          ) {
            pending.playbackId = event.id;
          } else if (
            event.type === "playing" &&
            pending.playbackId !== null &&
            event.id === pending.playbackId
          ) {
            pendingGreeting = null;
            notifier.noteGreetingAudio();
          } else if (event.type === "ended" && event.id === pending.playbackId) {
            pending.playbackId = null;
          }
        })
      : null;
  ipcMain.handle("completion-context", (event, input) => {
    requireFrame(event);
    const device = input?.piperOutputDevice;
    voiceContext = {
      away: input?.away === true,
      canSpeak: input?.canSpeak === true,
      piperOutputDevice:
        typeof device === "string" && device.length <= 512 && !/[\u0000-\u001f\u007f]/.test(device)
          ? device
          : "",
      updatedAt: Date.now(),
    };
    if (!voiceContext.away || !voiceContext.canSpeak) notifier.active?.abort();
    return { enabled: notifier.settings.mode !== "off" };
  });
  ipcMain.handle("completion-transcript", (event, text) => {
    requireFrame(event);
    if (typeof text !== "string" || text.length > 100000) return { consumed: false };
    return notifier.acceptTranscript(text);
  });
  ipcMain.handle("completion-mode", (event, mode) => {
    requireFrame(event);
    return notifier.configure({ mode });
  });
  ipcMain.handle("completion-can-speak", async (event, id, verifyCall = true) => {
    const allowed = () =>
      frame(event) &&
      speeches.has(id) &&
      context().away &&
      context().canSpeak &&
      notifier.settings.mode === "call";
    if (!allowed()) return false;
    return (await notifier.canSpeakInCall({ verify: verifyCall !== false })) && allowed();
  });
  ipcMain.on("completion-speech-result", (event, id, status) => {
    if (frame(event)) speeches.get(id)?.finish(status === "read");
  });
  setCompletionNotificationObserver((kind, payload, item) => {
    if (
      !["codex", "claude-code", "cursor", "antigravity", "orchestrator", "relay"].includes(kind) ||
      payload.recovered ||
      item.speakerRole === "helper"
    )
      return false;
    if (notifier.settings.mode === "off" || !context().away) return false;
    // In project mode only the explicit completed-project producer calls.
    // Keep intermediate final turns in the inbox without duplicate speech.
    if (notifier.settings.trigger === "project" && item.responseType !== "question") return true;
    const text = typeof payload.fullText === "string" ? payload.fullText : payload.text;
    const id =
      payload.sourceEventId ||
      createHash("sha256")
        .update(JSON.stringify([kind, item.sessionId, text]))
        .digest("hex");
    try {
      if (payload.completionTextTooLong)
        throw new Error("Complete result exceeds notification limit");
      return notifier.submit(
        {
          id,
          text,
          type: item.responseType === "question" ? "question" : "result",
          project: item.project,
        },
        { automatic: true }
      ).accepted;
    } catch {
      // Busy mode must not turn a delivery failure into unsolicited speech.
      // The normal inbox retains the reply for explicit replay.
      send("completion-notification-error", {
        message: "Discord delivery needs attention. Your reply is still in the response inbox.",
      });
      return true;
    }
  });
  return {
    configure: (input) => notifier.configure(input),
    status: () => notifier.status(),
    submit: (input) => notifier.submit(input),
    retryCall: (input) => notifier.retryCall(input),
    stop() {
      pendingGreeting = null;
      const unsubscribe = unsubscribePlayback;
      unsubscribePlayback = null;
      try {
        unsubscribe?.();
      } catch {
        /* shutdown continues */
      }
      setCompletionNotificationObserver(null);
      notifier.stop();
      for (const pending of speeches.values()) pending.abort();
      try {
        speech.discard?.();
      } catch {
        /* shutdown continues */
      }
      try {
        transport.endCall?.();
      } catch {
        /* shutdown continues */
      }
    },
  };
}

module.exports = { createStore, registerCompletionNotifications };
