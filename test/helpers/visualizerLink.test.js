const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { EventEmitter } = require("node:events");
const VisualizerLink = require("../../src/helpers/visualizerLink");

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
const SUBSCRIPTIONS = {
  onPlayback: "playback",
  onSpotify: "spotify",
  onCommands: "commands",
  onActivity: "activity",
  onClaudeActivity: "claude-activity",
  onAntigravityActivity: "antigravity-activity",
  onGrokActivity: "grok-activity",
};
const CHANNELS = [
  "playback",
  "activity",
  "claude-activity",
  "antigravity-activity",
  "grok-activity",
];

class FakeFeed extends EventEmitter {
  constructor() {
    super();
    this.sequence = 0;
    this.entries = [];
    this.sessions = [{ id: "session-1" }];
    this.selectedSessionId = null;
    this.autoSelect = true;
    this.calls = [];
  }

  snapshot() {
    return {
      sequence: this.sequence,
      entries: this.entries.slice(),
      sessions: this.sessions.slice(),
      selectedSessionId: this.selectedSessionId,
      autoSelect: this.autoSelect,
    };
  }

  changed() {
    this.sequence += 1;
    this.emit("changed", this.snapshot());
  }

  selectSession(id) {
    this.calls.push(["selectSession", id]);
    this.selectedSessionId = id;
    this.changed();
  }

  clear() {
    this.calls.push(["clear"]);
    this.entries = [];
    this.changed();
  }
}

function makeSource() {
  return {
    sequence: 0,
    state: "idle",
    id: "clip-1",
    audio: Buffer.from([82, 73, 70, 70, 0, 127, 128, 255, 87, 65, 86, 69]),
    startedAt: 1700000000000,
    durationMs: 1000,
    text: "Test clip",
    speakerRole: "main",
    snapshotObservers: [],
    workspaceOpens: [],
    openWorkspaceDashboard(id) {
      this.workspaceOpens.push(id);
      return { success: true };
    },
    snapshot() {
      const result =
        this.state === "playing"
          ? {
              sequence: this.sequence,
              state: this.state,
              id: this.id,
              audio: this.audio,
              startedAt: this.startedAt,
              durationMs: this.durationMs,
              text: this.text,
              speakerRole: this.speakerRole,
            }
          : { sequence: this.sequence, state: this.state };
      for (const resolve of this.snapshotObservers.splice(0)) {
        resolve();
      }
      return result;
    },
    settings: {
      value: { gain: 1 },
      calls: [],
      shouldThrow: false,
      snapshot() {
        this.calls.push(["snapshot"]);
        return { ...this.value };
      },
      update(patch) {
        this.calls.push(["update", patch]);
        if (this.shouldThrow) {
          throw new Error("Deliberate settings failure");
        }
        this.value = { ...this.value, ...patch };
        return { ...this.value };
      },
    },
    windowManager: {
      calls: [],
      shouldReject: false,
      async createControlPanelWindow() {
        this.calls.push(["createControlPanelWindow"]);
        if (this.shouldReject) {
          throw new Error("Deliberate dashboard failure");
        }
      },
    },
  };
}

async function fixture(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "visualizer-link-"));
  const source = makeSource();
  if (options.spotify) source.spotify = options.spotify;
  if (options.commands) source.commands = options.commands;
  const feeds = {
    activity: new FakeFeed(),
    "claude-activity": new FakeFeed(),
    "antigravity-activity": new FakeFeed(),
    "grok-activity": new FakeFeed(),
  };
  const link = new VisualizerLink(source, {
    ...options,
    port: 0,
    linkFile: path.join(directory, "nested", "visualizer-link.json"),
    feeds,
    logger: { info() {}, warn() {}, debug() {} },
    pollIntervalMs: 5,
    maxWaitMs: 300,
  });
  t.after(async () => {
    try {
      await link.stop();
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
  const info = await link.start();
  return { link, info, source, feeds, directory };
}

function request(link, { method = "GET", path = "/v1/health", headers = {}, body, token } = {}) {
  const requestHeaders = new Headers(headers);
  if (!requestHeaders.has("host")) {
    requestHeaders.set("host", `127.0.0.1:${link.port}`);
  }
  if (token !== null && !requestHeaders.has("authorization")) {
    const bearer =
      token === undefined ? JSON.parse(fs.readFileSync(link.linkFile, "utf8")).token : token;
    requestHeaders.set("authorization", `Bearer ${bearer}`);
  }

  let client;
  const promise = new Promise((resolve, reject) => {
    client = http.request(
      {
        hostname: "127.0.0.1",
        port: link.port,
        method,
        path,
        headers: Object.fromEntries(requestHeaders),
        agent: false,
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => {
          const bytes = Buffer.concat(chunks);
          const result = {
            status: response.statusCode,
            headers: response.headers,
            text: bytes.toString("latin1"),
          };
          try {
            result.json = JSON.parse(bytes.toString("utf8"));
          } catch {
            // Audio and malformed response bodies have no json property.
          }
          resolve(result);
        });
      }
    );
    client.on("error", reject);
    client.end(body);
  });
  promise.client = client;
  return promise;
}

async function within(promise, milliseconds = 750) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Response deadline exceeded")), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function assertJson(response) {
  assert.equal(response.headers["content-type"], "application/json; charset=utf-8");
  assert.ok(Object.hasOwn(response, "json"));
}

function assertError(response, status, code) {
  assert.equal(response.status, status);
  assertJson(response);
  assert.deepEqual(Object.keys(response.json).sort(), ["error"]);
  assert.deepEqual(Object.keys(response.json.error).sort(), ["code", "message"]);
  assert.equal(response.json.error.code, code);
  assert.equal(typeof response.json.error.message, "string");
}

test("mission counts and worker details share the authenticated feed and accept one selector at most", async (t) => {
  const { link, source } = await fixture(t);
  const calls = [];
  source.getMissionSummary = (...args) => {
    calls.push(args);
    return { working: 2 };
  };
  const call = (args, token) =>
    request(link, {
      method: "POST",
      path: "/v1/call",
      body: JSON.stringify({ method: "getMissionSummary", args }),
      token,
    });
  const id = "a".repeat(32);
  assertError(await call([], null), 401, "unauthorized");
  assertError(await call([id, {}]), 400, "validation_error");
  assert.deepEqual((await call([])).json.result, { working: 2 });
  assert.deepEqual((await call([id])).json.result, { working: 2 });
  assert.deepEqual(calls, [[], [id]]);
});

test("authenticated workspace dashboard calls forward one selector and reject extra launch input", async (t) => {
  const { link, source } = await fixture(t);
  const call = (args, token) =>
    request(link, {
      method: "POST",
      path: "/v1/call",
      body: JSON.stringify({ method: "openWorkspaceDashboard", args }),
      token,
    });
  assertError(await call(["brain"], null), 401, "unauthorized");
  for (const args of [
    [],
    ["brain", "file:///C:/arbitrary.html"],
    ["brain", { executable: "calc.exe" }],
  ]) {
    assertError(await call(args), 400, "validation_error");
  }
  assert.deepEqual(source.workspaceOpens, []);
  const response = await call(["brain"]);
  assert.equal(response.status, 200);
  assert.deepEqual(response.json.result, { success: true });
  assert.deepEqual(source.workspaceOpens, ["brain"]);
});

function wirePlayback(source) {
  const { audio, ...snapshot } = source.snapshot();
  if (snapshot.state === "playing") {
    snapshot.audioBytes = audio.length;
  }
  return snapshot;
}

function wireFeed(feed) {
  const snapshot = feed.snapshot();
  return { ...snapshot, entries: snapshot.entries.slice(-80) };
}

function changesPath(context, wait, instance = context.link.instance) {
  const query = new URLSearchParams({
    instance,
    playback: String(context.source.sequence),
    activity: String(context.feeds.activity.sequence),
    "claude-activity": String(context.feeds["claude-activity"].sequence),
    "antigravity-activity": String(context.feeds["antigravity-activity"].sequence),
    "grok-activity": String(context.feeds["grok-activity"].sequence),
  });
  if (wait !== undefined) {
    query.set("wait", String(wait));
  }
  return `/v1/changes?${query}`;
}

function assertChanges(response, link, channels) {
  assert.equal(response.status, 200);
  assertJson(response);
  assert.deepEqual(response.json, { instance: link.instance, channels });
}

// A waiter that is only released by its own timeout would still return the changed channel, so
// wake-up tests also pin how quickly the response arrives (the wait is 300 ms).
function assertPromptly(changedAt, limitMs = 150) {
  const elapsed = Date.now() - changedAt;
  assert.ok(elapsed < limitMs, `Expected a prompt wake-up, but the response took ${elapsed} ms`);
}

async function beginWait(context, wait = 300) {
  const observed = new Promise((resolve) => {
    context.source.snapshotObservers.push(resolve);
  });
  let settled = false;
  const pending = request(context.link, { path: changesPath(context, wait) });
  pending.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    }
  );
  await within(
    Promise.race([
      observed,
      pending.then(() => {
        throw new Error("Matching cursors returned before entering a wait");
      }),
    ])
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, "The matching request must still be pending");
  return { pending };
}

test("docked workspace selections use the panel credential and accept one page ID", async (t) => {
  const { link, source } = await fixture(t, { controlPanel: { dispose() {} } });
  const ids = [];
  source.dashboards = { openDocked: (id) => { ids.push(id); return { success: true }; } };
  const token = JSON.parse(fs.readFileSync(link.panelLinkFile, "utf8")).token;
  const options = { path: "/v1/control-panel/workspace", method: "POST", body: '{"id":"tasks"}' };
  assert.equal((await request(link, options)).status, 401);
  assert.equal((await request(link, { ...options, token, headers: { origin: "http://localhost" } })).status, 403);
  assert.equal((await request(link, { ...options, token, body: '{"id":"tasks","show":true}' })).status, 400);
  assert.deepEqual((await request(link, { ...options, token })).json, { success: true });
  assert.deepEqual(ids, ["tasks"]);
  assert.deepEqual(source.workspaceOpens, []);
});

test("control panel frames and input require their own local credential", async (t) => {
  const received = [];
  const frame = { width: 640, height: 480, instance: "rendered-panel", data: "image" };
  const panel = {
    frame: async () => frame,
    input: async (body) => { received.push(body); return { ok: true }; },
    dispose() {},
  };
  const { link } = await fixture(t, { controlPanel: panel });
  const discovery = JSON.parse(fs.readFileSync(link.panelLinkFile, "utf8"));
  const route = "/v1/control-panel/frame";
  const token = discovery.token;
  assert.equal(discovery.port, link.port);
  assert.equal((await request(link, { path: route })).status, 401);
  assert.equal((await request(link, { path: "/v1/health", token })).status, 401);
  assert.equal((await request(link, { path: route, headers: { origin: "http://localhost" }, token })).status, 403);
  assert.deepEqual((await request(link, { path: route, token })).json, frame);
  const input = { instance: frame.instance, event: { kind: "text", text: "abc" } };
  const options = { path: "/v1/control-panel/input", method: "POST", body: JSON.stringify(input) };
  assert.equal((await request(link, options)).status, 401);
  assert.equal((await request(link, { ...options, token, body: "invalid" })).status, 400);
  assert.deepEqual((await request(link, { ...options, token })).json, { ok: true });
  assert.deepEqual(received, [input]);
  await link.stop();
  assert.equal(fs.existsSync(link.panelLinkFile), false);
});

test("control panel frame polls can observe, request editor dimensions or restore the desktop size", async (t) => {
  const sizes = [];
  const { link } = await fixture(t, { controlPanel: {
    frame(size) { sizes.push(size); return {}; },
    dispose() {},
  } });
  const { token } = JSON.parse(fs.readFileSync(link.panelLinkFile, "utf8"));
  const path = "/v1/control-panel/frame";
  for (const query of ["", "?width=1398&height=1190", "?size=desktop"]) {
    assert.equal((await request(link, { path: path + query, token })).status, 200);
  }
  assert.deepEqual(sizes, [undefined, { width: 1398, height: 1190 }, null]);
  for (const query of ["?width=10", "?width=-1&height=18", "?width=8192&height=8192",
    "?width=20&height=20.5", "?width=10&width=11&height=12", "?size=other"]) {
    assert.equal((await request(link, { path: path + query, token })).status, 400);
  }
});

function call(link, method, args) {
  return request(link, {
    method: "POST",
    path: "/v1/call",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args === undefined ? { method } : { method, args }),
  });
}

function assertResult(response, result) {
  assert.equal(response.status, 200);
  assertJson(response);
  assert.deepEqual(response.json, { result });
}

test("discovery, idempotent start, stop cleanup, and refused requests", async (t) => {
  const { link, info } = await fixture(t);
  const discovery = JSON.parse(fs.readFileSync(link.linkFile, "utf8"));

  assert.deepEqual(info, {
    port: link.port,
    instance: link.instance,
    linkFile: link.linkFile,
  });
  assert.deepEqual(await link.start(), info);
  assert.deepEqual(JSON.parse(fs.readFileSync(link.linkFile, "utf8")), discovery);
  assert.equal(discovery.version, 1);
  assert.equal(typeof discovery.port, "number");
  assert.ok(Number.isInteger(discovery.port));
  assert.ok(discovery.port > 0 && discovery.port <= 65535);
  assert.equal(discovery.port, link.port);
  assert.match(discovery.token, /^[0-9a-f]{64}$/);
  assert.match(
    discovery.instance,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );
  assert.equal(discovery.instance, link.instance);
  assert.equal(typeof discovery.pid, "number");
  assert.equal(discovery.pid, process.pid);
  assert.equal(typeof discovery.startedAt, "string");
  assert.ok(Number.isFinite(Date.parse(discovery.startedAt)));

  if (process.platform !== "win32") {
    assert.equal(fs.statSync(link.linkFile).mode & 0o777, 0o600);
  }

  await link.stop();
  assert.equal(fs.existsSync(link.linkFile), false);
  await link.stop();
  await assert.rejects(
    within(request(link, { token: discovery.token })),
    (error) => error.code === "ECONNREFUSED"
  );
});

test("stop preserves a discovery file owned by a different instance", async (t) => {
  const { link } = await fixture(t);
  const discovery = JSON.parse(fs.readFileSync(link.linkFile, "utf8"));
  const replacement = {
    ...discovery,
    instance:
      discovery.instance === "00000000-0000-4000-8000-000000000001"
        ? "00000000-0000-4000-8000-000000000002"
        : "00000000-0000-4000-8000-000000000001",
  };
  fs.writeFileSync(link.linkFile, JSON.stringify(replacement));
  await link.stop();
  assert.deepEqual(JSON.parse(fs.readFileSync(link.linkFile, "utf8")), replacement);
});

test("admission rejects credentials, Origin, and foreign Host before routing", async (t) => {
  const { link } = await fixture(t);
  const token = JSON.parse(fs.readFileSync(link.linkFile, "utf8")).token;
  const wrongToken = `${token[0] === "0" ? "1" : "0"}${token.slice(1)}`;

  for (const badToken of [null, wrongToken, "short"]) {
    assertError(await request(link, { path: "/v1/changes", token: badToken }), 401, "unauthorized");
  }
  assertError(
    await request(link, { headers: { Origin: "https://example.invalid" } }),
    403,
    "forbidden_origin"
  );
  assertError(await request(link, { headers: { Origin: "" } }), 403, "forbidden_origin");
  assertError(
    await request(link, { headers: { Host: `localhost:${link.port}` } }),
    403,
    "forbidden_host"
  );
  assertError(
    await request(link, {
      token: null,
      headers: { Origin: "https://example.invalid", Host: "foreign.invalid" },
    }),
    403,
    "forbidden_origin"
  );
  assertError(
    await request(link, { token: null, headers: { Host: "foreign.invalid" } }),
    403,
    "forbidden_host"
  );
  assertError(await request(link, { token: null, path: "/unknown" }), 401, "unauthorized");
  assertError(await request(link, { path: "/unknown" }), 404, "not_found");

  for (const route of ["/v1/health", "/v1/manifest", "/v1/changes", "/v1/audio"]) {
    assertError(await request(link, { method: "POST", path: route }), 404, "not_found");
  }
  assertError(await request(link, { path: "/v1/call" }), 404, "not_found");
});

test("health and manifest publish the contracted content", async (t) => {
  const { link } = await fixture(t);
  const health = await request(link);
  assert.equal(health.status, 200);
  assertJson(health);
  assert.deepEqual(health.json, { ok: true, version: 1, instance: link.instance });

  const manifest = await request(link, { path: "/v1/manifest" });
  assert.equal(manifest.status, 200);
  assertJson(manifest);
  assert.deepEqual(Object.keys(manifest.json).sort(), [
    "channels",
    "methods",
    "subscriptions",
    "version",
  ]);
  assert.equal(manifest.json.version, 1);
  assert.deepEqual([...manifest.json.methods].sort(), [...METHODS].sort());
  assert.deepEqual(manifest.json.subscriptions, SUBSCRIPTIONS);
  assert.deepEqual([...manifest.json.channels].sort(), [...CHANNELS, "spotify", "commands"].sort());
});

test("command visibility wakes only an authenticated dock that opted in", async (t) => {
  const commands = Object.assign(new EventEmitter(), { packet: { sequence: 0, show: false } });
  const context = await fixture(t, { commands });
  const { link } = context;
  const path = changesPath(context, 0) + "&commands=-1";
  assertError(await request(link, { path, token: null }), 401, "unauthorized");
  assertChanges(await request(link, { path }), link, { commands: commands.packet });
  const waiting = new Promise(resolve => context.source.snapshotObservers.push(resolve));
  const pending = request(link, { path: changesPath(context, 300) + "&commands=0" });
  await waiting;
  commands.packet = { sequence: 1, show: true, at: Date.now() };
  commands.emit("changed", commands.packet);
  assertChanges(await pending, link, { commands: commands.packet });
  assertChanges(await request(link, { path: changesPath(context, 0) }), link, {});
  await link.stop();
  assert.equal(commands.listenerCount("changed"), 0);
});

test("only authenticated music subscribers start the meter or receive band events", async (t) => {
  const spotify = Object.assign(new EventEmitter(), {
    packet: {sequence:0,bands:null},
    watch(view, active) { this.view = active ? view : null; },
  });
  const context = await fixture(t, { spotify });
  const { link } = context;
  const path = changesPath(context, 0);
  assertError(await request(link, {path:path+"&spotify=-1",token:null}),401,"unauthorized");
  assertChanges(await request(link,{path}),link,{});
  assert.equal(spotify.view, undefined);
  assertChanges(await request(link,{path:path+"&spotify=-1"}),link,{spotify:spotify.packet});
  assert.equal(spotify.view,link);
  const waiting = new Promise(resolve=>context.source.snapshotObservers.push(resolve));
  const wake = request(link,{path:changesPath(context,300)+"&spotify=0"});
  await waiting;
  spotify.packet={sequence:1,bands:Array(32).fill(95)};
  spotify.emit("changed", spotify.packet);
  assertChanges(await wake,link,{spotify:spotify.packet});
  assertChanges(await request(link,{path}),link,{});
  await link.stop();
  assert.equal(spotify.view,null);
  assert.equal(spotify.listenerCount("changed"),0);
});

test("initial changes include all channels with bounded entries and audio metadata", async (t) => {
  const context = await fixture(t);
  const { link, source, feeds } = context;
  source.state = "playing";
  source.sequence += 1;
  for (const feed of Object.values(feeds)) {
    feed.entries = Array.from({ length: 95 }, (_, index) => ({ id: `entry-${index}` }));
    feed.changed();
  }

  const expected = {
    playback: wirePlayback(source),
    activity: wireFeed(feeds.activity),
    "claude-activity": wireFeed(feeds["claude-activity"]),
    "antigravity-activity": wireFeed(feeds["antigravity-activity"]),
    "grok-activity": wireFeed(feeds["grok-activity"]),
  };
  const response = await request(link, { path: "/v1/changes" });
  assertChanges(response, link, expected);
  assert.equal(Object.hasOwn(response.json.channels.playback, "audio"), false);
  assert.equal(response.json.channels.playback.audioBytes, source.audio.length);
  assert.equal(response.json.channels.activity.entries.length, 80);
  assert.equal(response.json.channels["claude-activity"].entries.length, 80);

  const differentInstance =
    link.instance === "00000000-0000-4000-8000-000000000001"
      ? "00000000-0000-4000-8000-000000000002"
      : "00000000-0000-4000-8000-000000000001";
  assertChanges(
    await request(link, { path: changesPath(context, 0, differentInstance) }),
    link,
    expected
  );
});

test("absent or unequal channel cursors return only those channels", async (t) => {
  const context = await fixture(t);
  const url = new URL(changesPath(context, 0), "http://127.0.0.1");
  url.searchParams.delete("activity");
  url.searchParams.set("playback", "00");
  assertChanges(
    await request(context.link, { path: `${url.pathname}${url.search}` }),
    context.link,
    {
      playback: wirePlayback(context.source),
      activity: wireFeed(context.feeds.activity),
    }
  );
});

test("matching cursors wait and time out with no changed channels", async (t) => {
  const context = await fixture(t);
  const { pending } = await beginWait(context, 60);
  assertChanges(await within(pending), context.link, {});
});

test("excessive wait is clamped to maxWaitMs", async (t) => {
  const context = await fixture(t);
  const { pending } = await beginWait(context, 10000);
  assertChanges(await within(pending, 750), context.link, {});
});

test("absent, invalid, negative, and zero waits return empty channels promptly", async (t) => {
  const context = await fixture(t);
  for (const wait of [undefined, "not-a-number", -1, 0]) {
    const response = await within(request(context.link, { path: changesPath(context, wait) }), 150);
    assertChanges(response, context.link, {});
  }
});

for (const channel of ["activity", "claude-activity", "antigravity-activity", "grok-activity"]) {
  test(`${channel} changes wake a matching waiter`, async (t) => {
    const context = await fixture(t);
    const { pending } = await beginWait(context);
    const changedAt = Date.now();
    context.feeds[channel].entries.push({ id: "new-entry" });
    context.feeds[channel].changed();
    assertChanges(await within(pending), context.link, {
      [channel]: wireFeed(context.feeds[channel]),
    });
    assertPromptly(changedAt);
  });
}

test("a playback sequence change wakes a matching waiter", async (t) => {
  const context = await fixture(t);
  const { pending } = await beginWait(context);
  const changedAt = Date.now();
  context.source.state = "playing";
  context.source.sequence += 1;
  assertChanges(await within(pending), context.link, {
    playback: wirePlayback(context.source),
  });
  assertPromptly(changedAt);
});

test("maxWaiters rejects a second waiter while the first can still complete", async (t) => {
  const context = await fixture(t, { maxWaiters: 1 });
  const { pending } = await beginWait(context);
  assertError(
    await request(context.link, { path: changesPath(context, 300) }),
    429,
    "too_many_waiters"
  );
  context.feeds.activity.changed();
  assertChanges(await within(pending), context.link, {
    activity: wireFeed(context.feeds.activity),
  });
});

test("disconnecting a waiting client frees its slot", async (t) => {
  const context = await fixture(t, { maxWaiters: 1 });
  const { pending } = await beginWait(context);
  const aborted = assert.rejects(pending);
  pending.client.destroy(new Error("Deliberate client abort"));
  await aborted;

  // A client-side close and the server's close event are asynchronous. Retry
  // only rejected attempts, ending before the original wait could time out.
  const deadline = Date.now() + 150;
  let response;
  do {
    response = await within(request(context.link, { path: changesPath(context, 20) }), 150);
    if (response.status !== 429) {
      break;
    }
    assertError(response, 429, "too_many_waiters");
    assert.ok(Date.now() < deadline, "Disconnected request retained its waiter slot");
    await new Promise((resolve) => setImmediate(resolve));
  } while (true);
  assertChanges(response, context.link, {});
});

test("a completed waiter frees its slot, whether it ended by change or by timeout", async (t) => {
  const context = await fixture(t, { maxWaiters: 1 });

  const byChange = await beginWait(context);
  context.feeds.activity.changed();
  assertChanges(await within(byChange.pending), context.link, {
    activity: wireFeed(context.feeds.activity),
  });

  const byTimeout = await beginWait(context, 40);
  assertChanges(await within(byTimeout.pending), context.link, {});

  // With a leaked slot this third waiter would be refused with 429 instead of waiting.
  const last = await beginWait(context);
  context.feeds["claude-activity"].changed();
  assertChanges(await within(last.pending), context.link, {
    "claude-activity": wireFeed(context.feeds["claude-activity"]),
  });
});

for (const trigger of ["notification", "timeout"]) {
  test(`a failed snapshot during ${trigger} ends the long poll without throwing`, async (t) => {
    const context = await fixture(t, { maxWaiters: 1 });
    const { link, source } = context;
    const response = new EventEmitter();
    response.writeHead = (status) => {
      response.status = status;
      response.headersSent = true;
    };
    response.end = (body) => {
      response.body = JSON.parse(body);
      response.writableEnded = true;
    };
    const query = new URL(changesPath(context, 300), "http://localhost").searchParams;
    link.changes({}, response, query);
    assert.equal(link.waiters.size, 1);
    const waiter = [...link.waiters][0];
    const snapshot = source.snapshot;
    let attempts = 0;
    source.snapshot = () => {
      attempts++;
      throw new Error("Synthetic snapshot failure");
    };
    try {
      assert.doesNotThrow(() => {
        if (trigger === "notification") link.notify(["playback"]);
        else waiter.settle();
      });
      assert.equal(attempts, 1, "failure handling must not collect the broken snapshot again");
      assert.equal(response.status, 500);
      assert.equal(response.body.error.code, "internal_error");
      assert.equal(link.waiters.size, 0);
      assert.equal(link.pollTimer, null);
    } finally {
      source.snapshot = snapshot;
    }
    assert.equal((await request(link)).status, 200);
    assertChanges(await request(link, { path: changesPath(context, 0) }), link, {});
  });
}

test("stop completes pending requests and removes feed listeners", async (t) => {
  const context = await fixture(t);
  const { pending } = await beginWait(context);
  await within(context.link.stop());
  assertChanges(await within(pending), context.link, {});
  for (const feed of Object.values(context.feeds)) {
    assert.equal(feed.listenerCount("changed"), 0);
  }
});

test("audio serves exact current bytes and rejects missing, stale, or idle ids", async (t) => {
  const { link, source } = await fixture(t);
  assertError(await request(link, { path: "/v1/audio" }), 400, "validation_error");
  assertError(await request(link, { path: "/v1/audio?id=clip-1" }), 404, "not_found");

  source.state = "playing";
  source.sequence += 1;
  const response = await request(link, { path: "/v1/audio?id=clip-1" });
  assert.equal(response.status, 200);
  assert.equal(response.headers["content-type"], "audio/wav");
  assert.equal(Number(response.headers["content-length"]), source.audio.length);
  assert.deepEqual(Buffer.from(response.text, "latin1"), source.audio);
  assertError(await request(link, { path: "/v1/audio?id=other" }), 404, "not_found");

  source.state = "idle";
  source.sequence += 1;
  assertError(await request(link, { path: "/v1/audio?id=clip-1" }), 404, "not_found");
});

test("playback and settings calls return snapshots and update settings", async (t) => {
  const { link, source } = await fixture(t);
  assertResult(await call(link, "getPlayback"), wirePlayback(source));
  source.state = "playing";
  source.sequence += 1;
  assertResult(await call(link, "getPlayback"), wirePlayback(source));

  assertResult(await call(link, "getSettings"), { gain: 1 });
  assert.ok(source.settings.calls.some(([method]) => method === "snapshot"));

  const patch = { gain: 0.5 };
  assertResult(await call(link, "saveSettings", [patch]), {
    success: true,
    settings: { gain: 0.5 },
  });
  assert.deepEqual(
    source.settings.calls.filter(([method]) => method === "update"),
    [["update", patch]]
  );

  source.settings.shouldThrow = true;
  assertResult(await call(link, "saveSettings", [{ gain: 2 }]), {
    success: false,
    error: "Could not save visualizer controls.",
  });
  assert.deepEqual(
    source.settings.calls.filter(([method]) => method === "update"),
    [
      ["update", patch],
      ["update", { gain: 2 }],
    ]
  );
});

for (const [channel, getMethod, selectMethod, clearMethod] of [
  ["activity", "getActivity", "selectActivitySession", "clearActivity"],
  ["claude-activity", "getClaudeActivity", "selectClaudeActivitySession", "clearClaudeActivity"],
  [
    "antigravity-activity",
    "getAntigravityActivity",
    "selectAntigravityActivitySession",
    "clearAntigravityActivity",
  ],
  ["grok-activity", "getGrokActivity", "selectGrokActivitySession", "clearGrokActivity"],
]) {
  test(`${channel} calls use the correct feed and return wire snapshots`, async (t) => {
    const { link, feeds } = await fixture(t);
    const feed = feeds[channel];
    const other = feeds[channel === "activity" ? "claude-activity" : "activity"];
    feed.entries = Array.from({ length: 85 }, (_, index) => ({ id: `entry-${index}` }));
    feed.changed();

    assertResult(await call(link, getMethod), wireFeed(feed));
    for (const id of [null, "session-1", "x".repeat(128)]) {
      const response = await call(link, selectMethod, [id]);
      assertResult(response, wireFeed(feed));
      assert.equal(feed.selectedSessionId, id);
    }
    const response = await call(link, clearMethod);
    assertResult(response, wireFeed(feed));
    assert.deepEqual(feed.entries, []);
    assert.deepEqual(feed.calls, [
      ["selectSession", null],
      ["selectSession", "session-1"],
      ["selectSession", "x".repeat(128)],
      ["clear"],
    ]);
    assert.deepEqual(other.calls, []);
  });
}

test("dashboard returns success or failure after calling the window manager", async (t) => {
  const { link, source } = await fixture(t);
  assertResult(await call(link, "openDashboard"), { success: true });
  source.windowManager.shouldReject = true;
  assertResult(await call(link, "openDashboard"), { success: false });
  assert.deepEqual(source.windowManager.calls, [
    ["createControlPanelWindow"],
    ["createControlPanelWindow"],
  ]);
});

test("invalid patches and session ids are rejected without calling their doubles", async (t) => {
  const { link, source, feeds } = await fixture(t);
  for (const args of [[], [null], [[]], ["patch"], [1], [true]]) {
    assertError(await call(link, "saveSettings", args), 400, "validation_error");
  }
  assert.deepEqual(
    source.settings.calls.filter(([method]) => method === "update"),
    []
  );

  for (const method of ["selectActivitySession", "selectClaudeActivitySession"]) {
    for (const args of [[], [123], ["x".repeat(129)]]) {
      assertError(await call(link, method, args), 400, "validation_error");
    }
  }
  assert.deepEqual(feeds.activity.calls, []);
  assert.deepEqual(feeds["claude-activity"].calls, []);
});

test("call validation rejects malformed bodies and unknown methods", async (t) => {
  const { link } = await fixture(t);
  const bodies = [
    "{",
    "null",
    "[]",
    '"string"',
    "123",
    "true",
    "{}",
    '{"method":123}',
    '{"method":null}',
    '{"method":"getSettings","args":null}',
    '{"method":"getSettings","args":{}}',
    '{"method":"getSettings","args":"text"}',
  ];
  for (const body of bodies) {
    assertError(
      await request(link, {
        method: "POST",
        path: "/v1/call",
        headers: { "Content-Type": "application/json" },
        body,
      }),
      400,
      "validation_error"
    );
  }
  assertError(await call(link, "missingMethod"), 404, "unknown_method");

  const body = JSON.stringify({
    method: "saveSettings",
    args: [{ text: "x".repeat(65536) }],
  });
  assert.ok(Buffer.byteLength(body) > 65536);
  assertError(
    await request(link, {
      method: "POST",
      path: "/v1/call",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(body)),
      },
      body,
    }),
    413,
    "payload_too_large"
  );
});

// --- lifecycle and hardening (added after the independent review) ----------------------------

const net = require("node:net");

const portIsRefused = (port) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(true));
  });

test("a start issued while stop is still closing the link yields a fresh, working link", async (t) => {
  const context = await fixture(t);
  const previous = context.link.instance;
  const stopping = context.link.stop();
  const restarted = context.link.start();
  await stopping;
  const info = await restarted;
  assert.notEqual(info.instance, previous);
  const health = await request(context.link, { path: "/v1/health" });
  assert.equal(health.status, 200);
  assert.equal(health.json.instance, info.instance);
  const file = JSON.parse(fs.readFileSync(context.link.linkFile, "utf8"));
  assert.equal(file.instance, info.instance);
  assert.equal(file.port, info.port);
});

test("overlapping stop calls all complete only once the link is down", async (t) => {
  const context = await fixture(t);
  const { port, linkFile } = context.link;
  const first = context.link.stop();
  const second = context.link.stop();
  await second;
  assert.equal(await portIsRefused(port), true, "the second stop must not resolve early");
  assert.equal(fs.existsSync(linkFile), false);
  await first;
  await context.link.stop();
});

test("requests that fail admission are answered and then disconnected", async (t) => {
  const context = await fixture(t);
  const wrongToken = await request(context.link, { path: "/v1/health", token: "wrong" });
  assert.equal(wrongToken.status, 401);
  assert.equal(wrongToken.headers.connection, "close");
  const withOrigin = await request(context.link, {
    path: "/v1/health",
    headers: { Origin: "https://example.com" },
  });
  assert.equal(withOrigin.status, 403);
  assert.equal(withOrigin.headers.connection, "close");
  const foreignHost = await request(context.link, {
    path: "/v1/health",
    headers: { Host: "evil.example" },
  });
  assert.equal(foreignHost.status, 403);
  assert.equal(foreignHost.headers.connection, "close");
});

test("a rejected upload is cut off instead of being read to the end", async (t) => {
  const context = await fixture(t);
  const socket = net.connect(context.link.port, "127.0.0.1");
  t.after(() => socket.destroy());
  let reply = "";
  socket.on("data", (chunk) => {
    reply += chunk.toString("latin1");
  });
  const closed = new Promise((resolve) => socket.once("close", resolve));
  socket.on("error", () => {});
  socket.write(
    `POST /v1/call HTTP/1.1\r\nHost: 127.0.0.1:${context.link.port}\r\n` +
      `Authorization: Bearer wrong\r\nContent-Type: application/json\r\n` +
      `Content-Length: 5000000\r\n\r\n`
  );
  const filler = setInterval(() => socket.write(Buffer.alloc(8192, 65)), 5);
  t.after(() => clearInterval(filler));
  await within(closed, 1500);
  assert.match(reply, /^HTTP\/1\.1 401 /);
});

test("a client that stalls halfway through its request body is dropped", async (t) => {
  const context = await fixture(t, { requestTimeoutMs: 150 });
  const token = JSON.parse(fs.readFileSync(context.link.linkFile, "utf8")).token;
  const socket = net.connect(context.link.port, "127.0.0.1");
  t.after(() => socket.destroy());
  socket.on("error", () => {});
  // Read the reply: a paused socket would never see the server close it.
  let reply = "";
  socket.on("data", (chunk) => {
    reply += chunk.toString("latin1");
  });
  const closed = new Promise((resolve) => socket.once("close", resolve));
  socket.write(
    `POST /v1/call HTTP/1.1\r\nHost: 127.0.0.1:${context.link.port}\r\n` +
      `Authorization: Bearer ${token}\r\nContent-Type: application/json\r\n` +
      `Content-Length: 1000\r\n\r\n{"method":`
  );
  await within(closed, 1500);
  assert.match(reply, /^HTTP\/1\.1 408 /);
});

test("a waiting long poll is not cut by the request timeout", async (t) => {
  const context = await fixture(t, { requestTimeoutMs: 100 });
  const { pending } = await beginWait(context, 250);
  assertChanges(await within(pending, 900), context.link, {});
});

test("a stale discovery file from a crashed run is replaced", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "visualizer-link-stale-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const linkFile = path.join(directory, "visualizer-link.json");
  fs.writeFileSync(linkFile, JSON.stringify({ port: 1, token: "old", instance: "crashed-run" }));
  const link = new VisualizerLink(makeSource(), {
    port: 0,
    linkFile,
    feeds: { activity: new FakeFeed(), "claude-activity": new FakeFeed() },
    logger: { info() {}, warn() {}, debug() {} },
  });
  t.after(() => link.stop());
  const info = await link.start();
  const written = JSON.parse(fs.readFileSync(linkFile, "utf8"));
  assert.equal(written.instance, info.instance);
  assert.notEqual(written.token, "old");
  assert.equal(written.port, info.port);
});

test("a discovery file another process briefly holds open is retried, then written in place", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "visualizer-link-busy-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const make = (linkFile) =>
    new VisualizerLink(makeSource(), {
      port: 0,
      linkFile,
      feeds: { activity: new FakeFeed(), "claude-activity": new FakeFeed() },
      logger: { info() {}, warn() {}, debug() {} },
    });
  const original = fs.renameSync;
  t.after(() => {
    fs.renameSync = original;
  });

  // Busy twice, then free: the third rename succeeds.
  let attempts = 0;
  fs.renameSync = (...args) => {
    attempts += 1;
    if (attempts <= 2) throw Object.assign(new Error("busy"), { code: "EPERM" });
    return original(...args);
  };
  const retried = make(path.join(directory, "retried.json"));
  t.after(() => retried.stop());
  const retriedInfo = await retried.start();
  assert.equal(attempts, 3);
  assert.equal(
    JSON.parse(fs.readFileSync(retried.linkFile, "utf8")).instance,
    retriedInfo.instance
  );

  // Busy forever: falls back to writing the file directly.
  fs.renameSync = () => {
    throw Object.assign(new Error("locked"), { code: "EBUSY" });
  };
  const inPlace = make(path.join(directory, "in-place.json"));
  t.after(() => inPlace.stop());
  const inPlaceInfo = await inPlace.start();
  assert.equal(
    JSON.parse(fs.readFileSync(inPlace.linkFile, "utf8")).instance,
    inPlaceInfo.instance
  );
  const leftovers = fs.readdirSync(directory).filter((name) => name.endsWith(".tmp"));
  assert.deepEqual(leftovers, [], "no temporary file is left behind");
});

test("an unexpected error while writing the discovery file fails the start cleanly", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "visualizer-link-fail-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const link = new VisualizerLink(makeSource(), {
    port: 0,
    linkFile: path.join(directory, "visualizer-link.json"),
    feeds: { activity: new FakeFeed(), "claude-activity": new FakeFeed() },
    logger: { info() {}, warn() {}, debug() {} },
  });
  const original = fs.renameSync;
  fs.renameSync = () => {
    throw Object.assign(new Error("disk on fire"), { code: "EIO" });
  };
  t.after(() => {
    fs.renameSync = original;
  });
  await assert.rejects(link.start(), /disk on fire/);
  assert.equal(link.port, null, "the server it had bound is released");
  fs.renameSync = original;
  const info = await link.start();
  t.after(() => link.stop());
  assert.ok(info.port > 0, "a later start works");
});
