const debugLogger = require("./debugLogger");
const { broadcastToWindows } = require("./windowBroadcast");
const {
  captureDiscordContactMessages,
  getConfiguredDiscordReadbackContact,
  getUnseenDiscordMessages,
  truncateForSpeech,
} = require("./responseReadback");
const { humanizeHandle } = require("./speechTextSanitizer");

const POLL_INTERVAL_MS = 1500;
const MAX_SEEN_MESSAGE_KEYS = 500;

let activeWatcher = null;

function stop() {
  if (!activeWatcher) return { success: true, stopped: false };
  activeWatcher.cancelled = true;
  if (activeWatcher.timer) clearTimeout(activeWatcher.timer);
  activeWatcher = null;
  return { success: true, stopped: true };
}

function rememberMessageKeys(watcher, messages) {
  for (const message of messages) {
    if (!message?.key || watcher.seenMessageKeys.has(message.key)) continue;
    watcher.seenMessageKeys.add(message.key);
    watcher.seenMessageOrder.push(message.key);
  }
  while (watcher.seenMessageOrder.length > MAX_SEEN_MESSAGE_KEYS) {
    watcher.seenMessageKeys.delete(watcher.seenMessageOrder.shift());
  }
}

function schedulePoll(watcher) {
  if (watcher.cancelled || activeWatcher !== watcher) return;
  watcher.timer = setTimeout(() => {
    void poll(watcher);
  }, POLL_INTERVAL_MS);
}

async function poll(watcher) {
  if (watcher.cancelled || activeWatcher !== watcher) return;
  try {
    const capture = await captureDiscordContactMessages({
      targetWindow: watcher.targetWindow,
      expectedAuthors: watcher.expectedAuthors,
    });
    // Stop/contact switches can occur while the accessibility capture runs.
    if (watcher.cancelled || activeWatcher !== watcher) return;
    if (!capture?.success) {
      debugLogger.debug(
        "Discord contact readback capture failed",
        { error: capture?.error || "unknown", contactAlias: watcher.contactAlias },
        "clipboard"
      );
      return;
    }

    const unread = getUnseenDiscordMessages(capture.messages, watcher.seenMessageKeys);
    rememberMessageKeys(watcher, capture.messages || []);
    for (const message of unread) {
      const author = humanizeHandle(message.author);
      const text = truncateForSpeech(`${author} says: ${message.text}`.trim());
      broadcastToWindows("discord-response-ready", {
        text,
        contactAlias: watcher.contactAlias,
        contactUserId: watcher.contactUserId,
      });
      debugLogger.info(
        "Discord contact message ready for readback",
        { contactAlias: watcher.contactAlias, textLength: text.length },
        "clipboard"
      );
    }
  } catch (error) {
    debugLogger.warn(
      "Discord contact readback poll failed",
      { error: error?.message, contactAlias: watcher.contactAlias },
      "clipboard"
    );
  } finally {
    schedulePoll(watcher);
  }
}

async function start({ clipboardManager } = {}) {
  stop();
  const configured = getConfiguredDiscordReadbackContact();
  if (!configured.success) return configured;

  // Publish the lifecycle token BEFORE the first await so stop() also cancels
  // pending starts, and a slow earlier start cannot replace a newer contact.
  const watcher = {
    cancelled: false,
    timer: null,
    targetWindow: null,
    contactAlias: configured.contact.alias,
    contactUserId: configured.contact.userId,
    expectedAuthors: configured.expectedAuthors,
    seenMessageKeys: new Set(),
    seenMessageOrder: [],
  };
  activeWatcher = watcher;
  let started = false;
  try {
    watcher.targetWindow =
      await clipboardManager?.resolveWindowsConfiguredAutoSubmitTargetWindow?.(null);
    if (watcher.cancelled || activeWatcher !== watcher)
      return { success: false, error: "cancelled" };
    if (!watcher.targetWindow) return { success: false, error: "target_window_not_found" };

    const baseline = await captureDiscordContactMessages({
      targetWindow: watcher.targetWindow,
      expectedAuthors: watcher.expectedAuthors,
    });
    if (watcher.cancelled || activeWatcher !== watcher)
      return { success: false, error: "cancelled" };
    if (!baseline?.success)
      return { success: false, error: baseline?.error || "discord_baseline_failed" };

    rememberMessageKeys(watcher, baseline.messages || []);
    schedulePoll(watcher);
    started = true;
    debugLogger.info(
      "Discord contact readback watcher started",
      { contactAlias: watcher.contactAlias },
      "clipboard"
    );
    return { success: true, contactAlias: watcher.contactAlias };
  } catch (error) {
    return { success: false, error: error?.message || "discord_readback_start_failed" };
  } finally {
    // A failed old start must not stop a newer, healthy watcher.
    if (!started && activeWatcher === watcher) stop();
  }
}

module.exports = { start, stop, getUnseenDiscordMessages };
