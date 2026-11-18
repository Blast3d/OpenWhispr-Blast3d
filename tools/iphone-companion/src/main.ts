import { Capacitor } from "@capacitor/core";
import { createAudioController, nativeAudioAvailable, type AudioController, type AudioState } from "./audio";
import { clearCredentials, loadCredentials, saveCredentials } from "./credentials";
import { fetchAudio, GatewayClient, GatewayError, pair, revoke } from "./gateway-client";
import { captionAt, ReplyTracker, type ConnectionCredentials, type GatewayState, type Reply } from "./protocol";
import { createVisualizer } from "./visualizer";
import "./style.css";

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing companion control: ${id}`);
  return node as T;
}
const ui = {
  connection: el("connection-label"), dot: el("connection-dot"), upstream: el("upstream"), state: el("playback-state"),
  title: el("stage-title"), caption: el("caption"), captionNote: el("caption-note"), progress: el("progress"), elapsed: el("elapsed"), duration: el("duration"),
  play: el<HTMLButtonElement>("play"), playIcon: el("play-icon"), playLabel: el("play-label"), stop: el<HTMLButtonElement>("stop"),
  mic: el<HTMLButtonElement>("microphone"), micLabel: el("mic-label"), hint: el("audio-hint"), auto: el<HTMLInputElement>("live-audio"),
  replies: el<HTMLOListElement>("replies"), empty: el("empty-replies"), queue: el("queue-status"), notice: el("notice"),
  draft: el<HTMLTextAreaElement>("draft"), draftStatus: el("draft-status"), draftPanel: el<HTMLDetailsElement>("draft-panel"),
  dialog: el<HTMLDialogElement>("pair-dialog"), endpoint: el<HTMLInputElement>("endpoint"), code: el<HTMLInputElement>("pair-code"),
  form: el<HTMLFormElement>("pair-form"), submit: el<HTMLButtonElement>("pair-submit"), pairStatus: el("pair-status"), actions: el("paired-actions"),
  revoke: el<HTMLButtonElement>("disconnect"), forget: el<HTMLButtonElement>("forget"),
};
const native = nativeAudioAvailable();
el("runtime").textContent = native ? "YOUR IPHONE · YOUR VOICE" : "BROWSER PREVIEW";
el("build-label").textContent = native ? `Native ${Capacitor.getPlatform()} · foreground` : "Foreground browser preview";
const visualizer = createVisualizer(el<HTMLIFrameElement>("visualizer"), (status) => {
  el("visualizer-error").hidden = !status.error;
  if (status.error) el("visualizer-error").textContent = status.error;
});
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const updateMotion = () => visualizer.setReducedMotion(motion.matches);
motion.addEventListener("change", updateMotion);
let audio: AudioController | null = null;
let audioState: AudioState = { mode: "idle", level: 0, currentTime: 0, duration: 0 };
let item: { kind: "preview" | "reply"; text: string; speaker: string; reply?: Reply } | null = null;
let loading = false, disposed = false, operation = 0;
let loadingMode: "preview" | "reply" | "microphone" | null = null;
let replySignature = "";
let pairingMutation = false, automaticRequest = false, autoEpoch = 0;
let audioRequest: AbortController | null = null;
let credentials: ConnectionCredentials | null = null;
let credentialEpoch = 0, connectionEpoch = 0;
let storageChain: Promise<void> = Promise.resolve();
let endpointEdited = false, gatewayConnection = "disconnected", upstreamConnection = "disconnected";
let retained: Reply[] = [], queue: Reply[] = [];
let skipped = 0, lastTranscript = "", transcriptPrefix = "", acceptTranscript = false;
const tracker = new ReplyTracker(), client = new GatewayClient();

function text(node: HTMLElement, value: string) { if (node.textContent !== value) node.textContent = value; }
function message(value: string) { ui.notice.textContent = value; ui.notice.hidden = !value; }
function errorText(error: unknown) {
  if (error instanceof DOMException && error.name === "NotAllowedError") return "Microphone permission was denied. Allow it in your device settings, then try again.";
  return error instanceof Error ? error.message : "That action could not finish. Try again.";
}
function clock(seconds: number) {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
function speakerName(value: string) {
  if (/claude|anthropic/i.test(value)) return "Claude";
  if (/codex|openai|astra|sol\b/i.test(value)) return "Codex";
  if (/gemini|antigravity/i.test(value)) return "Gemini";
  if (/grok/i.test(value)) return "Grok";
  return value.trim().slice(0, 80) || "OpenWhispr";
}
function renderQueue() {
  const parts = [];
  if (queue.length) parts.push(`${queue.length} new ${queue.length === 1 ? "reply" : "replies"} waiting.`);
  if (skipped > 0) parts.push(`${skipped} PC audio ${skipped === 1 ? "clip was" : "clips were"} unavailable to retain.`);
  text(ui.queue, parts.join(" "));
}
function controls() {
  ui.play.disabled = pairingMutation || loading || audioState.mode === "listening";
  ui.auto.disabled = pairingMutation;
  ui.replies.querySelectorAll<HTMLButtonElement>("button").forEach((button) => {
    button.disabled = pairingMutation;
    button.setAttribute("aria-current", String(button.dataset.replyId === item?.reply?.id));
  });
  ui.mic.disabled = loading;
  ui.stop.disabled = audioState.mode === "listening" || (!loading && !["playing", "paused"].includes(audioState.mode) && queue.length === 0 && !ui.auto.checked);
  const cancelMic = loading && loadingMode === "microphone";
  ui.stop.setAttribute("aria-label", cancelMic ? "Cancel microphone request" : "Stop phone playback");
  text(ui.stop.querySelector<HTMLElement>("span")!, cancelMic ? "Cancel mic" : "Stop");
  ui.mic.setAttribute("aria-pressed", String(audioState.mode === "listening"));
  text(ui.micLabel, audioState.mode === "listening" ? "End mic" : "Mic");
  text(ui.playIcon, audioState.mode === "playing" ? "Ⅱ" : "▶");
  text(ui.playLabel, loading ? "Preparing…" : audioState.mode === "playing" ? "Pause" : audioState.mode === "paused" ? "Resume" : item?.reply ? "Replay reply" : "Try the sound");
  if (!loading && audioState.mode === "idle") text(ui.state, "READY WHEN YOU ARE");
}
function renderAudio(state: AudioState) {
  const wasPlaying = audioState.mode === "playing";
  audioState = state;
  if (acceptTranscript && typeof state.transcript === "string" && state.transcript !== lastTranscript) {
    lastTranscript = state.transcript;
    ui.draft.value = `${transcriptPrefix}${transcriptPrefix && state.transcript ? " " : ""}${state.transcript}`.slice(0, 12000);
    text(ui.draftStatus, "On-device voice draft. Nothing has been sent.");
  }
  visualizer.setPlayback({ speaker: state.mode === "listening" ? "vesper" : item?.speaker ?? "vesper", level: state.level,
    currentTime: state.currentTime, duration: state.duration, playing: state.mode === "playing" || state.mode === "listening" });
  text(ui.elapsed, clock(state.currentTime)); text(ui.duration, clock(state.duration));
  ui.progress.style.width = `${state.duration > 0 ? Math.min(100, state.currentTime / state.duration * 100) : 0}%`;
  const labels = { idle: "READY WHEN YOU ARE", playing: item?.kind === "preview" ? "LOCAL SOUND PREVIEW" : "PLAYING ON THIS DEVICE",
    paused: "PAUSED ON THIS DEVICE", listening: native ? "LISTENING · ON-DEVICE DRAFT" : "LISTENING · LOCAL METER", error: "AUDIO NEEDS ATTENTION" };
  text(ui.state, loading && state.mode === "idle" ? "PREPARING AUDIO" : labels[state.mode]);
  if (state.mode === "listening") {
    text(ui.title, "Your voice, in motion.");
    text(ui.caption, native ? "Speak a thought. Your words stay in the draft below." : "The visualizer is following this microphone. Browser preview does not transcribe.");
    ui.captionNote.hidden = true;
  } else if (item) {
    text(ui.title, item.kind === "preview" ? "Sound, in motion." : speakerName(item.speaker));
    text(ui.caption, item.kind === "reply" ? captionAt(item.text, state.currentTime, state.duration || item.reply?.duration || 0) || "A voice reply from your PC." : "A six-second chime, generated and played on this device.");
    ui.captionNote.hidden = item.kind !== "reply" || !item.text.trim();
  } else {
    text(ui.title, "Your voice, within reach.");
    text(ui.caption, "Tap Mic to follow your voice, or play a reply from your PC.");
    ui.captionNote.hidden = true;
  }
  if (state.error) message(state.error);
  controls();
  if (wasPlaying && state.mode === "idle" && !loading && ui.auto.checked && queue.length) queueMicrotask(() => { void drainQueue(); });
}
audio = createAudioController(renderAudio);
function abortFetch() { audioRequest?.abort(); audioRequest = null; automaticRequest = false; }
async function stopLocal() {
  operation++; autoEpoch++; abortFetch(); queue = []; ui.auto.checked = false; loading = false; loadingMode = null; renderQueue();
  await audio?.stop(); controls();
}
// A deterministic PCM chime, never a simulated assistant response.
function previewWav(): Blob {
  const sampleRate = 24000, frames = sampleRate * 6;
  const bytes = new ArrayBuffer(44 + frames * 2), view = new DataView(bytes);
  const tag = (offset: number, value: string) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  tag(0, "RIFF"); view.setUint32(4, 36 + frames * 2, true); tag(8, "WAVE"); tag(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, "data"); view.setUint32(40, frames * 2, true);
  const notes = [220, 277.18, 329.63, 440, 329.63, 277.18];
  for (let index = 0; index < frames; index++) {
    const time = index / sampleRate, beat = time % 1;
    const envelope = Math.min(1, beat / 0.025) * Math.exp(-3.2 * beat) * Math.min(1, (6 - time) / 0.2);
    const frequency = notes[Math.min(5, Math.floor(time))];
    const sample = envelope * (Math.sin(2 * Math.PI * frequency * time) * 0.2 + Math.sin(2 * Math.PI * frequency * 2 * time) * 0.035);
    view.setInt16(44 + index * 2, Math.round(sample * 32767), true);
  }
  return new Blob([bytes], { type: "audio/wav" });
}
async function playPreview() {
  const request = ++operation;
  abortFetch(); queue = []; acceptTranscript = false; loading = true; loadingMode = "preview"; controls(); message("");
  try {
    await audio!.unlock();
    if (request !== operation || document.hidden) return;
    await audio!.stop();
    if (request !== operation || document.hidden) return;
    item = { kind: "preview", text: "", speaker: "vesper" };
    await audio!.play(previewWav());
    if (request === operation) text(ui.hint, "Local chime preview. No PC or microphone connection is used.");
  } catch (error) { if (request === operation) message(errorText(error)); }
  finally { if (request === operation) { loading = false; loadingMode = null; controls(); renderQueue(); } }
}
async function playReply(reply: Reply, automatic = false) {
  if (!credentials || pairingMutation || document.hidden || disposed) return;
  const connected = credentials, request = ++operation;
  abortFetch(); if (!automatic) queue = []; acceptTranscript = false;
  const controller = audioRequest = new AbortController();
  automaticRequest = automatic;
  loading = true; loadingMode = "reply"; controls(); message("");
  item = { kind: "reply", reply, text: reply.text, speaker: reply.speaker }; renderAudio(audioState);
  try {
    await audio!.unlock();
    if (request !== operation || document.hidden) return;
    await audio!.stop();
    if (request !== operation || document.hidden) return;
    const blob = await fetchAudio(connected, reply.id, controller.signal);
    if (request !== operation || connected !== credentials || document.hidden || controller.signal.aborted || (automatic && !ui.auto.checked)) return;
    await audio!.play(blob);
    if (request === operation) text(ui.hint, "Phone playback has its own clock. Stop affects this device only.");
  } catch (error) {
    if (request === operation && !controller.signal.aborted) {
      message(errorText(error)); ui.auto.checked = false; queue = [];
      if (error instanceof GatewayError && error.status === 401) setConnection("expired", error.message);
    }
  } finally { if (request === operation) { audioRequest = null; automaticRequest = false; loading = false; loadingMode = null; controls(); renderQueue(); } }
}
async function drainQueue() {
  if (!ui.auto.checked || loading || disposed || document.hidden || ["playing", "paused", "listening"].includes(audioState.mode)) return;
  const next = queue.shift(); renderQueue(); if (next) await playReply(next, true);
}
ui.play.addEventListener("click", () => {
  if (audioState.mode === "playing") void audio!.pause().catch((error) => message(errorText(error)));
  else if (audioState.mode === "paused") void audio!.resume().catch((error) => message(errorText(error)));
  else if (item?.reply) void playReply(item.reply); else void playPreview();
});
ui.stop.addEventListener("click", () => { void stopLocal().catch((error) => message(errorText(error))); });
ui.mic.addEventListener("click", async () => {
  if (audioState.mode === "listening") { await audio!.stopMicrophone().catch((error) => message(errorText(error))); return; }
  const request = ++operation;
  abortFetch(); queue = []; ui.auto.checked = false; loading = true; loadingMode = "microphone"; item = null;
  transcriptPrefix = ui.draft.value.trimEnd(); lastTranscript = ""; acceptTranscript = native;
  controls(); renderQueue(); message("");
  try {
    await audio!.startMicrophone();
    if (request !== operation || document.hidden) return;
    if (native) ui.draftPanel.open = true;
    text(ui.hint, native ? "On-device recognition. End mic keeps your draft; nothing is sent." : "Local microphone meter only. Audio is not recorded, uploaded or transcribed.");
  } catch (error) { if (request === operation) message(errorText(error)); }
  finally { if (request === operation) { loading = false; loadingMode = null; controls(); } }
});
ui.auto.addEventListener("change", async () => {
  const epoch = ++autoEpoch;
  if (!ui.auto.checked) {
    if (automaticRequest && audioRequest) {
      operation++; abortFetch(); loading = false; loadingMode = null;
      if (audioState.mode !== "playing" && audioState.mode !== "paused") void audio!.stop().catch(() => {});
    }
    queue = []; renderQueue(); controls(); return;
  }
  if (!credentials || gatewayConnection !== "connected") { ui.auto.checked = false; message("Connect your PC gateway before enabling automatic playback."); return; }
  try {
    await audio!.unlock();
    if (epoch !== autoEpoch || !ui.auto.checked || disposed) return;
    if (document.hidden) { ui.auto.checked = false; return; }
    message("Automatic playback is on for new replies. Retained replies are played only when you tap them.");
  } catch (error) { ui.auto.checked = false; message(errorText(error)); }
  controls();
});
function renderReplies() {
  ui.empty.hidden = retained.length > 0;
  text(ui.empty, credentials ? "No retained replies yet. Speak with an assistant on your PC to bring a reply here." : "Pair your PC to bring its voice here. Replies stay on your private connection.");
  const signature = JSON.stringify(retained.map(({id, text, speaker, createdAt}) => [id, text, speaker, createdAt]));
  if (signature === replySignature) return;
  replySignature = signature;
  const focusedId = ui.replies.contains(document.activeElement) ? (document.activeElement as HTMLElement)?.dataset.replyId : undefined;
  const scroll = ui.replies.scrollTop;
  ui.replies.replaceChildren();
  for (const reply of [...retained].reverse().slice(0, 20)) {
    const row = document.createElement("li"), button = document.createElement("button");
    button.type = "button"; button.className = "reply-button"; button.dataset.replyId = reply.id;
    button.setAttribute("aria-label", `Play reply from ${speakerName(reply.speaker)}`);
    const copy = document.createElement("span"); copy.className = "reply-copy";
    const play = document.createElement("span"); play.className = "reply-play"; play.textContent = "▶"; play.setAttribute("aria-hidden", "true");
    const name = document.createElement("strong"); name.textContent = speakerName(reply.speaker);
    const excerpt = document.createElement("span"); excerpt.textContent = reply.text.trim().slice(0, 420) || "Voice reply";
    const metadata = document.createElement("small"), date = new Date(reply.createdAt);
    metadata.textContent = `${Number.isNaN(date.getTime()) ? "Recent" : date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · Tap to play`;
    copy.append(name, excerpt, metadata); button.append(copy, play);
    button.addEventListener("click", () => { void playReply(reply); }); row.append(button); ui.replies.append(row);
    if (reply.id === focusedId) button.focus({ preventScroll: true });
  }
  ui.replies.scrollTop = scroll;
  controls();
}
function setConnection(state: string, detail?: string) {
  const previous = gatewayConnection; gatewayConnection = state; ui.dot.dataset.state = state;
  ui.dot.classList.toggle("connected", state === "connected" && upstreamConnection === "connected");
  text(ui.connection, state === "connected" ? upstreamConnection === "connected" ? "PC connected" : "Gateway connected" : state === "reconnecting" ? "Reconnecting" : state === "expired" ? "Pair again" : credentials ? "Connecting…" : "Pair PC");
  if (state === "reconnecting" || state === "expired") {
    tracker.reset();
    if (previous !== state) {
      if (state === "expired") void stopLocal().catch(() => {});
      else {
        if (audioRequest) {
          operation++; abortFetch(); loading = false; loadingMode = null;
          if (audioState.mode !== "playing" && audioState.mode !== "paused") void audio!.stop().catch(() => {});
        }
        queue = []; ui.auto.checked = false; autoEpoch++; renderQueue(); controls();
      }
    }
    text(ui.upstream, state === "expired" ? "Pairing needs attention" : "Gateway unavailable"); if (detail) text(ui.pairStatus, detail);
  }
}
function receiveState(state: GatewayState) {
  const fresh = tracker.update(state); upstreamConnection = state.connection; retained = state.replies; skipped = Math.max(0, state.unavailable ?? 0);
  const retainedIds = new Set(retained.map((reply) => reply.id)); queue = queue.filter((reply) => retainedIds.has(reply.id)); setConnection("connected");
  text(ui.upstream, state.connection === "connected" ? "PC readback connected" : "Gateway paired · PC readback offline");
  text(ui.pairStatus, state.connection === "connected" ? "This device is paired. The PC readback feed is connected." : "This device is paired. Waiting for the OpenWhispr readback feed on your PC.");
  renderReplies();
  if (ui.auto.checked) {
    for (const reply of fresh) if (reply.id !== item?.reply?.id && !queue.some((entry) => entry.id === reply.id)) queue.push(reply);
    if (queue.length > 20) { queue = queue.slice(0, 20); message("The automatic queue is full. Additional retained replies can be played manually."); }
    void drainQueue();
  }
  renderQueue();
}
function startConnection(next: ConnectionCredentials) {
  const epoch = ++connectionEpoch;
  client.stop(); tracker.reset(); credentials = next; upstreamConnection = "disconnected"; ui.actions.hidden = false;
  if (!endpointEdited) ui.endpoint.value = next.endpoint;
  setConnection("connecting"); if (document.hidden || disposed) return;
  client.start(next, (state) => { if (epoch === connectionEpoch && !disposed) receiveState(state); },
    (state, detail) => { if (epoch === connectionEpoch && !disposed) setConnection(state, detail); });
}
async function persist(next: ConnectionCredentials | null, epoch: number) {
  const task = storageChain.then(async () => {
    if (epoch !== credentialEpoch) return false;
    if (next) await saveCredentials(next); else await clearCredentials();
    return epoch === credentialEpoch;
  });
  storageChain = task.then(() => {}, () => {}); return task;
}
function pairingBusy(busy: boolean) {
  pairingMutation = busy; ui.submit.disabled = busy; ui.revoke.disabled = busy; ui.forget.disabled = busy; controls();
}
function clearConnectionView() {
  credentials = null; retained = []; skipped = 0; upstreamConnection = "disconnected"; ui.actions.hidden = true;
  setConnection("disconnected"); text(ui.upstream, "On this device"); renderReplies(); renderQueue();
}
el("open-pair").addEventListener("click", () => ui.dialog.showModal());
el("close-pair").addEventListener("click", () => ui.dialog.close());
ui.endpoint.addEventListener("input", () => { endpointEdited = true; });
ui.form.addEventListener("submit", async (event) => {
  event.preventDefault(); const epoch = ++credentialEpoch;
  pairingBusy(true); text(ui.pairStatus, "Pairing with your PC…");
  try {
    const next = await pair(ui.endpoint.value, ui.code.value);
    if (epoch !== credentialEpoch || disposed) return;
    let stored = false;
    try { stored = await persist(next, epoch); }
    catch (error) { message(`Paired for this visit only. Credential storage failed: ${errorText(error)}`); }
    if (epoch !== credentialEpoch || disposed) return;
    await stopLocal(); if (epoch !== credentialEpoch || disposed) return;
    retained = []; skipped = 0; ui.code.value = ""; startConnection(next); renderReplies();
    text(ui.pairStatus, stored ? "Paired. Checking the PC readback feed…" : "Paired for this visit. Secure storage was unavailable."); ui.dialog.close();
  } catch (error) { if (epoch === credentialEpoch) text(ui.pairStatus, errorText(error)); }
  finally { if (epoch === credentialEpoch) pairingBusy(false); }
});
async function disconnect(revokeRemote: boolean) {
  const previous = credentials; if (!previous) return;
  const epoch = ++credentialEpoch;
  connectionEpoch++; client.stop(); tracker.reset(); pairingBusy(true); await stopLocal().catch(() => {});
  text(ui.pairStatus, revokeRemote ? "Revoking this device’s pairing…" : "Removing pairing from this device…");
  try {
    if (revokeRemote) {
      try { await revoke(previous); } catch (error) { if (!(error instanceof GatewayError && error.status === 401)) throw error; }
    }
    if (epoch !== credentialEpoch) return;
    await persist(null, epoch); if (epoch !== credentialEpoch) return; clearConnectionView();
    text(ui.pairStatus, revokeRemote ? "Pairing revoked and removed from this device." : "Pairing forgotten here. The PC credential is still active until revoked on the PC.");
  } catch (error) {
    if (epoch !== credentialEpoch) return;
    text(ui.pairStatus, errorText(error));
    if (revokeRemote) startConnection(previous); else { credentials = previous; text(ui.connection, "Pairing stored"); }
  } finally { if (epoch === credentialEpoch) pairingBusy(false); }
}
ui.revoke.addEventListener("click", () => { void disconnect(true); });
ui.forget.addEventListener("click", () => { void disconnect(false); });
ui.draft.addEventListener("input", () => {
  acceptTranscript = false;
  text(ui.draftStatus, audioState.mode === "listening" ? "Your edit is kept; further voice text will not overwrite it." : "Kept in this page. Nothing has been sent.");
});
el("clear-draft").addEventListener("click", () => { acceptTranscript = false; ui.draft.value = ""; text(ui.draftStatus, "Draft cleared. Nothing has been sent."); ui.draft.focus(); });
el("copy-draft").addEventListener("click", async () => {
  if (!ui.draft.value) { text(ui.draftStatus, "Add a draft before copying."); return; }
  try { await navigator.clipboard.writeText(ui.draft.value); text(ui.draftStatus, "Draft copied. Nothing has been sent."); }
  catch { text(ui.draftStatus, "Clipboard access was unavailable. Select the draft and copy it manually."); }
});
function suspend() { client.stop(); connectionEpoch++; tracker.reset(); void stopLocal().catch(() => {}); }
document.addEventListener("visibilitychange", () => { if (document.hidden) suspend(); else if (credentials && !disposed) startConnection(credentials); });
window.addEventListener("pagehide", (event) => {
  suspend();
  if (!event.persisted) {
    disposed = true; credentialEpoch++; motion.removeEventListener("change", updateMotion); visualizer.dispose(); void audio!.dispose();
  }
});
window.addEventListener("pageshow", (event) => { if (event.persisted && credentials && !document.hidden) startConnection(credentials); });
const initialCredentialEpoch = credentialEpoch;
void loadCredentials().then((saved) => {
  if (saved && credentialEpoch === initialCredentialEpoch && !disposed) startConnection(saved);
}).catch((error) => { if (credentialEpoch === initialCredentialEpoch) text(ui.pairStatus, errorText(error)); });
