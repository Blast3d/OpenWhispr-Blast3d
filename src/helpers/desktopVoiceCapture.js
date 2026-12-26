import { isDesktopNearMiss, resolveDesktopCommand } from "./spokenCommands.js";

const DISPLAY_COMMAND = /^(?:(?:show|hide) controls|stop)[.!?]*$/i;
const SCROLL_COMMAND = /^scroll (?:up|down)[.!?]*$/i;
const NUMBERED_COMMAND =
  /^(?:click|press|focus|point (?:to|two)) (?:number (?:one|two|three|four|five|six|seven|eight|nine)|(?:number )?(?:[1-9]\d?|100))[.!?]*$/i;

// A preview can prepare an inspection, never authorize an action. Keep the
// reservation even if recognition later drops "desktop", so a correction
// cannot turn into a paste, contact selection or completion answer.
export function createDesktopVoiceCapture({ commandsEnabled, allowed, send }) {
  let captureId = null;
  let reserved = false;
  let pending = null;
  let executing = false;
  let lastVoiceAt = null;

  function cancel() {
    if (captureId && (pending || executing)) {
      void send({ kind: "cancel", captureId, body: "" }).catch(() => {});
    }
    captureId = null;
    pending = null;
    executing = false;
    lastVoiceAt = null;
  }

  function begin(id) {
    cancel();
    reserved = false;
    captureId = commandsEnabled() ? id : null;
  }

  function preview(text) {
    if (!captureId || executing || !commandsEnabled()) return;
    const command = resolveDesktopCommand(text);
    if (!command) {
      if (pending) cancel();
      if (isDesktopNearMiss(text)) reserved = true;
      return;
    }
    reserved = true;
    if (!allowed()) return cancel();
    if (pending?.body === command.commandText) return;
    const request = { body: command.commandText, changedAt: performance.now(), ready: false };
    pending = request;
    void send({ kind: "preview", captureId, body: request.body })
      .then((response) => {
        request.ready = response?.ok === true;
      })
      .catch(() => {});
  }

  // Only a stable preview acknowledged by the enabled controller gets a
  // short endpoint. Unbounded labels and text keep the dictation interval.
  function fastEndpoint(now) {
    if (!pending?.ready || now - pending.changedAt < 300 || !allowed()) return null;
    if (DISPLAY_COMMAND.test(pending.body)) return 450;
    if (SCROLL_COMMAND.test(pending.body) || NUMBERED_COMMAND.test(pending.body)) return 750;
    return null;
  }

  // Return null synchronously for non-commands. No extra awaits on dictation.
  function finish(result) {
    if (!reserved && !commandsEnabled()) return null;
    const command = resolveDesktopCommand(result.rawText);
    const desktopUtterance =
      command ||
      reserved ||
      isDesktopNearMiss(result.rawText) ||
      resolveDesktopCommand(result.text) ||
      isDesktopNearMiss(result.text);
    // A late callback must not consume the next capture's reservation.
    if (result.desktopCaptureId && result.desktopCaptureId !== captureId) {
      return desktopUtterance ? { discard: true } : null;
    }
    if (!desktopUtterance) {
      cancel();
      return null;
    }
    if (executing) return { discard: true };
    reserved = true;
    if (
      !captureId ||
      !allowed() ||
      result.assistantConversation ||
      result.selectionEdit?.sessionId
    ) {
      cancel();
      return { discard: true };
    }
    if (!command || !result.success || result.warning || result.unconfirmedTranscript) {
      cancel();
      return { ok: false, message: "Please repeat the full desktop command." };
    }
    const id = captureId;
    executing = true;
    const request = { kind: "execute", captureId: id, body: command.commandText };
    if (lastVoiceAt != null) request.sinceVoiceMs = Math.round(performance.now() - lastVoiceAt);
    return send(request)
      .catch(() => null)
      .then((response) => {
        if (captureId !== id) return { discard: true };
        captureId = null;
        pending = null;
        executing = false;
        return response || { ok: false, message: "Desktop control is unavailable." };
      });
  }

  return {
    get id() {
      return captureId;
    },
    begin,
    markSpeechEnd(at) {
      if (captureId && !executing && Number.isFinite(at)) lastVoiceAt = at;
    },
    preview,
    fastEndpoint,
    finish,
    cancel,
  };
}
