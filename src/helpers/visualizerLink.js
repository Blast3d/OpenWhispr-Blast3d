const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

// Loopback link that lets a client outside Electron (the VS Code extension) drive the same page
// bridge the visualizer window gets from its preload. See the "visualizer link" contract in
// tools/vscode-voice-visualizer/README.md. The full control panel uses a separate local credential.

const HOST = "127.0.0.1";
const PORT_RANGE_START = 8220;
const PORT_RANGE_END = 8239;
const LINK_FILE_VERSION = 1;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_DRAIN_BYTES = 2 * 1024 * 1024;
const MAX_ACTIVITY_ENTRIES = 80;
const MAX_SESSION_ID_CHARS = 128;
const DEFAULT_POLL_MS = 100;
const DEFAULT_MAX_WAIT_MS = 30000;
const DEFAULT_MAX_WAITERS = 8;
const DEFAULT_REQUEST_TIMEOUT_MS = 15000;
const REPLACE_RETRIES = 3;
const REPLACE_RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const CHANNELS = [
  "playback",
  "activity",
  "claude-activity",
  "antigravity-activity",
  "grok-activity",
];
const ACTIVITY_CHANNELS = ["activity", "claude-activity", "antigravity-activity", "grok-activity"];
const SUBSCRIPTIONS = {
  onPlayback: "playback",
  onSpotify: "spotify",
  onCommands: "commands",
  onActivity: "activity",
  onClaudeActivity: "claude-activity",
  onAntigravityActivity: "antigravity-activity",
  onGrokActivity: "grok-activity",
};
const METHODS = [
  "getPlayback",
  "getSettings",
  "saveSettings",
  "getActivity",
  "selectActivitySession",
  "clearActivity",
  "getClaudeActivity",
  "selectClaudeActivitySession",
  "clearClaudeActivity",
  "getAntigravityActivity",
  "selectAntigravityActivitySession",
  "clearAntigravityActivity",
  "getGrokActivity",
  "selectGrokActivitySession",
  "clearGrokActivity",
  "openDashboard",
  "openWorkspaceDashboard",
  "getMissionSummary",
  "getTeamMix",
  "listTeamMixRuns",
  "saveTeamMix",
];
const SAVE_FAILED = "Could not save visualizer controls.";

function defaultLinkFile() {
  return path.join(os.homedir(), ".openwhispr", "visualizer-link.json");
}

function requestedPanelSize(query) {
  if (query.size === 0) return undefined; // An observer leaves the active editor's layout alone.
  if (query.size === 1 && query.get("size") === "desktop") return null;
  const width = Number(query.get("width"));
  const height = Number(query.get("height"));
  if (query.size !== 2 || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 1 || height < 1 || width > 8192 || height > 8192 || width * height > 9000000) {
    throw validation("Invalid control panel viewport.");
  }
  return { width, height };
}

function silentLogger() {
  return { info() {}, warn() {}, debug() {} };
}

function defaultLogger() {
  try {
    return require("./debugLogger");
  } catch {
    return silentLogger();
  }
}

function emptyFeed() {
  const snapshot = () => ({
    sequence: 0,
    entries: [],
    sessions: [],
    selectedSessionId: null,
    autoSelect: true,
  });
  return { snapshot, selectSession: () => false, clear() {}, on() {}, off() {} };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validation(message) {
  const error = new Error(message);
  error.status = 400;
  error.code = "validation_error";
  return error;
}

function wirePlayback(snapshot) {
  const { audio, ...rest } = snapshot || { state: "idle" };
  if (rest.state === "playing" && audio && typeof audio.byteLength === "number") {
    rest.audioBytes = audio.byteLength;
  }
  return rest;
}

function wireActivity(snapshot) {
  const entries = Array.isArray(snapshot?.entries)
    ? snapshot.entries.slice(-MAX_ACTIVITY_ENTRIES)
    : [];
  return { ...snapshot, entries };
}

function sendJson(res, status, payload, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(body);
}

function sendError(res, status, code, message, headers) {
  sendJson(res, status, { error: { code, message } }, headers);
}

// A rejected request may still be streaming a body; closing the socket stops the upload instead of
// reading and discarding it.
function sendRejection(res, status, code, message) {
  sendError(res, status, code, message, { Connection: "close" });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let received = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      received += chunk.length;
      if (received > MAX_DRAIN_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      if (received > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on("end", () => resolve({ tooLarge, raw: Buffer.concat(chunks).toString("utf8") }));
    req.on("error", reject);
    req.on("close", () => {
      if (!req.complete) reject(new Error("Request aborted"));
    });
  });
}

class VisualizerLink {
  constructor(source, options = {}) {
    this.source = source;
    this.options = options;
    this.linkFile = options.linkFile || defaultLinkFile();
    this.panelLinkFile = path.join(path.dirname(this.linkFile), "control-panel-link.json");
    this.panelToken = null;
    this.pollIntervalMs = options.pollIntervalMs || DEFAULT_POLL_MS;
    this.maxWaitMs = options.maxWaitMs || DEFAULT_MAX_WAIT_MS;
    this.maxWaiters = options.maxWaiters || DEFAULT_MAX_WAITERS;
    this.requestTimeoutMs = options.requestTimeoutMs || DEFAULT_REQUEST_TIMEOUT_MS;
    this.logger = options.logger || defaultLogger();
    this.port = null;
    this.instance = null;
    this.token = null;
    this.server = null;
    this.feeds = null;
    this.feedSubscriptions = [];
    this.waiters = new Set();
    this.pollTimer = null;
    this.startPromise = null;
    this.stopPromise = null;
    this.handlers = this.buildHandlers();
  }

  // Idempotent while running. A start issued while a stop is still closing the server waits for it
  // and then binds a fresh link, rather than resolving with the one being torn down.
  start() {
    if (this.stopPromise) return this.stopPromise.then(() => this.start());
    if (!this.startPromise) {
      this.startPromise = this.begin().catch(async (error) => {
        await this.release();
        this.startPromise = null;
        throw error;
      });
    }
    return this.startPromise;
  }

  async begin() {
    this.feeds = this.resolveFeeds();
    this.token = crypto.randomBytes(32).toString("hex");
    if (this.options.controlPanel) this.panelToken = crypto.randomBytes(32).toString("hex");
    this.instance = crypto.randomUUID();
    // Bounds how long a client may take to send its request (a stalled body); the long poll is a
    // bodiless GET, so waiting for a change is unaffected. Node only enforces the timeout when its
    // connection check runs (every 30 s by default), so the check interval is brought in line.
    this.server = http.createServer(
      {
        requestTimeout: this.requestTimeoutMs,
        headersTimeout: Math.min(this.requestTimeoutMs, 10000),
        connectionsCheckingInterval: Math.max(50, Math.min(5000, this.requestTimeoutMs)),
      },
      (req, res) => {
        this.handle(req, res).catch((error) => {
          this.logger.warn("Visualizer link request failed", { error: error.message });
          if (!res.headersSent) sendError(res, 500, "internal_error", "Internal server error");
          else res.destroy();
        });
      }
    );
    this.port = await this.listen();
    if (this.source.commands) {
      const listener = () => this.notify(["commands"]);
      this.source.commands.on("changed", listener);
      this.feedSubscriptions.push(() => this.source.commands.off("changed", listener));
    }
    const spotify = this.source.spotify;
    if (spotify) {
      const listener = () => this.notify(["spotify"]);
      spotify.on("changed", listener);
      this.feedSubscriptions.push(() => {
        clearTimeout(this.spotifyTimeout);
        spotify.off("changed", listener);
        spotify.watch(this, false);
      });
    }
    for (const name of ACTIVITY_CHANNELS) {
      const feed = this.feeds[name];
      const listener = () => this.notify([name]);
      feed.on("changed", listener);
      this.feedSubscriptions.push(() => feed.off("changed", listener));
    }
    await this.writeLinkFile();
    if (this.panelToken) {
      try {
        await this.writeLinkFile(this.panelLinkFile, this.panelToken);
      } catch (error) {
        this.panelToken = null;
        this.removeLinkFile(this.panelLinkFile);
        this.logger.warn("Control panel link unavailable", { error: error.message });
      }
    }
    this.logger.info("Visualizer link started", { port: this.port });
    return { port: this.port, instance: this.instance, linkFile: this.linkFile };
  }

  listen() {
    const { port } = this.options;
    const candidates =
      typeof port === "number"
        ? [port]
        : Array.from(
            { length: PORT_RANGE_END - PORT_RANGE_START + 1 },
            (_, i) => PORT_RANGE_START + i
          );
    const attempt = (index) =>
      new Promise((resolve, reject) => {
        const onError = (error) => {
          this.server.removeListener("listening", onListening);
          if (error.code === "EADDRINUSE" && index + 1 < candidates.length) {
            resolve(attempt(index + 1));
          } else reject(error);
        };
        const onListening = () => {
          this.server.removeListener("error", onError);
          resolve(this.server.address().port);
        };
        this.server.once("error", onError);
        this.server.once("listening", onListening);
        this.server.listen(candidates[index], HOST);
      });
    return attempt(0);
  }

  resolveFeeds() {
    const provided = this.options.feeds || {};
    const feeds = {};
    for (const name of ACTIVITY_CHANNELS) feeds[name] = provided[name] || this.defaultFeed(name);
    return feeds;
  }

  defaultFeed(name) {
    try {
      if (name === "activity") return require("./codexActivity").codexActivity;
      if (name === "claude-activity") return require("./claudeActivity").claudeActivity;
      if (name === "antigravity-activity")
        return require("./antigravityActivity").antigravityActivity;
      return require("./grokActivity").grokActivity;
    } catch (error) {
      // The playback channel stays useful when an optional activity feed cannot load.
      this.logger.warn("Visualizer link activity feed unavailable", {
        feed: name,
        error: error.message,
      });
      return emptyFeed();
    }
  }

  async writeLinkFile(linkFile = this.linkFile, token = this.token) {
    const directory = path.dirname(linkFile);
    fs.mkdirSync(directory, { recursive: true });
    const payload = JSON.stringify({
      version: LINK_FILE_VERSION,
      port: this.port,
      token,
      instance: this.instance,
      pid: process.pid,
      startedAt: new Date().toISOString(),
    });
    const temporaryPath = `${linkFile}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, payload, { mode: 0o600 });
      await this.replaceLinkFile(temporaryPath, payload, linkFile);
    } finally {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
  }

  // Windows will not replace a file another process holds open (antivirus, an indexer, a reader
  // caught mid-read): retry briefly, then write in place. A reader that catches a partial write
  // treats the file as invalid and tries again.
  async replaceLinkFile(temporaryPath, payload, linkFile) {
    for (let attempt = 0; attempt <= REPLACE_RETRIES; attempt += 1) {
      try {
        fs.renameSync(temporaryPath, linkFile);
        return;
      } catch (error) {
        if (!REPLACE_RETRY_CODES.has(error.code)) throw error;
        if (attempt < REPLACE_RETRIES) await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
    fs.writeFileSync(linkFile, payload, { mode: 0o600 });
  }

  removeLinkFile(linkFile = this.linkFile) {
    try {
      const current = JSON.parse(fs.readFileSync(linkFile, "utf8"));
      if (current?.instance === this.instance) fs.unlinkSync(linkFile);
    } catch {
      // Missing or unreadable: nothing of ours to remove.
    }
  }

  // Overlapping stop() calls share one shutdown.
  stop() {
    if (this.stopPromise) return this.stopPromise;
    const started = this.startPromise;
    if (!started) return Promise.resolve();
    this.stopPromise = (async () => {
      await started.catch(() => {});
      this.startPromise = null;
      await this.release();
    })().finally(() => {
      this.stopPromise = null;
    });
    return this.stopPromise;
  }

  async release() {
    for (const unsubscribe of this.feedSubscriptions.splice(0)) unsubscribe();
    for (const waiter of [...this.waiters]) waiter.settle({});
    this.stopPolling();
    if (this.instance) this.removeLinkFile();
    if (this.panelToken) this.removeLinkFile(this.panelLinkFile);
    this.panelToken = null;
    this.options.controlPanel?.dispose();
    const server = this.server;
    this.server = null;
    if (server) {
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    }
    this.port = null;
  }

  // --- request handling -------------------------------------------------------------------

  async handle(req, res) {
    const remote = req.socket?.remoteAddress;
    if (!remote || !LOOPBACK_ADDRESSES.has(remote)) {
      return sendRejection(res, 403, "forbidden", "Forbidden");
    }
    // Browsers always send Origin; the extension host never does.
    if (req.headers.origin !== undefined) {
      return sendRejection(res, 403, "forbidden_origin", "Forbidden origin");
    }
    if (req.headers.host !== `${HOST}:${this.port}`) {
      return sendRejection(res, 403, "forbidden_host", "Forbidden host");
    }
    const url = new URL(req.url || "/", `http://${HOST}:${this.port}`);
    const panelRoute = url.pathname.startsWith("/v1/control-panel/");
    const token = panelRoute ? this.panelToken : this.token;
    const authorization = Buffer.from(
      typeof req.headers.authorization === "string" ? req.headers.authorization : ""
    );
    const expected = Buffer.from(`Bearer ${token}`);
    if (
      !token ||
      authorization.length !== expected.length ||
      !crypto.timingSafeEqual(authorization, expected)
    ) {
      return sendRejection(res, 401, "unauthorized", "Unauthorized");
    }

    const key = `${req.method} ${url.pathname}`;
    switch (key) {
      case "GET /v1/health":
        return sendJson(res, 200, { ok: true, version: 1, instance: this.instance });
      case "GET /v1/manifest":
        return sendJson(res, 200, {
          version: 1,
          methods: [...METHODS],
          subscriptions: { ...SUBSCRIPTIONS },
          channels: [...CHANNELS, "spotify", "commands"],
        });
      case "GET /v1/changes":
        return this.changes(req, res, url.searchParams);
      case "GET /v1/audio":
        return this.audio(res, url.searchParams);
      case "POST /v1/call":
        return this.call(req, res);
      case "GET /v1/control-panel/frame":
      case "POST /v1/control-panel/input":
      case "POST /v1/control-panel/workspace":
        return this.controlPanelRequest(req, res, url);
      default:
        return sendError(res, 404, "not_found", "Not found");
    }
  }

  async controlPanelRequest(req, res, url) {
    try {
      const panel = this.options.controlPanel;
      if (req.method === "GET") {
        // Older clients and servers both keep the original JPEG contract.
        const format = req.headers["x-panel-frame"];
        const cursor = /^png(?::[a-f0-9-]{36})?$/.test(format) ? format.slice(4) : undefined;
        return sendJson(res, 200, await panel.frame(requestedPanelSize(url.searchParams), cursor));
      }
      const body = await this.readJson(req);
      if (url.pathname === "/v1/control-panel/workspace") {
        if (!isPlainObject(body) || Object.keys(body).length !== 1 || typeof body.id !== "string") {
          throw validation("Expected one workspace dashboard ID.");
        }
        return sendJson(res, 200, await this.source.dashboards.openDocked(body.id));
      }
      if (!isPlainObject(body) || typeof body.instance !== "string" || !isPlainObject(body.event)) {
        throw validation("Expected a control panel frame id and input event.");
      }
      return sendJson(res, 200, await panel.input(body));
    } catch (error) {
      if (error.status) return sendError(res, error.status, error.code, error.message);
      return sendError(res, 503, "panel_unavailable", "OpenWhispr could not access its control panel.");
    }
  }

  wire(channel) {
    if (channel === "commands") return this.source.commands.packet;
    if (channel === "spotify") return this.source.spotify.packet;
    return channel === "playback"
      ? wirePlayback(this.source.snapshot())
      : wireActivity(this.feeds[channel].snapshot());
  }

  audio(res, query) {
    const id = query.get("id");
    if (!id) return sendError(res, 400, "validation_error", "Query parameter 'id' is required");
    const snapshot = this.source.snapshot();
    const audio = snapshot?.audio;
    if (snapshot?.state !== "playing" || !audio || String(snapshot.id) !== id) {
      return sendError(res, 404, "not_found", "No audio for that playback");
    }
    const bytes = Buffer.isBuffer(audio)
      ? audio
      : Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength);
    res.writeHead(200, {
      "Content-Type": "audio/wav",
      "Content-Length": bytes.length,
      "Cache-Control": "no-store",
    });
    res.end(bytes);
  }

  changes(req, res, query) {
    const waitRaw = Number(query.get("wait"));
    const wait = Number.isFinite(waitRaw) && waitRaw > 0 ? Math.min(waitRaw, this.maxWaitMs) : 0;
    const sameInstance = query.get("instance") === this.instance;
    const cursors = {};
    // Only upgraded clients send this cursor. Sending an unsolicited channel
    // would cause legacy long-poll clients to reconnect in a tight loop.
    const music = this.source.spotify && query.has("spotify");
    if (music) {
      this.source.spotify.watch(this, true);
      clearTimeout(this.spotifyTimeout);
      this.spotifyTimeout = setTimeout(() => this.source.spotify.watch(this, false), wait + 5000);
      this.spotifyTimeout.unref?.();
    }
    const requested = [...CHANNELS];
    if (music) requested.push("spotify");
    if (this.source.commands && query.has("commands")) requested.push("commands");
    for (const channel of requested) cursors[channel] = sameInstance ? query.get(channel) : null;

    const collect = () => {
      const channels = {};
      for (const channel of requested) {
        const snapshot = this.wire(channel);
        if (cursors[channel] === null || String(snapshot.sequence) !== cursors[channel]) {
          channels[channel] = snapshot;
        }
      }
      return channels;
    };
    const respond = (channels) => {
      if (!res.writableEnded && !res.destroyed) {
        sendJson(res, 200, { instance: this.instance, channels });
      }
    };

    const immediate = collect();
    if (wait === 0 || Object.keys(immediate).length > 0) return respond(immediate);
    if (this.waiters.size >= this.maxWaiters) {
      return sendError(res, 429, "too_many_waiters", "Too many waiting requests");
    }

    const finish = () => {
      if (waiter.done) return false;
      waiter.done = true;
      clearTimeout(waiter.timer);
      this.waiters.delete(waiter);
      if (this.waiters.size === 0) this.stopPolling();
      return true;
    };
    const fail = (error) => {
      this.logger.warn("Visualizer link change check failed", { error: error.message });
      if (!res.writableEnded && !res.destroyed) {
        if (!res.headersSent) sendError(res, 500, "internal_error", "Internal server error");
        else res.destroy();
      }
    };
    const waiter = {
      timer: null,
      done: false,
      settle: (override) => {
        if (!finish()) return;
        try {
          respond(override ?? collect());
        } catch (error) {
          fail(error);
        }
      },
      fail: (error) => {
        if (finish()) fail(error);
      },
      check: (channels) => {
        if (waiter.done) return;
        const changed = channels.some((channel) => {
          if (!(channel in cursors)) return false;
          const current = this.wire(channel);
          return cursors[channel] === null || String(current.sequence) !== cursors[channel];
        });
        if (changed) waiter.settle();
      },
    };
    waiter.timer = setTimeout(() => waiter.settle(), wait);
    waiter.timer.unref?.();
    res.once("close", finish);
    this.waiters.add(waiter);
    this.startPolling();
  }

  startPolling() {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => this.notify(["playback"]), this.pollIntervalMs);
    this.pollTimer.unref?.();
  }

  stopPolling() {
    if (!this.pollTimer) return;
    clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  notify(channels) {
    for (const waiter of [...this.waiters]) {
      try {
        waiter.check(channels);
      } catch (error) {
        waiter.fail(error);
      }
    }
  }

  async readJson(req) {
    try {
      const { tooLarge, raw } = await readBody(req);
      if (tooLarge) throw new Error("Request body too large");
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      if (error.message === "Request body too large") {
        throw Object.assign(error, { status: 413, code: "payload_too_large" });
      }
      throw validation("Invalid JSON payload");
    }
  }

  async call(req, res) {
    let body;
    try {
      body = await this.readJson(req);
    } catch (error) {
      return sendError(res, error.status, error.code, error.message);
    }
    if (!isPlainObject(body) || typeof body.method !== "string") {
      return sendError(res, 400, "validation_error", "Expected { method, args }");
    }
    if (body.args !== undefined && !Array.isArray(body.args)) {
      return sendError(res, 400, "validation_error", "'args' must be an array");
    }
    if (!Object.hasOwn(this.handlers, body.method)) {
      return sendError(res, 404, "unknown_method", `Unknown method '${body.method}'`);
    }
    try {
      const result = await this.handlers[body.method](body.args || []);
      return sendJson(res, 200, { result });
    } catch (error) {
      if (error.status === 400) return sendError(res, 400, error.code, error.message);
      throw error;
    }
  }

  buildHandlers() {
    const sessionId = (value) => {
      if (value !== null && (typeof value !== "string" || value.length > MAX_SESSION_ID_CHARS)) {
        throw validation("Session id must be null or a string of at most 128 characters");
      }
      return value;
    };
    const handlers = {
      getPlayback: () => this.wire("playback"),
      getSettings: () => this.source.settings.snapshot(),
      saveSettings: ([patch]) => {
        if (!isPlainObject(patch)) throw validation("Settings patch must be an object");
        try {
          const settings = this.source.saveSettings
            ? this.source.saveSettings(patch)
            : this.source.settings.update(patch);
          return { success: true, settings };
        } catch (error) {
          this.logger.warn("Visualizer controls could not be saved", { error: error.message });
          return { success: false, error: SAVE_FAILED };
        }
      },
      openDashboard: async () => {
        try {
          await this.source.windowManager.createControlPanelWindow();
          return { success: true };
        } catch (error) {
          this.logger.warn("Visualizer link could not open the dashboard", {
            error: error.message,
          });
          return { success: false };
        }
      },
      openWorkspaceDashboard: (args) => {
        if (args.length !== 1) throw validation("Choose one named dashboard.");
        return this.source.openWorkspaceDashboard(args[0]);
      },
      getMissionSummary: (args) => {
        if (args.length > 1) throw validation("Provide at most one worker id.");
        return this.source.getMissionSummary(...args);
      },
      getTeamMix: (args) => {
        if (args.length > 1) throw validation("Provide at most one run id.");
        return this.source.teamMix.get(args[0]);
      },
      listTeamMixRuns: (args) => {
        if (args.length !== 0) throw validation("Listing runs takes no arguments.");
        return this.source.teamMix.runs();
      },
      saveTeamMix: (args) => {
        if (args.length !== 1) throw validation("Provide one team mix change.");
        return this.source.teamMix.save(args[0]);
      },
    };
    const feedMethods = {
      activity: ["getActivity", "selectActivitySession", "clearActivity"],
      "claude-activity": [
        "getClaudeActivity",
        "selectClaudeActivitySession",
        "clearClaudeActivity",
      ],
      "antigravity-activity": [
        "getAntigravityActivity",
        "selectAntigravityActivitySession",
        "clearAntigravityActivity",
      ],
      "grok-activity": ["getGrokActivity", "selectGrokActivitySession", "clearGrokActivity"],
    };
    for (const [channel, [get, select, clear]] of Object.entries(feedMethods)) {
      handlers[get] = () => this.wire(channel);
      handlers[select] = ([id]) => {
        this.feeds[channel].selectSession(sessionId(id));
        return this.wire(channel);
      };
      handlers[clear] = () => {
        this.feeds[channel].clear();
        return this.wire(channel);
      };
    }
    return handlers;
  }
}

module.exports = VisualizerLink;
module.exports.defaultLinkFile = defaultLinkFile;
module.exports.MANIFEST = Object.freeze({
  version: 1,
  methods: METHODS,
  subscriptions: SUBSCRIPTIONS,
  channels: CHANNELS,
});
