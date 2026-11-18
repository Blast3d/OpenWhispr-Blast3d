/* global document, window, addEventListener, dispatchEvent */
(() => {
  "use strict";
  const listeners = new Map([
    ["playback", new Set()],
    ["activity", new Set()],
    ["claude-activity", new Set()],
    ["antigravity-activity", new Set()],
    ["grok-activity", new Set()],
  ]);
  const sequences = new Map();
  const storageKey = "openwhispr.vr.session.v2";
  const credentialPattern = /^[A-Za-z0-9_-]{43}$/u;
  let stopped = false,
    connected = false,
    revision = 0,
    playbackTicket = 0,
    audioCache = null,
    transportState = "waiting",
    transportSequence = -1;
  const controllers = new Set();

  function storedPair() {
    let raw, pair;
    try {
      raw = localStorage.getItem(storageKey);
      if (typeof raw === "string" && raw.length > 0 && raw.length < 512) pair = JSON.parse(raw);
    } catch {}
    if (
      !pair || typeof pair !== "object" || Array.isArray(pair) ||
      Object.keys(pair).sort().join(",") !== "proof,token,version" || pair.version !== 2 ||
      typeof pair.token !== "string" || !credentialPattern.test(pair.token) ||
      typeof pair.proof !== "string" || !credentialPattern.test(pair.proof)
    ) throw Object.assign(new Error("Connect this VR window through its launcher page."), { code: "needs_pairing" });
    return { raw, token: pair.token, proof: pair.proof };
  }
  function accessNotice(error) {
    if (error.code === "needs_pairing" || error.status === 401)
      return "This VR window needs pairing. Open its launcher page to connect.";
    if (error.status === 403)
      return "This VR window's bridge request was blocked. Open its launcher page to check the connection.";
    return "The VR bridge is unavailable. Keep the launcher running, then refresh this page.";
  }

  function notice(message) {
    const show = () => {
      let node = document.getElementById("vrBridgeStatus");
      if (!node) {
        node = document.createElement("p");
        node.id = "vrBridgeStatus";
        node.setAttribute("role", "status");
        node.style.cssText =
          "position:fixed;top:12px;left:12px;z-index:10000;max-width:34rem;color:#ffd5a0;background:#151b26;padding:8px 12px;border-radius:8px;font:14px sans-serif";
        document.body.append(node);
      }
      node.textContent = message;
      node.hidden = !message;
    };
    document.body ? show() : addEventListener("DOMContentLoaded", show, { once: true });
  }
  async function request(url, options = {}, timeout = 15000) {
    const pair = storedPair();
    const controller = new AbortController();
    controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(url, {
        ...options,
        credentials: "omit",
        signal: controller.signal,
        headers: { ...options.headers, "X-OpenWhispr-VR-Session": pair.token, "X-OpenWhispr-VR-Proof": pair.proof },
      });
      if (!response.ok) {
        if (response.status === 401) {
          try { if (localStorage.getItem(storageKey) === pair.raw) localStorage.removeItem(storageKey); } catch {}
        }
        const error = new Error(
          response.status === 401
            ? "Connect this VR window through its launcher page."
            : "The OpenWhispr bridge is unavailable."
        );
        error.status = response.status;
        throw error;
      }
      return response;
    } finally {
      clearTimeout(timer);
      controllers.delete(controller);
    }
  }
  const ready = request("/session").then(
    () => true,
    (error) => {
      notice(accessNotice(error));
      throw error;
    }
  );
  // A page without a valid launch session still renders its world and explains how to connect.
  void ready.catch(() => {});

  function audioStatus(packet, state) {
    if (!Number.isSafeInteger(packet.sequence) || packet.sequence < transportSequence) return;
    transportSequence = packet.sequence;
    if (state !== "idle" || transportState !== "audio-failed") transportState = state;
  }
  async function withAudio(packet) {
    if (packet.state !== "playing") {
      audioCache = null;
      audioStatus(packet, "idle");
      return packet;
    }
    const key = `${packet.sequence}:${packet.id}`;
    if (audioCache?.key !== key) {
      const pending = { key };
      audioStatus(packet, "fetching");
      pending.promise = request(`/api/audio?id=${encodeURIComponent(String(packet.id))}`)
        .then((response) => response.arrayBuffer())
        .then((bytes) => {
          audioStatus(packet, "audio-ready");
          return new Uint8Array(bytes);
        }, (error) => {
          audioStatus(packet, "audio-failed");
          throw error;
        });
      audioCache = pending;
    }
    return { ...packet, audio: await audioCache.promise };
  }
  async function call(method, args) {
    await ready;
    const response = await request(
      "/api/call",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, args }),
      },
      method === "openWorkspaceDashboard" ? 65000 : 15000
    );
    const { result } = await response.json();
    return method === "getPlayback" ? withAudio(result) : result;
  }
  async function workspace(operation, body) {
    await ready;
    const response = await request(`/api/workspace/${operation}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await response.json()).result;
  }
  async function recording(operation) {
    await ready;
    const response = await request(`/api/recording/${operation}`, operation === "status" ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    }, operation === "status" ? 15000 : 120000);
    return (await response.json()).result;
  }
  async function firefox(operation, body) {
    await ready;
    const response = await request(`/api/firefox/${operation}`, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (operation !== "frame") return (await response.json()).result;
    const image = await window.createImageBitmap(await response.blob());
    return { image, width: image.width, height: image.height, sequence: Number(response.headers.get("X-Frame-Sequence")) };
  }
  function subscribe(channel, callback) {
    if (typeof callback !== "function") return () => {};
    listeners.get(channel).add(callback);
    return () => listeners.get(channel).delete(callback);
  }
  function emit(channel, packet) {
    for (const callback of [...listeners.get(channel)]) {
      try {
        callback(packet);
      } catch {}
    }
  }
  function receive(channel, packet) {
    if (
      !packet ||
      !Number.isSafeInteger(packet.sequence) ||
      packet.sequence <= (sequences.get(channel) ?? -1)
    )
      return;
    sequences.set(channel, packet.sequence);
    if (channel !== "playback") {
      emit(channel, packet);
      return;
    }
    const ticket = ++playbackTicket;
    void withAudio(packet).then(
      (value) => {
        if (!stopped && ticket === playbackTicket) emit(channel, value);
      },
      () => {
        if (!stopped && ticket === playbackTicket)
          emit(channel, { sequence: packet.sequence, state: "idle" });
      }
    );
  }
  async function watch() {
    try {
      await ready;
    } catch {
      return;
    }
    while (!stopped) {
      try {
        const response = await request(`/api/events?after=${revision}`, {}, 30000);
        const update = await response.json();
        if (!Number.isSafeInteger(update.revision) || !update.channels)
          throw new Error("Invalid bridge update");
        revision = update.revision;
        const wasConnected = connected;
        connected = update.connected === true;
        notice(
          connected
            ? ""
            : "OpenWhispr is unavailable. Start the desktop app; this world will reconnect."
        );
        for (const channel of listeners.keys())
          if (update.channels[channel]) receive(channel, update.channels[channel]);
        if (!wasConnected && connected)
          dispatchEvent(new Event("openwhispr-visualizer-reconnected"));
        dispatchEvent(
          new CustomEvent("openwhispr-visualizer-connection", { detail: { connected } })
        );
      } catch (error) {
        if (stopped) return;
        connected = false;
        if (error.code === "needs_pairing" || error.status === 401 || error.status === 403) {
          notice(accessNotice(error));
          return;
        }
        notice("The VR bridge is disconnected. Keep the launcher running; this tab will retry.");
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }
  window.openWhisprVisualizer = Object.freeze({
    getPlayback: () => call("getPlayback", []),
    getSettings: () => call("getSettings", []),
    saveSettings: (patch) => call("saveSettings", [patch]),
    getActivity: () => call("getActivity", []),
    selectActivitySession: (id) => call("selectActivitySession", [id]),
    clearActivity: () => call("clearActivity", []),
    getClaudeActivity: () => call("getClaudeActivity", []),
    selectClaudeActivitySession: (id) => call("selectClaudeActivitySession", [id]),
    clearClaudeActivity: () => call("clearClaudeActivity", []),
    getAntigravityActivity: () => call("getAntigravityActivity", []),
    selectAntigravityActivitySession: (id) => call("selectAntigravityActivitySession", [id]),
    clearAntigravityActivity: () => call("clearAntigravityActivity", []),
    getGrokActivity: () => call("getGrokActivity", []),
    selectGrokActivitySession: (id) => call("selectGrokActivitySession", [id]),
    clearGrokActivity: () => call("clearGrokActivity", []),
    openDashboard: () => call("openDashboard", []),
    openWorkspaceDashboard: (id) => call("openWorkspaceDashboard", [id]),
    listWorkspaceFiles: (options) => workspace("list", options),
    readWorkspaceFile: (options) => workspace("read", options),
    getRecordingStatus: () => recording("status"),
    startRecording: () => recording("start"),
    stopRecording: () => recording("stop"),
    getFirefoxStatus: () => firefox("status"),
    openFirefox: () => firefox("open", {}),
    closeFirefox: () => firefox("close", {}),
    getFirefoxFrame: () => firefox("frame"),
    sendFirefoxInput: (input) => firefox("input", input),
    reportVisualizerState: async (state) => {
      await ready;
      const response = await request("/api/client-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state),
      });
      return response.json();
    },
    onPlayback: (callback) => subscribe("playback", callback),
    onActivity: (callback) => subscribe("activity", callback),
    onClaudeActivity: (callback) => subscribe("claude-activity", callback),
    onAntigravityActivity: (callback) => subscribe("antigravity-activity", callback),
    onGrokActivity: (callback) => subscribe("grok-activity", callback),
    get readbackDiagnostics() {
      return Object.freeze({ state: transportState, connected });
    },
    get connected() {
      return connected;
    },
  });
  addEventListener("beforeunload", () => {
    stopped = true;
    ++playbackTicket;
    for (const controller of controllers) controller.abort();
  });
  void watch();
})();
