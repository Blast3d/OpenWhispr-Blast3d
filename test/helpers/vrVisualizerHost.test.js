const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { createHost, BoundedFeedClient, LIMITS } = require("../../tools/vr-visualizer/host.cjs");

const flush = () => new Promise(setImmediate);
function assets(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-vr-host-"));
  for (const file of ["index.html", "three.min.js", "JetBrainsMono.woff2"])
    fs.writeFileSync(
      path.join(dir, file),
      file === "index.html" ? "<!doctype html><title>Actual 3D world</title>" : "fixture"
    );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
class Client extends EventEmitter {
  constructor() {
    super();
    this.state = "disconnected";
    this.instance = "core-one";
    this.calls = [];
    this.waveCalls = 0;
  }
  async start() {
    this.state = "connected";
    this.emit("state", this.state);
  }
  async stop() {
    this.state = "disconnected";
  }
  async whenConnected() {
    if (this.state !== "connected") throw new Error("disconnected");
  }
  async call(method, args) {
    this.calls.push({ method, args });
    return method === "saveSettings" ? { success: true, settings: args[0] } : { palette: "nyx" };
  }
  async fetchAudio() {
    this.waveCalls++;
    return Uint8Array.from([82, 73, 70, 70]).buffer;
  }
  snapshot(channel, snapshot) {
    this.emit("snapshot", { channel, snapshot, instance: this.instance });
  }
}
async function fixture(t, options = {}) {
  const client = options.client || new Client();
  const host = createHost({ pageDir: assets(t), client, waitMs: 30, ...options });
  const info = await host.start();
  t.after(() => host.stop());
  async function send(route, { method = "GET", headers = {}, body, rawBody } = {}) {
    const result = await new Promise((resolve, reject) => {
      const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
      const request = http.request(
        info.origin + route,
        {
          method,
          headers: {
            ...(payload === undefined
              ? {}
              : {
                  "Content-Type": "application/json",
                  "Content-Length": Buffer.byteLength(payload),
                }),
            ...headers,
          },
        },
        (response) => {
          const chunks = [];
          response.on("data", (chunk) => chunks.push(chunk));
          response.on("end", () =>
            resolve({
              status: response.statusCode,
              headers: response.headers,
              raw: Buffer.concat(chunks),
            })
          );
        }
      );
      request.on("error", reject);
      request.end(payload);
    });
    result.text = result.raw.toString();
    try {
      result.value = JSON.parse(result.text);
    } catch {}
    return result;
  }
  const originHeaders = { Origin: info.origin, "Sec-Fetch-Site": "same-origin" };
  async function login() {
    const token = new URL(info.url).hash.slice("#bootstrap=".length);
    const response = await send("/session", {
      method: "POST",
      headers: originHeaders,
      body: { bootstrap: token },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers["set-cookie"], undefined);
    assert.equal(response.value.version, 2);
    assert.match(response.value.token, /^[A-Za-z0-9_-]{43}$/);
    assert.match(response.value.proof, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(response.value.token, response.value.proof);
    return { ...originHeaders, "X-OpenWhispr-VR-Session": response.value.token,
      "X-OpenWhispr-VR-Proof": response.value.proof };
  }
  return { client, host, info, send, login, originHeaders };
}

test("VR bootstrap is one-time, same-origin, expiring and clears its fragment before external resources", async (t) => {
  const h = await fixture(t);
  const root = await h.send("/");
  assert.equal(root.status, 200);
  assert.match(root.text, /history\.replaceState/);
  assert.ok(root.text.indexOf("history.replaceState") < root.text.indexOf("fetch('/session'"));
  assert.doesNotMatch(root.text, /<script[^>]+src=|<link|<img/);
  assert.equal(root.headers["referrer-policy"], "no-referrer");
  const token = new URL(h.info.url).hash.slice("#bootstrap=".length);
  for (const headers of [{}, { Origin: "http://127.0.0.1:9999" }])
    assert.equal(
      (await h.send("/session", { method: "POST", headers, body: { bootstrap: token } })).status,
      403
    );
  const auth = await h.login();
  assert.equal((await h.send("/session", { headers: auth })).status, 200);
  assert.equal(
    (
      await h.send("/session", {
        method: "POST",
        headers: h.originHeaders,
        body: { bootstrap: token },
      })
    ).status,
    401
  );
  assert.equal(
    (await h.send("/session", { headers: { ...auth, "X-OpenWhispr-VR-Session": "forged" } }))
      .status,
    401
  );
  assert.equal(
    (await h.send("/session", { headers: { ...auth, "X-OpenWhispr-VR-Session": "" } })).status,
    401,
    "a proof alone is insufficient"
  );
  const logout = await h.send("/session/logout", {
    method: "POST",
    headers: auth,
    body: {},
  });
  assert.equal(logout.status, 200);
  assert.equal(logout.headers["set-cookie"], undefined);
  assert.equal((await h.send("/session", { headers: auth })).status, 401);
});

test("launcher health requires the private launch capability and returns only bounded host identity",async t=>{
  const h=await fixture(t),token=new URL(h.info.url).hash.slice('#bootstrap='.length);
  assert.equal((await h.send('/health')).status,401);
  assert.equal((await h.send('/health',{headers:{'X-OpenWhispr-VR-Launcher':'x'.repeat(43)}})).status,401);
  const result=await h.send('/health',{headers:{'X-OpenWhispr-VR-Launcher':token}});
  assert.equal(result.status,200);assert.deepEqual(result.value,{kind:'openwhispr-vr',instance:h.info.instance,pid:process.pid});
  assert.equal(JSON.stringify(result.value).includes(token),false);
});

test("v2 requires both bounded instance-bound headers and ignores legacy cookies without relaxing origin checks", async (t) => {
  const h=await fixture(t),other=await fixture(t),auth=await h.login(),otherAuth=await other.login();
  assert.equal((await h.send("/session",{headers:{...auth,Cookie:"legacy-cookie=ignored"}})).status,200);
  assert.equal((await h.send("/session",{headers:{...h.originHeaders,Cookie:"legacy-cookie=anything"}})).status,401);
  assert.equal((await h.send("/session",{headers:{...h.originHeaders,"X-OpenWhispr-VR-Session":auth["X-OpenWhispr-VR-Proof"]}})).status,401);
  for(const key of ["X-OpenWhispr-VR-Session","X-OpenWhispr-VR-Proof"]){
    const missing={...auth};delete missing[key];assert.equal((await h.send("/session",{headers:missing})).status,401);
    for(const value of ["x".repeat(42),"x".repeat(44),"x".repeat(511),"!".repeat(43),"z".repeat(43)])
      assert.equal((await h.send("/session",{headers:{...auth,[key]:value}})).status,401);
  }
  assert.equal((await h.send("/session",{headers:{...h.originHeaders,
    "X-OpenWhispr-VR-Session":otherAuth["X-OpenWhispr-VR-Session"],"X-OpenWhispr-VR-Proof":otherAuth["X-OpenWhispr-VR-Proof"]}})).status,401);
  for(const headers of [{...auth,Origin:"null"},{...auth,Origin:"https://private.invalid"},
    {"X-OpenWhispr-VR-Session":auth["X-OpenWhispr-VR-Session"],"X-OpenWhispr-VR-Proof":auth["X-OpenWhispr-VR-Proof"]}])
    assert.equal((await h.send("/session",{headers})).status,403);
  const browserGet={...auth};delete browserGet.Origin;
  assert.equal((await h.send("/session",{headers:browserGet})).status,200);
  assert.equal((await h.send("/api/call",{method:"POST",headers:browserGet,body:{method:"getSettings",args:[]}})).status,403);
});

test("VR host checks exact Host, guards every private read, and maps only fixed contained assets", async (t) => {
  const h = await fixture(t);
  const auth = await h.login();
  for (const route of ["/", "/world", "/api/events?after=0", "/browser-bridge.js"])
    assert.equal(
      (await h.send(route, { headers: { Host: `localhost:${h.info.port}` } })).status,
      403
    );
  for (const route of [
    "/../secret",
    "/%2e%2e/secret",
    "/three.min.js:secret",
    "/THREE.MIN.JS",
    "/secret",
    "/world%2f..",
  ])
    assert.notEqual((await h.send(route, { headers: auth })).status, 200, route);
  for (const route of ["/session", "/api/events?after=0", "/api/audio?id=1"])
    assert.equal((await h.send(route, { headers: { ...h.originHeaders } })).status, 401);
  assert.equal(
    (
      await h.send("/api/events?after=0", {
        headers: { ...auth, Origin: "http://evil.example", "Sec-Fetch-Site": "same-site" },
      })
    ).status,
    403
  );
  const world = await h.send("/world");
  assert.equal(world.status, 200);
  assert.equal(world.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal(world.headers["x-content-type-options"], "nosniff");
  assert.equal(world.headers["access-control-allow-origin"], undefined);
  assert.match(world.headers["content-security-policy"], /connect-src 'self'/);
  assert.equal(
    (await h.send("/three.min.js")).headers["content-type"],
    "text/javascript; charset=utf-8"
  );
});

test("sessions expire lazily by idle or absolute age without cleanup intervals", async (t) => {
  let now = 1000;
  const h = await fixture(t, { clock: () => now, sessionIdleMs: 100, sessionAbsoluteMs: 200 });
  const auth = await h.login();
  now += 90;
  assert.equal((await h.send("/session", { headers: auth })).status, 200);
  now += 100;
  assert.equal((await h.send("/session", { headers: auth })).status, 401);
  let bootstrapNow = 1000;
  const expired = await fixture(t, { clock: () => bootstrapNow, bootstrapTtlMs: 50 });
  bootstrapNow += 50;
  const token = new URL(expired.info.url).hash.slice("#bootstrap=".length);
  assert.equal(
    (
      await expired.send("/session", {
        method: "POST",
        headers: expired.originHeaders,
        body: { bootstrap: token },
      })
    ).status,
    401
  );
  let activeNow = 1000;
  const absolute = await fixture(t, {
    clock: () => activeNow,
    sessionIdleMs: 100,
    sessionAbsoluteMs: 200,
  });
  const absoluteAuth = await absolute.login();
  for (const elapsed of [60, 120, 180]) {
    activeNow = 1000 + elapsed;
    assert.equal((await absolute.send("/session", { headers: absoluteAuth })).status, 200);
  }
  activeNow = 1201;
  assert.equal(
    (await absolute.send("/session", { headers: absoluteAuth })).status,
    401,
    "activity does not extend the absolute lifetime"
  );
});

test("request diagnostics partition auth failures without exposing credentials, headers or queries", async (t) => {
  let now = 1000;
  const records = [];
  const h = await fixture(t, { clock: () => now, sessionIdleMs: 50,
    onDiagnostic: (record) => records.push(record) });
  const auth = await h.login();
  assert.ok(records.some((item) => item.type === "connection" && item.state === "connected"));
  assert.deepEqual(records.at(-1), { type: "request", route: "session", status: 200, reason: "bootstrap_created" });
  const attempt = async (headers, reason, { method = "GET", body } = {}) => {
    const response = await h.send("/session?private-query=not-for-logs", { method, headers, body });
    assert.equal(response.status, reason === "session_valid" ? 200 : reason.startsWith("origin_") || reason.startsWith("fetch_") ? 403 : 401);
    assert.deepEqual(records.at(-1), { type: "request", route: "session", status: response.status, reason });
  };
  await attempt(auth, "session_valid");
  await attempt({ ...auth, Origin: "https://private.invalid/never-log" }, "origin_mismatch");
  const noOrigin = { ...auth }; delete noOrigin.Origin;
  await attempt(noOrigin, "origin_missing", { method: "POST", body: {} });
  await attempt({ ...auth, "Sec-Fetch-Site": "cross-site" }, "fetch_site_other");
  const noSite = { ...noOrigin }; delete noSite["Sec-Fetch-Site"];
  await attempt(noSite, "fetch_site_missing");
  const noToken = { ...auth }; delete noToken["X-OpenWhispr-VR-Session"];
  await attempt(noToken, "token_missing");
  await attempt({ ...auth, "X-OpenWhispr-VR-Session": "private-invalid-token" }, "token_invalid");
  await attempt({ ...auth, "X-OpenWhispr-VR-Session": "x".repeat(43) }, "session_unknown");
  const noProof = { ...auth }; delete noProof["X-OpenWhispr-VR-Proof"];
  await attempt({ ...auth, "X-OpenWhispr-VR-Proof": "private-invalid-proof" }, "proof_invalid");
  await attempt(noProof, "proof_missing");
  const count = records.length;
  await attempt(noProof, "proof_missing");
  assert.equal(records.length, count, "consecutive identical records are suppressed");
  await attempt({ ...auth, "X-OpenWhispr-VR-Proof": "y".repeat(43) }, "proof_mismatch");
  await attempt(noProof, "proof_missing");
  assert.equal(records.length, count + 2, "a different record releases suppression");
  now += 51;
  await attempt(auth, "expired");
  assert.deepEqual(h.host.getDiagnostics(), records.at(-1));
  assert.ok(records.every(Object.isFrozen));
  const serialized = JSON.stringify(records);
  for (const secret of [h.info.origin, new URL(h.info.url).hash.slice(11), auth["X-OpenWhispr-VR-Proof"],
    auth["X-OpenWhispr-VR-Session"], "private-query", "not-for-logs", "private.invalid",
    "private-invalid-token", "private-invalid-proof", "x".repeat(43), "y".repeat(43)])
    assert.equal(serialized.includes(secret), false);
});

test("diagnostic callbacks cannot break requests and only known route enums are reported", async (t) => {
  const records = [];
  const h = await fixture(t, { onDiagnostic(record) {
    records.push(record);
    if (record.type === "connection") return Promise.reject(new Error("private callback error"));
    throw new Error("private callback error");
  } });
  const auth = await h.login();
  assert.equal((await h.send("/session", { headers: auth })).status, 200);
  const unauthorized = { ...auth }; delete unauthorized["X-OpenWhispr-VR-Session"];
  for (const [route, expected] of [["/api/call?private=token", "call"], ["/api/events?after=0", "events"], ["/api/audio?id=private", "audio"]]) {
    assert.equal((await h.send(route, { headers: unauthorized })).status, 401);
    assert.equal(records.at(-1).route, expected);
  }
  assert.equal((await h.send("/world", { headers: { Host: "private.invalid" } })).status, 403);
  assert.equal(records.at(-1).route, "world");
  assert.equal((await h.send("/", { headers: { Host: "private.invalid" } })).status, 403);
  assert.equal(records.at(-1).route, "root");
  const length = records.length;
  await h.send("/private-unknown?private=token", { headers: unauthorized });
  assert.equal(records.length, length, "unrecognized paths cannot enter diagnostic records");
  h.client.emit("state", "private-unknown-state");
  assert.equal(records.length, length, "unrecognized upstream values cannot enter diagnostics");
  await flush();
});

test("fixed RPC validation bounds bodies and never accepts arbitrary methods, paths or executables", async (t) => {
  const h = await fixture(t);
  const auth = await h.login();
  const call = (value, headers = auth) =>
    h.send("/api/call", { method: "POST", headers, body: value });
  assert.equal((await call({ method: "saveSettings", args: [{ flow: 120 }] })).status, 200);
  assert.deepEqual(h.client.calls, [{ method: "saveSettings", args: [{ flow: 120 }] }]);
  for (const value of [
    { method: "exec", args: [] },
    { method: "openWorkspaceDashboard", args: ["https://evil.example"] },
    { method: "getSettings", args: ["extra"] },
    { method: "saveSettings", args: [{ constructor: "bad" }] },
  ])
    assert.equal((await call(value)).status, 400);
  assert.equal(
    (await call({ method: "getSettings", args: [] }, { ...auth, Origin: "http://127.0.0.1:9999" }))
      .status,
    403
  );
  assert.equal(
    (
      await h.send("/api/call", {
        method: "POST",
        headers: auth,
        rawBody: "x".repeat(LIMITS.body + 1),
      })
    ).status,
    413
  );
  assert.equal(
    (
      await h.send("/api/call", {
        method: "POST",
        headers: { ...auth, "Content-Type": "text/plain" },
        body: { method: "getSettings", args: [] },
      })
    ).status,
    400
  );
});

test("streaming snapshots preserve worker IDs, audio caches only current clip, and reconnect resets old playback", async (t) => {
  const h = await fixture(t);
  const auth = await h.login();
  h.client.snapshot("playback", {
    sequence: 5,
    state: "playing",
    id: 7,
    startedAt: 1000,
    audioBytes: 4,
    speakerRole: "helper",
    speakerId: `helper:${"a".repeat(64)}`,
  });
  const initial = await h.send("/api/events?after=0", { headers: auth });
  assert.equal(initial.value.channels.playback.speakerId, `helper:${"a".repeat(64)}`);
  const firstSequence = initial.value.channels.playback.sequence;
  assert.equal((await h.send("/api/audio?id=7", { headers: auth })).text, "RIFF");
  assert.equal((await h.send("/api/audio?id=7", { headers: auth })).status, 200);
  assert.equal(h.client.waveCalls, 1);
  h.client.state = "disconnected";
  h.client.emit("state", "disconnected");
  const offline = await h.send("/api/events?after=0", { headers: auth });
  assert.equal(offline.value.connected, false);
  assert.equal(offline.value.channels.playback.state, "idle");
  assert.equal((await h.send("/api/audio?id=7", { headers: auth })).status, 404);
  h.client.instance = "core-two";
  h.client.state = "connected";
  h.client.emit("state", "connected");
  h.client.snapshot("playback", {
    sequence: 0,
    state: "playing",
    id: 7,
    audioBytes: 4,
    speakerRole: "helper",
    speakerId: `helper:${"b".repeat(64)}`,
  });
  const restarted = await h.send("/api/events?after=0", { headers: auth });
  assert.ok(restarted.value.channels.playback.sequence > firstSequence);
  assert.equal(restarted.value.channels.playback.speakerId, `helper:${"b".repeat(64)}`);
});

test("event waiters and RPC concurrency are bounded; stale mutations are never replayed", async (t) => {
  const h = await fixture(t, { waitMs: 1000 });
  const auth = await h.login();
  const initial = await h.send("/api/events?after=0", { headers: auth });
  const waiting = Array.from({ length: LIMITS.waiters }, () =>
    h.send(`/api/events?after=${initial.value.revision}`, { headers: auth })
  );
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(
    (await h.send(`/api/events?after=${initial.value.revision}`, { headers: auth })).status,
    429
  );
  h.client.snapshot("activity", { sequence: 1, entries: [] });
  await Promise.all(waiting);
  const releases = [];
  h.client.call = async () => new Promise((resolve) => releases.push(resolve));
  const calls = Array.from({ length: LIMITS.calls }, () =>
    h.send("/api/call", {
      method: "POST",
      headers: auth,
      body: { method: "openDashboard", args: [] },
    })
  );
  while (releases.length !== LIMITS.calls) await flush();
  assert.equal(
    (
      await h.send("/api/call", {
        method: "POST",
        headers: auth,
        body: { method: "openDashboard", args: [] },
      })
    ).status,
    429
  );
  h.client.state = "disconnected";
  h.client.emit("state", "disconnected");
  for (const release of releases) release({ success: true });
  assert.ok((await Promise.all(calls)).every((result) => result.status === 503));
  assert.equal(releases.length, LIMITS.calls, "no mutation retry occurred");
});

test("RPC authorization is rechecked after waiting for the upstream connection", async (t) => {
  let now = 1000, releaseConnection, reachedConnection;
  const h = await fixture(t, { clock: () => now, sessionIdleMs: 50 });
  const auth = await h.login();
  const reached = new Promise(resolve => { reachedConnection = resolve; });
  h.client.whenConnected = () => {
    reachedConnection();
    return new Promise(resolve => { releaseConnection = resolve; });
  };
  const pending = h.send("/api/call", {
    method: "POST", headers: auth, body: { method: "openDashboard", args: [] },
  });
  await reached;
  now += 51;
  releaseConnection();
  assert.equal((await pending).status, 401);
  assert.deepEqual(h.client.calls, []);
});

test("RPC slots are reserved before awaiting a slow request body", async (t) => {
  const h = await fixture(t);
  const auth = await h.login();
  const requests = Array.from({ length: LIMITS.calls }, () => {
    const request = http.request(h.info.origin + "/api/call", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json", "Content-Length": 2 },
    });
    request.on("error", () => {});
    request.flushHeaders();
    return request;
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(
      (
        await h.send("/api/call", {
          method: "POST",
          headers: auth,
          body: { method: "getSettings", args: [] },
        })
      ).status,
      429
    );
  } finally {
    for (const request of requests) request.destroy();
  }
});

test("bounded upstream HTTP sends only the app bearer to fixed loopback and rejects redirects and oversized responses", async (t) => {
  const seen = [];
  const upstream = http.createServer((req, res) => {
    seen.push(req.headers);
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "http://127.0.0.1:1/never" });
      res.end();
      return;
    }
    if (req.url === "/large") {
      res.writeHead(200, { "Content-Length": LIMITS.json + 1 });
      res.end();
      return;
    }
    if (req.url === "/chunks") {
      res.write(Buffer.alloc(LIMITS.json + 1, 32));
      res.end();
      return;
    }
    if (req.url === "/audio-large") {
      res.writeHead(200, { "Content-Length": LIMITS.audio + 1 });
      res.end();
      return;
    }
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => upstream.close(resolve)));
  const token = "a".repeat(64),
    link = { port: upstream.address().port, token };
  const client = new BoundedFeedClient({ linkFile: "unused" });
  assert.deepEqual(await client.request(link, "GET", "/v1/health"), { ok: true });
  assert.equal(seen[0].authorization, `Bearer ${token}`);
  assert.equal(seen[0].host, `127.0.0.1:${link.port}`);
  assert.equal(seen[0].origin, undefined);
  assert.equal(seen[0].cookie, undefined);
  await assert.rejects(client.request(link, "GET", "/redirect"), { code: "http_302" });
  await assert.rejects(client.request(link, "GET", "/large"), { code: "response_too_large" });
  await assert.rejects(client.request(link, "GET", "/chunks"), { code: "response_too_large" });
  await assert.rejects(client.request(link, "GET", "/audio-large", { binary: true }), {
    code: "response_too_large",
  });
  assert.equal(seen.length, 5);
});

test("bounded discovery refuses oversized files, remote URL data is ignored, and asset symlinks cannot escape", async (t) => {
  const dir = assets(t),
    linkFile = path.join(dir, "link.json");
  const client = new BoundedFeedClient({ linkFile });
  fs.writeFileSync(
    linkFile,
    JSON.stringify({
      version: 1,
      port: 8220,
      token: "f".repeat(64),
      host: "evil.example",
      url: "https://evil.example",
    })
  );
  assert.deepEqual(client.readLink(), { port: 8220, token: "f".repeat(64) });
  fs.writeFileSync(linkFile, " ".repeat(16 * 1024 + 1));
  assert.throws(() => client.readLink());
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "ow-vr-asset-outside-"));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, "index.html"), "outside");
  fs.unlinkSync(path.join(dir, "index.html"));
  try {
    fs.symlinkSync(path.join(outside, "index.html"), path.join(dir, "index.html"), "file");
  } catch (error) {
    if (error.code === "EPERM")
      return t.skip("file symlink creation unavailable on this Windows profile");
    throw error;
  }
  assert.throws(() => createHost({ pageDir: dir, client: new Client() }), {
    code: "invalid_asset",
  });
});

test("the composed real feed and HTTP host never expose upstream bearer or raw upstream errors", async (t) => {
  const token = "c".repeat(64),
    seen = [];
  const upstream = http.createServer(async (req, res) => {
    seen.push({ path: req.url, headers: req.headers });
    if (req.headers.authorization !== `Bearer ${token}` || req.headers.origin) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (req.url === "/v1/health") {
      res.end(JSON.stringify({ ok: true, instance: "fixture-core" }));
      return;
    }
    if (req.url.startsWith("/v1/changes")) {
      const query = new URL(req.url, "http://fixture").searchParams;
      if (query.has("playback")) await new Promise((resolve) => setTimeout(resolve, 25));
      res.end(
        JSON.stringify({
          instance: "fixture-core",
          channels: { playback: { sequence: 1, state: "idle" } },
        })
      );
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    if (body.method === "openDashboard") {
      res.writeHead(500);
      res.end(JSON.stringify({ error: { message: `private ${token}` } }));
      return;
    }
    res.end(JSON.stringify({ result: { palette: "nyx", flow: 80 } }));
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        upstream.close(resolve);
        upstream.closeAllConnections();
      })
  );
  const dir = assets(t),
    linkFile = path.join(dir, "discovery.json");
  fs.writeFileSync(linkFile, JSON.stringify({ version: 1, port: upstream.address().port, token }));
  const client = new BoundedFeedClient({ linkFile, waitMs: 25, backoffMs: [10] });
  const h = await fixture(t, { client });
  const auth = await h.login();
  await client.whenConnected(1000);
  const settings = await h.send("/api/call", {
    method: "POST",
    headers: auth,
    body: { method: "getSettings", args: [] },
  });
  assert.equal(settings.status, 200);
  assert.equal(settings.value.result.palette, "nyx");
  const failed = await h.send("/api/call", {
    method: "POST",
    headers: auth,
    body: { method: "openDashboard", args: [] },
  });
  assert.equal(failed.status, 503);
  const event = await h.send("/api/events?after=0", { headers: auth });
  for (const result of [settings, failed, event, await h.send("/"), await h.send("/world")])
    assert.equal(result.text.includes(token), false);
  assert.equal(
    seen.filter((item) => item.path === "/v1/call").length,
    2,
    "failed action was not replayed"
  );
  assert.ok(
    seen.every((item) => item.headers.cookie === undefined && item.headers.origin === undefined)
  );
});

async function bootstrapHarness(t, options = {}) {
  const h = options.fixture || await fixture(t),root = await h.send("/");
  const source = root.text.match(/<script>([\s\S]*?)<\/script>/)[1];
  const key = "openwhispr.vr.session.v2",writes = new Map(),requests = [],links = [];
  const pair = { version: 2, token: "t".repeat(43), proof: "p".repeat(43) };
  if(options.saved !== undefined)writes.set(key, options.saved);
  let cleared = false,target;
  const launchHash = options.realHttp ? new URL(h.info.url).hash : options.hash ?? "#bootstrap=fixture-secret";
  const message = { textContent: "" },originalURL = options.realHttp ? h.info.url : "http://127.0.0.1:7777/" + launchHash;
  const context = {
    URLSearchParams,TextEncoder,
    navigator: options.navigator || { xr: { isSessionSupported: async () => true }, userAgent: "Chrome/142.0 Edg/142.0" },
    location: { href: originalURL, hash: launchHash, pathname: "/", search: "",
      replace(value) { target = value; } },
    history: { replaceState() { cleared = true; } },
    localStorage: {
      getItem: name => writes.get(name) ?? null,
      setItem(name, value) { if(options.storageUnavailable)throw new Error("private storage detail");writes.set(name,value); },
      removeItem: name => writes.delete(name),
    },
    document: { getElementById: () => message,createElement: () => ({}),body: { appendChild: link => links.push(link) } },
    fetch: async (url,init) => {
      assert.equal(cleared,true);assert.equal(url,"/session");assert.equal(init.credentials,"omit");
      requests.push(init);
      if(options.realHttp){
        assert.equal(init.headers.Cookie,undefined);
        const result=await h.send(url,{method:init.method,headers:{...h.originHeaders,...init.headers},
          ...(init.body?{body:JSON.parse(init.body)}:{})});
        return{ok:result.status===200,status:result.status,json:async()=>result.value};
      }
      return options.fetch ? options.fetch(init,writes) : { ok: true,status:200,json:async()=>pair };
    },
  };
  context.window = {}; context.window.self = context.window;
  context.window.top = options.embedded ? {} : context.window;
  await vm.runInNewContext(source,context);
  return { key,writes,requests,links,message,originalURL,pair,target,cleared,hostFixture:h };
}

test("v2 bootstrap clears its fragment, checks storage and saves both credentials before world navigation", async (t) => {
  const h = await bootstrapHarness(t);
  assert.equal(h.target,"/world");assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].method,"POST");assert.equal(JSON.parse(h.requests[0].body).bootstrap,"fixture-secret");
  assert.deepEqual(JSON.parse(h.writes.get(h.key)),h.pair);
  assert.equal(h.target.includes(h.pair.token),false);assert.equal(h.target.includes(h.pair.proof),false);
});

test("v2 bootstrap reuses a valid saved pair before spending an already-used launch link", async (t) => {
  const saved = { version:2,token:"a".repeat(43),proof:"b".repeat(43) };
  const h = await bootstrapHarness(t,{saved:JSON.stringify(saved),fetch:async init=>{
    assert.equal(init.method,undefined);assert.equal(init.headers["X-OpenWhispr-VR-Session"],saved.token);
    assert.equal(init.headers["X-OpenWhispr-VR-Proof"],saved.proof);return {ok:true,status:200};
  }});
  assert.equal(h.target,"/world");assert.equal(h.requests.length,1);
});

test("actual bootstrap and host pair once without cookies and reopen the consumed link in a new document",async t=>{
  const first=await bootstrapHarness(t,{realHttp:true});
  assert.equal(first.target,"/world");assert.equal(first.requests.length,1);assert.equal(first.requests[0].method,"POST");
  const saved=first.writes.get(first.key),pair=JSON.parse(saved);
  assert.equal(pair.version,2);assert.match(pair.token,/^[A-Za-z0-9_-]{43}$/u);assert.match(pair.proof,/^[A-Za-z0-9_-]{43}$/u);
  const reopened=await bootstrapHarness(t,{realHttp:true,fixture:first.hostFixture,saved});
  assert.equal(reopened.target,"/world");assert.equal(reopened.requests.length,1);
  assert.equal(reopened.requests[0].method,undefined,"the consumed bootstrap was not posted again");
  assert.equal(reopened.writes.get(reopened.key),saved);
});

test("v2 bootstrap clears rejected saved pairing only when unchanged and consumes a fresh bootstrap once", async (t) => {
  const saved=JSON.stringify({version:2,token:"a".repeat(43),proof:"b".repeat(43)});
  let count=0;
  const h=await bootstrapHarness(t,{saved,fetch:async init=>{
    if(!count++)return{ok:false,status:401};
    assert.equal(init.method,"POST");return{ok:true,status:200,json:async()=>({version:2,token:"t".repeat(43),proof:"p".repeat(43)})};
  }});
  assert.equal(h.target,"/world");assert.equal(h.requests.length,2);
  const newer=JSON.stringify({version:2,token:"c".repeat(43),proof:"d".repeat(43)});
  const changed=await bootstrapHarness(t,{saved,hash:"",fetch:async(_init,writes)=>{
    writes.set("openwhispr.vr.session.v2",newer);return{ok:false,status:401};
  }});
  assert.equal(changed.writes.get(changed.key),newer);
});

test("v2 bootstrap distinguishes storage, network and policy failures without consuming another bootstrap", async (t) => {
  const blocked=await bootstrapHarness(t,{storageUnavailable:true});
  assert.equal(blocked.requests.length,0);assert.match(blocked.message.textContent,/storage is unavailable/);
  const saved=JSON.stringify({version:2,token:"a".repeat(43),proof:"b".repeat(43)});
  for(const status of [403,500]){
    const h=await bootstrapHarness(t,{saved,fetch:async()=>({ok:false,status})});
    assert.equal(h.requests.length,1);assert.equal(h.writes.get(h.key),saved);
    assert.match(h.message.textContent,/refused/);assert.doesNotMatch(h.message.textContent,/expired/);
  }
  const network=await bootstrapHarness(t,{saved,fetch:async()=>{throw new Error("private network error");}});
  assert.equal(network.requests.length,1);assert.match(network.message.textContent,/could not be reached/);
  assert.doesNotMatch(network.message.textContent,/private|expired/);
  for(const saved of [" ".repeat(512),JSON.stringify({version:1,token:"a".repeat(43),proof:"b".repeat(43)}),"not JSON"]){
    const h=await bootstrapHarness(t,{saved,hash:""});assert.equal(h.requests.length,0);assert.equal(h.writes.has(h.key),false);
  }
});

test("missing WebXR offers explicit Edge handoff with the complete original URL without consuming pairing", async (t) => {
  const h=await bootstrapHarness(t,{navigator:{userAgent:"Firefox/144.0"}});
  assert.equal(h.requests.length,0);assert.equal(h.writes.size,0);assert.equal(h.cleared,true);
  assert.match(h.message.textContent,/WebXR is unavailable/);assert.equal(h.links.length,1);
  assert.equal(h.links[0].href,"microsoft-edge:"+h.originalURL);assert.equal(h.links[0].textContent,"Open in Microsoft Edge");
  const edge=await bootstrapHarness(t,{navigator:{userAgent:"Chrome/142.0 Edg/142.0"}});
  assert.equal(edge.requests.length,0);assert.equal(edge.links.length,1);assert.match(edge.message.textContent,/VR enabled/);
});

test("embedded browsers and API-present unsupported runtimes offer Edge without touching pairing storage",async t=>{
  for(const options of [{embedded:true},{navigator:{xr:{isSessionSupported:async()=>false},userAgent:"Edg/142.0"}},
    {navigator:{xr:{isSessionSupported:async()=>{throw new Error("private capability detail");}}}}]){
    const h=await bootstrapHarness(t,options);
    assert.equal(h.requests.length,0);assert.equal(h.writes.size,0);assert.equal(h.links.length,1);
    assert.equal(h.links[0].href,"microsoft-edge:"+h.originalURL);assert.equal(h.target,undefined);
    assert.doesNotMatch(h.message.textContent,/private|expired/);
    assert.match(h.message.textContent,options.embedded?/embedded browser/:/Immersive VR is unavailable/);
  }
});

test("actual browser bridge preserves helper events, rejects stale wave work, and sends mutations once", async () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../../tools/vr-visualizer/browser-bridge.js"),
    "utf8"
  );
  const handlers = new Map(),
    nodes = new Map(),
    requests = [],
    events = [],
    waveResolvers = [];
  const pendingEvents = [];
  const json = (value, status = 200) => ({ ok: status === 200, status, json: async () => value });
  const context = {
    window: {},
    AbortController,
    Uint8Array,
    setTimeout,
    clearTimeout,
    Promise,
    localStorage: { getItem: () => JSON.stringify({ version: 2, token: "t".repeat(43), proof: "p".repeat(43) }) },
    Event: class {
      constructor(type) {
        this.type = type;
      }
    },
    CustomEvent: class {
      constructor(type, options) {
        this.type = type;
        this.detail = options.detail;
      }
    },
    dispatchEvent: (event) => events.push(event),
    addEventListener: (name, callback) => handlers.set(name, callback),
    document: {
      body: { append: (node) => nodes.set(node.id, node) },
      getElementById: (id) => nodes.get(id),
      createElement: () => ({ style: {}, setAttribute() {} }),
    },
    fetch: async (url, options) => {
      requests.push({ url, options });
      assert.equal(options.credentials, "omit");
      assert.equal(options.headers["X-OpenWhispr-VR-Session"], "t".repeat(43));
      assert.equal(options.headers["X-OpenWhispr-VR-Proof"], "p".repeat(43));
      assert.equal(options.headers.Authorization, undefined);
      if (url === "/session") return json({ ok: true });
      if (url.startsWith("/api/events"))
        return new Promise((resolve, reject) => {
          pendingEvents.push(resolve);
          options.signal.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        });
      if (url.startsWith("/api/audio"))
        return {
          ok: true,
          arrayBuffer: () => new Promise((resolve) => waveResolvers.push(resolve)),
        };
      const body = JSON.parse(options.body);
      return body.method === "openDashboard" ? json({}, 503) : json({ result: { palette: "nyx" } });
    },
  };
  vm.runInNewContext(source, context);
  try {
    const bridge = context.window.openWhisprVisualizer,
      packets = [];
    bridge.onPlayback((packet) => packets.push(packet));
    assert.equal((await bridge.getSettings()).palette, "nyx");
    await flush();
    const workerId = `helper:${"d".repeat(64)}`;
    pendingEvents.shift()(
      json({
        revision: 1,
        connected: true,
        channels: {
          playback: {
            sequence: 1,
            id: 7,
            state: "playing",
            speakerId: workerId,
            speakerRole: "helper",
          },
        },
      })
    );
    await flush();
    assert.equal(waveResolvers.length, 1);
    pendingEvents.shift()(
      json({ revision: 2, connected: true, channels: { playback: { sequence: 2, state: "idle" } } })
    );
    await flush();
    waveResolvers.shift()(Uint8Array.from([82, 73, 70, 70]).buffer);
    await flush();
    assert.equal(packets.length, 1);
    assert.equal(packets[0].state, "idle", "old wave did not revive stopped playback");
    await assert.rejects(bridge.openDashboard());
    assert.equal(
      requests.filter(
        (entry) =>
          entry.url === "/api/call" && JSON.parse(entry.options.body).method === "openDashboard"
      ).length,
      1
    );
    assert.equal(
      events.filter((event) => event.type === "openwhispr-visualizer-reconnected").length,
      1
    );
  } finally {
    handlers.get("beforeunload")();
    await flush();
  }
});
