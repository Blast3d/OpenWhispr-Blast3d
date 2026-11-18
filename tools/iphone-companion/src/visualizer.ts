export interface VisualizerPlayback {
  speaker?: string;
  text?: string;
  level: number;
  currentTime: number;
  duration: number;
  playing: boolean;
}

export interface VisualizerStatus {
  ready: boolean;
  error?: string;
}

const channel = "openwhispr-phone-visualizer-v1";
const finite = (value: number, maximum: number) => Number.isFinite(value)
  ? Math.max(0, Math.min(maximum, value)) : 0;

/** Renders only. The host remains the sole microphone and playback owner. */
export function createVisualizer(
  iframe: HTMLIFrameElement,
  onStatus: (status: VisualizerStatus) => void = () => {},
) {
  const nonce = crypto.randomUUID();
  const origin = window.location.origin;
  // Custom WebView schemes can serialize as opaque origins. Window identity plus
  // an unguessable per-frame capability still bind both ends in that environment.
  const targetOrigin = origin === "null" ? "*" : origin;
  let sequence = 0;
  let disposed = false;
  let ready = false;
  let state = {
    speaker: "vesper", level: 0, currentTime: 0, duration: 0,
    playing: false, reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
  const send = () => {
    if (!disposed && ready) iframe.contentWindow?.postMessage({
      channel, nonce, sequence: ++sequence, type: "state", state,
    }, targetOrigin);
  };
  const onMessage = (event: MessageEvent) => {
    if (disposed || event.source !== iframe.contentWindow || event.origin !== origin) return;
    const message = event.data;
    if (!message || message.channel !== channel || message.nonce !== nonce) return;
    if (message.type === "ready") {
      ready = true;
      onStatus({ ready: true });
      send();
    } else if (message.type === "error") {
      ready = false;
      onStatus({ ready: false, error: "The visualizer could not start. Audio controls remain available." });
    }
  };
  const onLoad = () => {
    if (disposed) return;
    iframe.contentWindow?.postMessage({ channel, nonce, type: "hello" }, targetOrigin);
  };
  window.addEventListener("message", onMessage);
  iframe.addEventListener("load", onLoad);
  iframe.src = new URL(`./visualizer/index.html#${nonce}`, window.location.href).href;
  return {
    setPlayback(playback: VisualizerPlayback) {
      state = { ...state,
        speaker: typeof playback.speaker === "string" ? playback.speaker.slice(0, 80) : state.speaker,
        level: finite(playback.level, 1),
        currentTime: finite(playback.currentTime, 86400), duration: finite(playback.duration, 86400),
        playing: playback.playing === true,
      };
      send();
    },
    setLevel(level: number) {
      state = { ...state, level: finite(level, 1) };
      send();
    },
    setIdentity(speaker: string) {
      state = { ...state, speaker: speaker.slice(0, 80) };
      send();
    },
    setReducedMotion(reducedMotion: boolean) {
      state = { ...state, reducedMotion: reducedMotion === true };
      send();
    },
    dispose() {
      if (disposed) return;
      state = { ...state, level: 0, playing: false };
      send();
      disposed = true;
      window.removeEventListener("message", onMessage);
      iframe.removeEventListener("load", onLoad);
      iframe.src = "about:blank";
    },
  };
}
