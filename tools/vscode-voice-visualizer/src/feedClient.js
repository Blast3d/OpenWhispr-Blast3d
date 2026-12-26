"use strict";

const http = require("node:http");
const fs = require("node:fs");
const { EventEmitter } = require("node:events");

const HOST = "127.0.0.1";
const DEFAULT_CHANNELS = ["playback", "activity", "claude-activity", "antigravity-activity", "grok-activity"];
const DEFAULT_BACKOFF_MS = [500, 1000, 2000, 5000, 10000];

function coded(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function silentLogger() {
  return { info() {}, warn() {}, debug() {} };
}

// Talks to the OpenWhispr visualizer link (src/helpers/visualizerLink.js in the app). It reads the
// discovery file on every attempt, so an app restart (new port and token) is picked up by itself.
class FeedClient extends EventEmitter {
  constructor(options = {}) {
    super();
    if (!options.linkFile) throw new TypeError("FeedClient needs a linkFile");
    this.linkFile = options.linkFile;
    this.waitMs = options.waitMs ?? 25000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 10000;
    this.backoffMs =
      Array.isArray(options.backoffMs) && options.backoffMs.length
        ? options.backoffMs
        : DEFAULT_BACKOFF_MS;
    this.channels = options.channels || DEFAULT_CHANNELS;
    this.logger = options.logger || silentLogger();
    this.state = "disconnected";
    this.instance = null;
    this.link = null;
    this.running = false;
    this.loop = null;
    this.stopping = null;
    this.controller = null;
    this.wake = null;
  }

  setState(next) {
    if (this.state === next) return;
    this.state = next;
    this.emit("state", next);
  }

  // A start issued while a stop is still finishing waits for it, so the old loop can never be
  // revived by the new `running` flag and two loops never poll at once.
  start() {
    if (this.stopping) return this.stopping.then(() => this.start());
    if (this.running) return Promise.resolve();
    this.running = true;
    this.controller = new AbortController();
    this.loop = this.run().catch((error) => {
      this.logger.warn("Visualizer feed loop ended unexpectedly", { error: error.message });
    });
    return Promise.resolve();
  }

  // Overlapping stop() calls share one shutdown, and none resolves before the loop has finished.
  stop() {
    if (this.stopping) return this.stopping;
    if (!this.running) return Promise.resolve();
    this.running = false;
    this.controller.abort();
    this.wake?.();
    const loop = this.loop;
    this.stopping = (async () => {
      await loop;
      this.loop = null;
      this.link = null;
      this.instance = null;
      this.setState("disconnected");
    })().finally(() => {
      this.stopping = null;
    });
    return this.stopping;
  }

  whenConnected(timeoutMs) {
    if (this.state === "connected") return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off("state", onState);
        reject(coded("not_connected", "OpenWhispr visualizer link is not connected"));
      }, timeoutMs);
      const onState = (state) => {
        if (state !== "connected") return;
        clearTimeout(timer);
        this.off("state", onState);
        resolve();
      };
      this.on("state", onState);
    });
  }

  async run() {
    let failures = 0;
    while (this.running) {
      try {
        const link = this.readLink();
        this.setState("connecting");
        await this.request(link, "GET", "/v1/health", { timeoutMs: this.requestTimeoutMs });
        failures = 0;
        this.link = link;
        this.setState("connected");
        await this.poll(link);
      } catch (error) {
        if (!this.running) break;
        this.logger.debug("Visualizer link unavailable", {
          code: error.code,
          message: error.message,
        });
      }
      if (!this.running) break;
      this.link = null;
      this.instance = null;
      this.setState("disconnected");
      const delay = this.backoffMs[Math.min(failures, this.backoffMs.length - 1)];
      failures += 1;
      await this.sleep(delay);
    }
  }

  sleep(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      this.wake = done;
      function done() {
        clearTimeout(timer);
        resolve();
      }
    }).finally(() => {
      this.wake = null;
    });
  }

  readLink() {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(this.linkFile, "utf8"));
    } catch {
      throw coded("invalid_link_file", "The visualizer link file is missing or unreadable");
    }
    const validPort = Number.isInteger(data?.port) && data.port > 0 && data.port < 65536;
    if (!validPort || typeof data.token !== "string" || !data.token) {
      throw coded("invalid_link_file", "The visualizer link file is invalid");
    }
    return { port: data.port, token: data.token };
  }

  async poll(link) {
    let cursors = {};
    let instance = null;
    while (this.running) {
      const query = new URLSearchParams();
      if (instance) query.set("instance", instance);
      for (const channel of this.channels) {
        if (cursors[channel] !== undefined) query.set(channel, String(cursors[channel]));
        else if (channel === "spotify" || channel === "commands") query.set(channel, "-1");
      }
      query.set("wait", String(this.waitMs));
      const body = await this.request(link, "GET", `/v1/changes?${query}`, {
        timeoutMs: this.waitMs + this.requestTimeoutMs,
      });
      if (typeof body?.instance !== "string")
        throw coded("protocol_error", "Missing link instance");
      if (instance !== null && body.instance !== instance) cursors = {};
      instance = body.instance;
      this.instance = instance;
      for (const channel of this.channels) {
        const snapshot = body.channels?.[channel];
        if (!snapshot) continue;
        if (!Number.isFinite(snapshot.sequence)) {
          throw coded("protocol_error", `Channel ${channel} has no sequence`);
        }
        cursors[channel] = snapshot.sequence;
        this.emit("snapshot", { channel, snapshot, instance });
      }
    }
  }

  async call(method, args = []) {
    if (this.state !== "connected" || !this.link) {
      throw coded("not_connected", "OpenWhispr visualizer link is not connected");
    }
    const response = await this.request(this.link, "POST", "/v1/call", {
      body: { method, args },
      timeoutMs: method === "openWorkspaceDashboard" ? 60000 : this.requestTimeoutMs,
    });
    return response?.result;
  }

  async fetchAudio(id) {
    if (this.state !== "connected" || !this.link) {
      throw coded("not_connected", "OpenWhispr visualizer link is not connected");
    }
    try {
      const bytes = await this.request(this.link, "GET", `/v1/audio?id=${encodeURIComponent(id)}`, {
        timeoutMs: this.requestTimeoutMs,
        binary: true,
      });
      return bytes;
    } catch (error) {
      if (error.code === "http_404") return null;
      throw error;
    }
  }

  // One request per connection: loopback is cheap and a restarted app cannot leave a stale socket.
  request(link, method, requestPath, { body, timeoutMs, binary = false, panelFrame } = {}) {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const headers = { Authorization: `Bearer ${link.token}` };
      if (panelFrame) headers["X-Panel-Frame"] = panelFrame;
      if (payload) {
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = payload.length;
      }
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(value);
      };
      const req = http.request(
        {
          host: HOST,
          port: link.port,
          method,
          path: requestPath,
          headers,
          agent: false,
          signal: this.controller?.signal,
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("error", (error) => finish(reject, error));
          res.on("end", () => {
            const raw = Buffer.concat(chunks);
            if (res.statusCode !== 200) {
              let message = `HTTP ${res.statusCode}`;
              try {
                message = JSON.parse(raw.toString("utf8"))?.error?.message || message;
              } catch {
                // Keep the status line when the body is not JSON.
              }
              return finish(reject, coded(`http_${res.statusCode}`, message));
            }
            if (binary) {
              return finish(
                resolve,
                raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
              );
            }
            try {
              finish(resolve, JSON.parse(raw.toString("utf8")));
            } catch {
              finish(reject, coded("protocol_error", "The link returned invalid JSON"));
            }
          });
        }
      );
      const timer = setTimeout(() => {
        finish(reject, coded("timeout", `Request to the visualizer link timed out`));
        req.destroy();
      }, timeoutMs);
      req.on("error", (error) => finish(reject, error));
      if (payload) req.write(payload);
      req.end();
    });
  }
}

module.exports = { FeedClient };
