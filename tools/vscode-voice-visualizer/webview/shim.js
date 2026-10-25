/* global acquireVsCodeApi, window, document */
// Runs inside the VS Code webview, before the visualizer page's own scripts. It gives the unchanged
// page the same `window.openWhisprVisualizer` it gets from the Electron preload, but backed by
// postMessage to the extension host. Feed members come from api-manifest.json (embedded by
// webviewHtml.js); Open VR is the explicit local extension action.
(function openWhisprVisualizerShim() {
  "use strict";

  const vscode = acquireVsCodeApi();
  const manifest = JSON.parse(document.getElementById("openwhispr-bridge-manifest").textContent);
  const pending = new Map();
  const listeners = new Map();
  const audioContexts = [];
  const delivered = {};
  let nextId = 1;
  let hint = null;
  let audioBlocked = false;

  // VS Code webviews may not start audio until the user has clicked inside the page, unlike the
  // app's own window. A suspended context analyses nothing, so the globule would ignore readback.
  // Ask for one click, and resume every context on the first click or key press.
  function userActivated() {
    return Boolean(navigator.userActivation && navigator.userActivation.hasBeenActive);
  }

  function showHint() {
    audioBlocked = true;
    if (hint || userActivated() || !document.body) return;
    hint = document.createElement("button");
    hint.type = "button";
    hint.id = "openwhispr-audio-hint";
    hint.textContent = "Click once to let the visualizer follow readback audio";
    hint.setAttribute(
      "style",
      "position:fixed;bottom:22px;left:50%;transform:translateX(-50%);z-index:2147483647;" +
        "max-width:calc(100% - 360px);min-width:180px;text-align:center;" +
        "padding:6px 14px;border-radius:999px;border:1px solid rgba(92,225,255,.55);" +
        "background:rgba(4,6,10,.88);color:#dce6f3;cursor:pointer;" +
        "font:13px/1.4 'JetBrains Mono',Consolas,monospace;"
    );
    document.body.appendChild(hint);
  }

  function unlock() {
    for (const context of audioContexts) {
      if (context.state === "suspended") context.resume().catch(() => {});
    }
    audioBlocked = false;
    if (hint) {
      hint.remove();
      hint = null;
    }
  }

  window.addEventListener("pointerdown", unlock, true);
  window.addEventListener("keydown", unlock, true);

  // Remember the AudioContexts the page creates, and flag one that stays suspended.
  const NativeAudioContext = window.AudioContext || window.webkitAudioContext;
  if (NativeAudioContext) {
    const TrackedAudioContext = class extends NativeAudioContext {
      constructor(...args) {
        super(...args);
        audioContexts.push(this);
        setTimeout(() => {
          if (this.state === "suspended") showHint();
        }, 250);
      }
    };
    window.AudioContext = TrackedAudioContext;
    window.webkitAudioContext = TrackedAudioContext;
  }

  // The page only creates its context when the first clip arrives; probe at load so the hint is
  // already there and that first clip is not lost to a late click.
  function probeAudio() {
    if (!NativeAudioContext || userActivated()) return;
    let probe;
    try {
      probe = new NativeAudioContext();
    } catch {
      return;
    }
    setTimeout(() => {
      if (probe.state !== "running") showHint();
      probe.close().catch(() => {});
    }, 250);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", probeAudio, { once: true });
  } else {
    probeAudio();
  }

  function call(method, args) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      vscode.postMessage({ type: "call", id, method, args });
    });
  }

  function subscribe(channel, callback) {
    if (typeof callback !== "function") throw new TypeError("A callback function is required");
    let set = listeners.get(channel);
    if (!set) {
      set = new Set();
      listeners.set(channel, set);
    }
    set.add(callback);
    return () => {
      set.delete(callback);
    };
  }

  function text(id) {
    const element = document.getElementById(id);
    return element ? element.textContent : null;
  }

  function diagnostics() {
    const status = document.getElementById("status");
    return {
      readyState: document.readyState,
      canvases: document.querySelectorAll("canvas").length,
      audioContexts: audioContexts.map((context) => context.state),
      audioBlocked,
      audioHint: Boolean(hint),
      userActivated: userActivated(),
      statusState: status && status.dataset ? status.dataset.state || null : null,
      statusText: text("statusText"),
      errorText: text("err"),
      delivered,
      bridge: Object.keys(window.openWhisprVisualizer || {}),
    };
  }

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (!message || typeof message !== "object") return;
    if (message.type === "result") {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.ok) entry.resolve(message.value);
      else entry.reject(new Error(message.error || "Request failed"));
    } else if (message.type === "event") {
      const packet = message.packet || {};
      delivered[message.channel] = {
        sequence: packet.sequence,
        state: packet.state,
        hasAudio: Boolean(packet.audio),
      };
      for (const callback of [...(listeners.get(message.channel) || [])]) {
        try {
          callback(message.packet);
        } catch (error) {
          console.error(error);
        }
      }
    } else if (message.type === "diagnostics-request") {
      vscode.postMessage({ type: "diagnostics", id: message.id, data: diagnostics() });
    } else if (message.type === "reconnected") {
      // The page reloads its state in place, keeping its document and any audio unlock.
      window.dispatchEvent(new Event("openwhispr-visualizer-reconnected"));
    }
  });

  const api = {};
  for (const name of manifest.methods) api[name] = (...args) => call(name, args);
  // Local extension action: it does not need the Electron feed or its API manifest.
  api.openVR = () => call("openVR", []);
  for (const [name, channel] of Object.entries(manifest.subscriptions)) {
    api[name] = (callback) => subscribe(channel, callback);
  }
  window.openWhisprVisualizer = Object.freeze(api);
  vscode.postMessage({ type: "shim-ready" });
})();
