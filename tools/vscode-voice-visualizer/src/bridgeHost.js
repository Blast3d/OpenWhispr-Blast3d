"use strict";

const defaultManifest = require("../api-manifest.json");
const { isDockedWorkspace } = require("./controlPanelTab");

const DEFAULT_CONNECT_GRACE_MS = 4000;
const DEFAULT_DIAGNOSTICS_TIMEOUT_MS = 2000;

function silentLogger() {
  return { info() {}, warn() {}, debug() {} };
}

function friendlyError(error) {
  if (error && error.code === "not_connected") {
    return "OpenWhispr is not running, or has not been restarted since the visualizer link was added.";
  }
  return (error && error.message) || "Request failed";
}

// Connects a FeedClient (the link to the app) and a FeedState (page-facing sequence numbers) to any
// number of webviews. A "webview" here is the small subset of the VS Code Webview API it needs:
// `postMessage(message)` and `onDidReceiveMessage(listener)`.
class BridgeHost {
  constructor({ client, state, manifest = defaultManifest, logger, connectGraceMs, openVR, openDashboard, openDockedWorkspace } = {}) {
    this.client = client;
    this.state = state;
    this.manifest = manifest;
    this.logger = logger || silentLogger();
    this.connectGraceMs = connectGraceMs ?? DEFAULT_CONNECT_GRACE_MS;
    this.openVR = openVR;
    this.openDashboard = openDashboard;
    this.openDockedWorkspace = openDockedWorkspace;
    this.views = new Set();
    this.firstWaiters = new Map();
    this.playbackTicket = 0;
    this.diagnosticsId = 0;
    this.connections = 0;
    this.onSnapshot = (event) => this.snapshotReceived(event);
    this.onState = (value) => this.stateChanged(value);
    client.on("snapshot", this.onSnapshot);
    client.on("state", this.onState);
  }

  dispose() {
    this.client.off("snapshot", this.onSnapshot);
    this.client.off("state", this.onState);
    this.views.clear();
  }

  attach(webview) {
    const view = { webview, stale: false, ready: false, diagnostics: new Map() };
    this.views.add(view);
    const subscription = webview.onDidReceiveMessage((message) => this.received(view, message));
    return {
      dispose: () => {
        subscription?.dispose?.();
        this.views.delete(view);
      },
    };
  }

  // --- messages from the page ------------------------------------------------------------

  received(view, message) {
    if (!message || typeof message !== "object") return;
    if (message.type === "call") {
      void this.answer(view, message);
    } else if (message.type === "shim-ready") {
      view.ready = true;
    } else if (message.type === "diagnostics") {
      const waiter = view.diagnostics.get(message.id);
      if (waiter) {
        view.diagnostics.delete(message.id);
        waiter(message.data);
      }
    }
  }

  async answer(view, { id, method, args }) {
    const connection = this.connections;
    try {
      const value = await this.execute(method, method === "openVR" ? args : Array.isArray(args) ? args : []);
      this.post(view, { type: "result", id, ok: true, value });
    } catch (error) {
      this.logger.debug("Visualizer page call failed", { method, code: error?.code });
      this.post(view, { type: "result", id, ok: false, error: friendlyError(error) });
      if (method === "openVR") return;
      // Any failure (not only "not connected": a link dropped mid-request fails differently) earns
      // the page an in-place refresh. If the link already came back while this call was failing,
      // refresh now; otherwise when it next connects. A refresh is harmless if it was not needed.
      if (this.client.state === "connected" && this.connections !== connection) {
        this.post(view, { type: "reconnected" });
      } else {
        view.stale = true;
      }
    }
  }

  async execute(method, args) {
    if (method === "openVR") {
      if (!Array.isArray(args) || args.length !== 0 || typeof this.openVR !== "function") throw new Error("Open VR is unavailable for this request.");
      return this.openVR();
    }
    if (typeof method !== "string" || !this.manifest.methods.includes(method)) {
      throw new Error(`Unknown visualizer method '${method}'`);
    }
    if (this.openDashboard && (method === "openDashboard" ||
        (method === "openWorkspaceDashboard" && args.length === 1 && args[0] === "openwhispr"))) {
      return this.openDashboard();
    }
    if (this.openDockedWorkspace && method === "openWorkspaceDashboard" &&
        args.length === 1 && isDockedWorkspace(args[0])) {
      return this.openDockedWorkspace(args[0]);
    }
    if (method === "getPlayback") return this.playbackForPage();
    await this.client.whenConnected(this.connectGraceMs);
    const result = await this.client.call(method, args);
    const channel = this.manifest.snapshotMethods?.[method];
    return channel ? this.remap(channel, result) : result;
  }

  // A snapshot returned by a call is mapped to page sequence numbers; if it is newer than what the
  // poll loop delivered, the other views get it as an event too.
  remap(channel, snapshot) {
    const { packet, isNew } = this.state.observe(
      channel,
      snapshot,
      this.client.instance ?? "unknown"
    );
    if (isNew) this.broadcast({ type: "event", channel, packet });
    return packet;
  }

  async playbackForPage() {
    await this.client.whenConnected(this.connectGraceMs);
    await this.firstSnapshot("playback");
    const packet = this.state.latest("playback");
    if (!packet) throw Object.assign(new Error("No playback state yet"), { code: "not_connected" });
    return this.withAudio(packet);
  }

  firstSnapshot(channel) {
    if (this.state.latest(channel)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.firstWaiters.get(channel)?.delete(waiter);
        reject(Object.assign(new Error("No playback state yet"), { code: "not_connected" }));
      }, this.connectGraceMs);
      const waiter = () => {
        clearTimeout(timer);
        resolve();
      };
      if (!this.firstWaiters.has(channel)) this.firstWaiters.set(channel, new Set());
      this.firstWaiters.get(channel).add(waiter);
    });
  }

  // For a playing packet, fetch (once) the WAV the page analyses and attach a fresh copy:
  // decodeAudioData detaches the buffer it is given, so every delivery needs its own.
  async withAudio(packet) {
    if (packet.state !== "playing") return packet;
    const generation = this.state.audioGeneration;
    let bytes = this.state.audioFor(packet.id);
    if (!bytes) {
      bytes = await this.client.fetchAudio(packet.id);
      // The clip ended before we could fetch it: report idle rather than a clip we cannot play.
      if (!bytes) return { sequence: packet.sequence, state: "idle" };
      if (!this.state.setAudio(packet.id, bytes, generation)) {
        return { sequence: packet.sequence, state: "idle" };
      }
    }
    return { ...packet, audio: bytes.slice(0) };
  }

  // --- link events -----------------------------------------------------------------------

  snapshotReceived({ channel, snapshot, instance }) {
    const { packet, isNew } = this.state.observe(channel, snapshot, instance);
    const waiters = this.firstWaiters.get(channel);
    if (waiters) {
      for (const waiter of [...waiters]) waiter();
      waiters.clear();
    }
    if (!isNew) return;
    if (channel !== "playback") {
      this.broadcast({ type: "event", channel, packet });
      return;
    }
    const ticket = ++this.playbackTicket;
    if (packet.state !== "playing") this.state.clearAudio();
    this.withAudio(packet).then(
      (withAudio) => {
        if (ticket === this.playbackTicket) {
          this.broadcast({ type: "event", channel: "playback", packet: withAudio });
        }
      },
      (error) => this.logger.warn("Visualizer audio unavailable", { error: error.message })
    );
  }

  // A page whose calls failed while the app was unreachable refreshes in place once it connects.
  // Reloading it instead would forget the click that unlocked its audio.
  stateChanged(value) {
    if (value !== "connected") return;
    this.connections += 1;
    for (const view of this.views) {
      if (!view.stale) continue;
      view.stale = false;
      this.post(view, { type: "reconnected" });
    }
  }

  // --- output ----------------------------------------------------------------------------

  post(view, message) {
    try {
      const outcome = view.webview.postMessage(message);
      if (outcome && typeof outcome.then === "function") outcome.then(undefined, () => {});
    } catch (error) {
      this.logger.debug("Visualizer message could not be delivered", { error: error.message });
    }
  }

  broadcast(message) {
    for (const view of this.views) {
      const audio = message.packet?.audio;
      this.post(
        view,
        audio ? { ...message, packet: { ...message.packet, audio: audio.slice(0) } } : message
      );
    }
  }

  // Asks every attached page what it currently looks like (canvas present, audio context state...).
  async diagnostics(timeoutMs = DEFAULT_DIAGNOSTICS_TIMEOUT_MS) {
    return Promise.all(
      [...this.views].map(
        (view) =>
          new Promise((resolve) => {
            const id = ++this.diagnosticsId;
            const timer = setTimeout(() => {
              view.diagnostics.delete(id);
              resolve({ error: "no response from the page", ready: view.ready });
            }, timeoutMs);
            view.diagnostics.set(id, (data) => {
              clearTimeout(timer);
              resolve({ ...data, ready: view.ready });
            });
            this.post(view, { type: "diagnostics-request", id });
          })
      )
    );
  }
}

module.exports = { BridgeHost };
