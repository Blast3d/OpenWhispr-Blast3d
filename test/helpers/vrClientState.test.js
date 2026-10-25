const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { EventEmitter } = require("node:events");
const { createHost, LIMITS } = require("../../tools/vr-visualizer/host.cjs");

class Client extends EventEmitter {
  constructor() { super(); this.state = "disconnected"; }
  async start() { this.state = "connected"; this.emit("state", this.state); }
  async stop() {}
  async call() { assert.fail("local state must never call the upstream core"); }
}
async function fixture(t, options = {}) {
  const temporary = fs.realpathSync(os.tmpdir()), directory = fs.mkdtempSync(path.join(temporary, "ow-vr-client-state-"));
  for (const name of ["index.html", "three.min.js", "JetBrainsMono.woff2"]) fs.writeFileSync(path.join(directory, name), "fixture");
  const records = [], host = createHost({ pageDir: directory, workspaceRoot: directory, client: new Client(),
    ...options, onDiagnostic(record) { records.push(record); return options.onDiagnostic?.(record); } });
  const info = await host.start();
  t.after(async () => {
    await host.stop(); assert.equal(path.dirname(directory), temporary);
    fs.rmSync(directory, { recursive: true, force: true });
  });
  async function request(route, { method = "POST", headers = {}, body, rawBody } = {}) {
    const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const req = http.request(info.origin + route, { method, headers: {
        ...(payload === undefined ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }), ...headers,
      } }, res => {
        let raw = ""; res.on("data", bytes => { raw += bytes; });
        res.on("end", () => resolve({ status: res.statusCode, value: JSON.parse(raw) }));
      }); req.on("error", reject); req.end(payload);
    });
  }
  const origin = { Origin: info.origin, "Sec-Fetch-Site": "same-origin" };
  const pair = await request("/session", { headers: origin, body: { bootstrap: new URL(info.url).hash.slice(11) } });
  assert.equal(pair.status, 200);
  const auth = { ...origin, "X-OpenWhispr-VR-Session": pair.value.token, "X-OpenWhispr-VR-Proof": pair.value.proof };
  return { records, host, info, auth, origin, request };
}
const idle = { transport: "idle", playback: "idle", context: "unavailable", caption: false, energy: false };
const playing = { transport: "audio-ready", playback: "playing", context: "running", caption: true, energy: true };

test("local client-state reports are coarse, frozen, deduplicated and lazily limited to four changes per second", async t => {
  let now = 1000;
  const h = await fixture(t, { clock: () => now });
  const report = body => h.request("/api/client-state", { headers: h.auth, body });
  assert.deepEqual(await report(idle), { status: 202, value: { success: true } });
  assert.deepEqual(h.records.at(-1), { type: "client", ...idle });
  now += 249;
  assert.equal((await report(playing)).status, 202);
  assert.equal(h.records.filter(x => x.type === "client").length, 1);
  now++;
  assert.equal((await report(playing)).status, 202);
  const last = h.records.at(-1);
  assert.deepEqual(last, { type: "client", ...playing }); assert.ok(Object.isFrozen(last));
  now += 1000;
  await report(playing);
  assert.equal(h.records.filter(x => x.type === "client").length, 2, "identical states remain deduplicated after the rate interval");
  assert.deepEqual(h.host.getDiagnostics(), last);
  assert.deepEqual(Object.keys(last).sort(), ["caption", "context", "energy", "playback", "transport", "type"]);
});

test("client-state requires paired credentials and exact origin with no public read or upstream forwarding", async t => {
  const h = await fixture(t);
  for (const headers of [h.origin, { ...h.auth, "X-OpenWhispr-VR-Proof": "x".repeat(43) }])
    assert.equal((await h.request("/api/client-state", { headers, body: playing })).status, 401);
  for (const Origin of ["null", "https://private.invalid"])
    assert.equal((await h.request("/api/client-state", { headers: { ...h.auth, Origin }, body: playing })).status, 403);
  const noOrigin = { ...h.auth }; delete noOrigin.Origin;
  assert.equal((await h.request("/api/client-state", { headers: noOrigin, body: playing })).status, 403);
  assert.equal((await h.request("/api/client-state", { method: "GET", headers: h.auth })).status, 404);
  assert.equal(h.records.some(x => x.type === "client"), false);
  assert.equal((await h.request("/api/client-state", { headers: h.auth, body: playing })).status, 202);
  assert.equal((await h.request("/session/logout", { headers: h.auth, body: {} })).status, 200);
  assert.equal((await h.request("/api/client-state", { headers: h.auth, body: playing })).status, 401);
});

test("client-state rejects extra fields, arbitrary strings, wrong primitive types and oversized bodies without logging them", async t => {
  const h = await fixture(t);
  const invalid = [null, [], {}, { ...idle, text: "private speech content" }, { ...idle, transport: "private transport string" },
    { ...idle, playback: "other" }, { ...idle, context: "interrupted" }, { ...idle, caption: "true" }, { ...idle, energy: 1 }];
  for (const body of invalid) {
    const response = await h.request("/api/client-state", { headers: h.auth, body });
    assert.equal(response.status, 400); assert.equal(response.value.error.code, "invalid_client_state");
  }
  assert.equal((await h.request("/api/client-state", { headers: h.auth, rawBody: "{" })).status, 400);
  assert.equal((await h.request("/api/client-state", { headers: h.auth, body: { ...idle, text: "x".repeat(LIMITS.body) } })).status, 413);
  assert.equal(h.records.some(x => x.type === "client"), false);
  const logged = JSON.stringify(h.records);
  for (const secret of ["private speech content", "private transport string", h.info.origin,
    h.auth["X-OpenWhispr-VR-Session"], h.auth["X-OpenWhispr-VR-Proof"]]) assert.equal(logged.includes(secret), false);
});

test("client callbacks cannot break delivery and slow reports reserve the existing shared RPC budget", async t => {
  const h = await fixture(t, { onDiagnostic(record) { if (record.type === "client") throw new Error("private callback detail"); } });
  assert.equal((await h.request("/api/client-state", { headers: h.auth, body: playing })).status, 202);
  const slow = Array.from({ length: LIMITS.calls }, () => {
    const req = http.request(h.info.origin + "/api/client-state", { method: "POST", headers: { ...h.auth,
      "Content-Type": "application/json", "Content-Length": 2 } });
    req.on("error", () => {}); req.flushHeaders(); return req;
  });
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal((await h.request("/api/client-state", { headers: h.auth, body: idle })).status, 429);
    assert.equal((await h.request("/api/call", { headers: h.auth, body: { method: "getPlayback", args: [] } })).status, 429);
  } finally { for (const req of slow) req.destroy(); }
});
