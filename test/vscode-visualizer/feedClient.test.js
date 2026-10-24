"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FeedClient } = require("../../tools/vscode-voice-visualizer/src/feedClient");

function waitFor(predicate, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      Promise.resolve()
        .then(() => predicate())
        .then((ok) => {
          if (ok) {
            resolve(undefined);
            return;
          }
          if (Date.now() - started >= timeoutMs) {
            reject(new Error("waitFor timed out"));
            return;
          }
          setTimeout(tick, 5);
        }, reject);
    };
    tick();
  });
}

function capturingLogger() {
  const lines = [];
  const record =
    (level) =>
    (...args) => {
      lines.push({ level, args });
    };
  return {
    info: record("info"),
    warn: record("warn"),
    debug: record("debug"),
    lines,
  };
}

function writeLinkFile(linkFile, { port, token, instance }) {
  const payload = JSON.stringify({
    version: 1,
    port,
    token,
    instance,
    pid: process.pid,
    startedAt: new Date().toISOString(),
  });
  const tmp = `${linkFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, payload);
  fs.renameSync(tmp, linkFile);
}

function createFakeServer({ token, instance, failMode = null }) {
  const snapshots = {
    playback: { sequence: 1, state: "idle" },
    activity: { sequence: 1, entries: [], sessions: [], selectedSessionId: null, autoSelect: true },
    "claude-activity": {
      sequence: 1,
      entries: [],
      sessions: [],
      selectedSessionId: null,
      autoSelect: true,
    },
  };
  const waiters = [];
  const stats = { changesWaiting: 0, callCount: 0, audioCount: 0, healthCount: 0, queries: [] };
  let currentToken = token;
  let currentInstance = instance;
  let currentFail = failMode;
  let audioStore = null;

  function channelChanged(query, name) {
    if (query.instance !== currentInstance) {
      return true;
    }
    if (query[name] === undefined) {
      return true;
    }
    return String(snapshots[name].sequence) !== String(query[name]);
  }

  function changedChannels(query) {
    const out = {};
    for (const name of Object.keys(snapshots)) {
      if (channelChanged(query, name)) {
        out[name] = snapshots[name];
      }
    }
    return out;
  }

  function parseQuery(url) {
    const u = new URL(url, "http://127.0.0.1");
    const q = {};
    for (const [k, v] of u.searchParams.entries()) {
      q[k] = v;
    }
    return { pathname: u.pathname, query: q };
  }

  function json(res, status, body) {
    const text = JSON.stringify(body);
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(text);
  }

  function authorize(req, res) {
    const header = req.headers.authorization || "";
    const expected = `Bearer ${currentToken}`;
    if (header !== expected) {
      json(res, 401, { error: { code: "unauthorized", message: "unauthorized" } });
      return false;
    }
    return true;
  }

  function flushWaiters() {
    const pending = waiters.splice(0);
    stats.changesWaiting = 0;
    for (const waiter of pending) {
      if (waiter.done) {
        continue;
      }
      waiter.done = true;
      clearTimeout(waiter.timer);
      const channels = changedChannels(waiter.query);
      json(waiter.res, 200, { instance: currentInstance, channels });
    }
  }

  const server = http.createServer((req, res) => {
    if (currentFail === "drop") {
      req.socket.destroy();
      return;
    }
    if (currentFail === 500) {
      json(res, 500, { error: { code: "server_error", message: "boom" } });
      return;
    }
    if (currentFail === 401) {
      json(res, 401, { error: { code: "unauthorized", message: "nope" } });
      return;
    }
    if (!authorize(req, res)) {
      return;
    }
    const { pathname, query } = parseQuery(req.url);

    if (req.method === "GET" && pathname === "/v1/health") {
      stats.healthCount += 1;
      json(res, 200, { ok: true, version: 1, instance: currentInstance });
      return;
    }

    if (req.method === "GET" && pathname === "/v1/changes") {
      stats.queries.push({ ...query });
      const channels = changedChannels(query);
      if (Object.keys(channels).length > 0) {
        json(res, 200, { instance: currentInstance, channels });
        return;
      }
      const wait = Number(query.wait);
      const waitMs = Number.isFinite(wait) && wait > 0 ? wait : 0;
      if (waitMs === 0) {
        json(res, 200, { instance: currentInstance, channels: {} });
        return;
      }
      const waiter = { req, res, query, done: false, timer: null };
      waiter.timer = setTimeout(() => {
        if (waiter.done) {
          return;
        }
        waiter.done = true;
        stats.changesWaiting -= 1;
        const idx = waiters.indexOf(waiter);
        if (idx >= 0) {
          waiters.splice(idx, 1);
        }
        json(res, 200, { instance: currentInstance, channels: {} });
      }, waitMs);
      req.on("close", () => {
        if (waiter.done) {
          return;
        }
        waiter.done = true;
        clearTimeout(waiter.timer);
        stats.changesWaiting -= 1;
        const idx = waiters.indexOf(waiter);
        if (idx >= 0) {
          waiters.splice(idx, 1);
        }
      });
      waiters.push(waiter);
      stats.changesWaiting += 1;
      return;
    }

    if (req.method === "GET" && pathname === "/v1/audio") {
      stats.audioCount += 1;
      const id = query.id;
      if (!id) {
        json(res, 400, { error: { code: "validation_error", message: "id required" } });
        return;
      }
      if (audioStore && String(audioStore.id) === String(id)) {
        res.writeHead(200, {
          "Content-Type": "audio/wav",
          "Content-Length": audioStore.bytes.length,
        });
        res.end(audioStore.bytes);
        return;
      }
      json(res, 404, { error: { code: "not_found", message: "not found" } });
      return;
    }

    if (req.method === "POST" && pathname === "/v1/call") {
      stats.callCount += 1;
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        let body;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          json(res, 400, { error: { code: "validation_error", message: "invalid json" } });
          return;
        }
        if (body && body.forceStatus) {
          json(res, body.forceStatus, {
            error: { code: `http_${body.forceStatus}`, message: "forced" },
          });
          return;
        }
        if (!body || typeof body.method !== "string") {
          json(res, 400, { error: { code: "validation_error", message: "bad body" } });
          return;
        }
        if (body.method === "unknown") {
          json(res, 404, { error: { code: "unknown_method", message: "unknown" } });
          return;
        }
        if (body.method === "hang") {
          return;
        }
        json(res, 200, { result: { method: body.method, args: body.args || [] } });
      });
      return;
    }

    json(res, 404, { error: { code: "not_found", message: "not found" } });
  });

  return {
    stats,
    snapshots,
    setFail(mode) {
      currentFail = mode;
    },
    setAudio(id, bytes) {
      audioStore = { id, bytes };
    },
    publish(channel, snapshot) {
      snapshots[channel] = snapshot;
      flushWaiters();
    },
    setIdentity({ token: nextToken, instance: nextInstance }) {
      currentToken = nextToken;
      currentInstance = nextInstance;
    },
    listen() {
      return new Promise((resolve, reject) => {
        server.listen(0, "127.0.0.1", (err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve(server.address().port);
        });
      });
    },
    close() {
      flushWaiters();
      return new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

function clientOptions(linkFile, logger) {
  return {
    linkFile,
    waitMs: 150,
    requestTimeoutMs: 600,
    backoffMs: [20, 40, 80],
    logger,
    channels: ["playback", "activity", "claude-activity"],
  };
}

function assertTokenNeverLogged(logger, token) {
  for (const line of logger.lines) {
    const text = JSON.stringify(line.args);
    assert.equal(text.includes(token), false);
  }
}

test("dashboard startup has a bounded longer call timeout without slowing state or audio requests", async () => {
  const client = new FeedClient({ linkFile: "unused-test-link" });
  client.state = "connected";
  client.link = {};
  const calls = [];
  client.request = async (_link, _method, route, options) => {
    calls.push({ route, options });
    return { result: { success: true } };
  };
  await client.call("openWorkspaceDashboard", ["brain"]);
  await client.call("getSettings");
  await client.fetchAudio("clip");
  assert.equal(calls[0].options.timeoutMs, 60000);
  assert.equal(calls[1].options.timeoutMs, 10000);
  assert.equal(calls[2].options.timeoutMs, 10000);
});

test("initial state is disconnected; start resolves without waiting", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  const client = new FeedClient(clientOptions(linkFile, logger));
  t.after(async () => {
    await client.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  assert.equal(client.state, "disconnected");
  const started = Date.now();
  await client.start();
  assert.ok(Date.now() - started < 50);
});

test("connecting then connected with state events and no duplicates", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  const client = new FeedClient(clientOptions(linkFile, logger));
  const states = [];
  client.on("state", (value) => states.push(value));
  t.after(async () => {
    await client.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await client.start();
  await waitFor(() => client.state === "connected", 2000);
  assert.deepEqual(states, ["connecting", "connected"]);
  await waitFor(() => fake.stats.changesWaiting >= 1, 2000);
  assert.equal(client.state, "connected");
  assertTokenNeverLogged(logger, "tok-a");
});

test("first changes request has no cursors; snapshots emitted per channel", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  const client = new FeedClient(clientOptions(linkFile, logger));
  const events = [];
  client.on("snapshot", (payload) => events.push(payload));
  t.after(async () => {
    await client.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await client.start();
  await waitFor(() => events.length >= 3, 2000);
  const first = fake.stats.queries[0];
  assert.equal(first.instance, undefined);
  for (const channel of ["playback", "activity", "claude-activity"]) {
    assert.equal(first[channel], undefined);
  }
  assert.equal(first.wait, "150");
  const channels = events.map((e) => e.channel).sort();
  assert.deepEqual(channels, ["activity", "claude-activity", "playback"]);
  for (const event of events) {
    assert.equal(event.instance, "inst-a");
    assert.ok(event.snapshot);
    assert.equal(typeof event.snapshot.sequence, "number");
  }
});

test("subsequent requests carry last snapshot.sequence cursors; unchanged not re-emitted", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  const client = new FeedClient(clientOptions(linkFile, logger));
  const events = [];
  client.on("snapshot", (payload) => events.push(payload));
  t.after(async () => {
    await client.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await client.start();
  await waitFor(() => events.length >= 3, 2000);
  const countAfterFirst = events.length;
  await waitFor(() => fake.stats.changesWaiting >= 1, 2000);
  const waiting = fake.stats.queries[fake.stats.queries.length - 1];
  assert.equal(waiting.instance, "inst-a");
  assert.equal(waiting.playback, "1");
  assert.equal(waiting.activity, "1");
  assert.equal(waiting["claude-activity"], "1");
  fake.publish("playback", { sequence: 2, state: "idle" });
  await waitFor(() => events.length === countAfterFirst + 1, 2000);
  await waitFor(() => fake.stats.changesWaiting >= 1, 2000);
  assert.equal(fake.stats.queries[fake.stats.queries.length - 1].playback, "2");
  const last = events[events.length - 1];
  assert.equal(last.channel, "playback");
  assert.equal(last.snapshot.sequence, 2);
  const playbackEvents = events.filter((e) => e.channel === "playback");
  assert.equal(playbackEvents.length, 2);
  const activityEvents = events.filter((e) => e.channel === "activity");
  assert.equal(activityEvents.length, 1);
});

test("invalid or missing link file leads to disconnected and retry", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  const client = new FeedClient(clientOptions(linkFile, logger));
  const states = [];
  client.on("state", (value) => states.push(value));
  t.after(async () => {
    await client.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await client.start();
  // The contract reads the link file before "connecting", so with no usable file the client
  // stays disconnected, keeps retrying, and never reaches the server.
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(client.state, "disconnected");
  assert.equal(fake.stats.healthCount, 0);
  fs.writeFileSync(linkFile, "{ not json");
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(client.state, "disconnected");
  assert.equal(fake.stats.healthCount, 0);
  fs.writeFileSync(linkFile, JSON.stringify({ port: "nope", token: "tok-a" }));
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(client.state, "disconnected");
  assert.equal(fake.stats.healthCount, 0);
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  await waitFor(() => client.state === "connected", 2000);
  assert.ok(fake.stats.healthCount >= 1);
  assertTokenNeverLogged(logger, "tok-a");
});

test("server 500 then reconnect without cursors", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  const client = new FeedClient(clientOptions(linkFile, logger));
  const events = [];
  client.on("snapshot", (payload) => events.push(payload));
  t.after(async () => {
    await client.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await client.start();
  await waitFor(() => client.state === "connected" && events.length >= 3, 2000);
  fake.setFail(500);
  await waitFor(() => client.state === "disconnected", 2000);
  fake.setFail(null);
  const count = events.length;
  await waitFor(() => client.state === "connected", 2000);
  await waitFor(() => events.length > count, 2000);
  const after = events
    .slice(count)
    .map((e) => e.channel)
    .sort();
  assert.ok(after.includes("playback"));
  assert.ok(after.includes("activity"));
  assert.ok(after.includes("claude-activity"));
});

test("401 and dropped socket disconnect then reconnect", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  const client = new FeedClient(clientOptions(linkFile, logger));
  t.after(async () => {
    await client.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await client.start();
  await waitFor(() => client.state === "connected", 2000);
  fake.setFail(401);
  await waitFor(() => client.state === "disconnected", 2000);
  fake.setFail("drop");
  await waitFor(() => true, 80).catch(() => undefined);
  fake.setFail(null);
  await waitFor(() => client.state === "connected", 2000);
});

test("restarted server on new port and token is picked up from rewritten link file", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake1 = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port1 = await fake1.listen();
  writeLinkFile(linkFile, { port: port1, token: "tok-a", instance: "inst-a" });
  const client = new FeedClient(clientOptions(linkFile, logger));
  t.after(async () => {
    await client.stop();
    await fake1.close().catch(() => undefined);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await client.start();
  await waitFor(() => client.state === "connected", 2000);
  await fake1.close();
  await waitFor(() => client.state === "disconnected", 2000);

  const fake2 = createFakeServer({ token: "tok-b", instance: "inst-b" });
  t.after(async () => {
    await fake2.close();
  });
  const port2 = await fake2.listen();
  writeLinkFile(linkFile, { port: port2, token: "tok-b", instance: "inst-b" });
  await waitFor(() => client.state === "connected" && client.instance === "inst-b", 2000);
  assertTokenNeverLogged(logger, "tok-a");
  assertTokenNeverLogged(logger, "tok-b");
});

test("call resolves result; not_connected without sending; http errors and timeout", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  const client = new FeedClient(clientOptions(linkFile, logger));
  t.after(async () => {
    await client.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  let notConnected;
  try {
    await client.call("getPlayback");
  } catch (err) {
    notConnected = err;
  }
  assert.equal(notConnected.code, "not_connected");
  assert.equal(fake.stats.callCount, 0);

  await client.start();
  await waitFor(() => client.state === "connected", 2000);
  const result = await client.call("getPlayback", []);
  assert.deepEqual(result, { method: "getPlayback", args: [] });

  let httpErr;
  try {
    await client.call("unknown");
  } catch (err) {
    httpErr = err;
  }
  assert.equal(httpErr.code, "http_404");

  let timed;
  try {
    await client.call("hang");
  } catch (err) {
    timed = err;
  }
  assert.equal(timed.code, "timeout");
});

test("fetchAudio resolves ArrayBuffer bytes or null on 404", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  const bytes = Buffer.from([9, 8, 7, 6]);
  fake.setAudio("play-1", bytes);
  const client = new FeedClient(clientOptions(linkFile, logger));
  t.after(async () => {
    await client.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await client.start();
  await waitFor(() => client.state === "connected", 2000);
  const buf = await client.fetchAudio("play-1");
  assert.ok(buf instanceof ArrayBuffer);
  assert.deepEqual(Buffer.from(buf), bytes);
  const missing = await client.fetchAudio("nope");
  assert.equal(missing, null);
});

test("stop aborts a waiting long poll, resolves, and no events fire afterwards", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  const client = new FeedClient(clientOptions(linkFile, logger));
  let afterStop = 0;
  const onState = () => {
    afterStop += 1;
  };
  t.after(async () => {
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await client.start();
  await waitFor(() => fake.stats.changesWaiting >= 1, 2000);
  await client.stop();
  client.on("state", onState);
  client.on("snapshot", onState);
  await waitFor(() => fake.stats.changesWaiting === 0, 500).catch(() => undefined);
  assert.equal(afterStop, 0);
});

test("start twice runs one loop; one waiting changes request at a time", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const logger = capturingLogger();
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  const client = new FeedClient(clientOptions(linkFile, logger));
  t.after(async () => {
    await client.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await client.start();
  await client.start();
  await waitFor(() => fake.stats.changesWaiting === 1, 2000);
  await waitFor(() => fake.stats.changesWaiting <= 1, 200);
  assert.equal(fake.stats.changesWaiting, 1);
  assertTokenNeverLogged(logger, "tok-a");
});

// --- stop/start races (added after the independent review) ------------------------------------

async function connectedClient(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-client-"));
  const linkFile = path.join(dir, "visualizer-link.json");
  const fake = createFakeServer({ token: "tok-a", instance: "inst-a" });
  const port = await fake.listen();
  writeLinkFile(linkFile, { port, token: "tok-a", instance: "inst-a" });
  const client = new FeedClient(clientOptions(linkFile, capturingLogger()));
  t.after(async () => {
    await client.stop();
    await fake.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await client.start();
  await waitFor(() => client.state === "connected" && fake.stats.changesWaiting >= 1, 2000);
  return { client, fake };
}

test("overlapping stop() calls share one shutdown; no state event after they resolve", async (t) => {
  const { client } = await connectedClient(t);
  const states = [];
  client.on("state", (value) => states.push(value));
  const first = client.stop();
  const second = client.stop();
  await second;
  assert.equal(client.state, "disconnected", "the second stop resolves only after shutdown");
  const seen = states.length;
  await first;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(states.length, seen, "no state events after stop resolved");
  assert.deepEqual(states, ["disconnected"]);
});

test("a start issued while a stop is finishing runs exactly one loop", async (t) => {
  const { client, fake } = await connectedClient(t);
  const stopping = client.stop();
  const starting = client.start();
  await Promise.all([stopping, starting]);
  await waitFor(() => client.state === "connected" && fake.stats.changesWaiting >= 1, 2000);
  // Several poll cycles (waitMs 150): a revived old loop would show up as a second waiter.
  let maxWaiting = 0;
  const began = Date.now();
  while (Date.now() - began < 500) {
    maxWaiting = Math.max(maxWaiting, fake.stats.changesWaiting);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(maxWaiting, 1);
  assert.equal(client.state, "connected");
});
