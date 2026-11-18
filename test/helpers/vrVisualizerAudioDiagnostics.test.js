const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const read = (name) => fs.readFileSync(path.join(__dirname, "../../", name), "utf8");
const bridgeSource = read("tools/vr-visualizer/browser-bridge.js");
const liveSource = read("examples/readback-avatar/live-audio.js");
const original = read("examples/readback-avatar/original/preview.html");
const audioFunction = original.slice(original.indexOf("  async function audio()"), original.indexOf("  function bytes("));
const flush = () => new Promise(setImmediate);
const plain = (value) => JSON.parse(JSON.stringify(value));
const storageKey = "openwhispr.vr.session.v2";
const credentials = { version: 2, token: "A".repeat(43), proof: "B".repeat(43) };
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function fixture(t, options = {}) {
  const handlers = new Map(), nodes = new Map(), polls = [], waves = [];
  const starts = [], captions = [], speakers = [], errors = [], gains = [], decoded = [], requests = [], removals = [];
  let stored = Object.hasOwn(options, "stored") ? options.stored : JSON.stringify(credentials);
  let currentPacket = { sequence: 0, state: "idle" };
  class AudioContext {
    constructor() { this.state = "suspended"; this.currentTime = 10; }
    createAnalyser() { return { connect() {}, disconnect() {} }; }
    async resume() { if (options.resume) await options.resume.promise; this.state = "running"; }
    async decodeAudioData(bytes) {
      decoded.push(new Uint8Array(bytes));
      if (options.decode) return options.decode.promise;
      return { duration: 20 };
    }
    createGain() { const gain = { gain: { value: 1 }, connect() {} }; gains.push(gain); return gain; }
    createBufferSource() {
      return { connect() {}, stop() {}, start(...args) { starts.push(args); } };
    }
    async close() { this.state = "closed"; }
  }
  const json = (value, status = 200) => ({ ok: status === 200, status, json: async () => value });
  const context = vm.createContext({
    window: { AudioContext }, Uint8Array, AbortController, setTimeout, clearTimeout,
    localStorage: {
      getItem(key) { assert.equal(key, storageKey); if (options.storageThrows) throw new Error("private-storage-detail"); return stored; },
      removeItem(key) { assert.equal(key, storageKey); removals.push(key); stored = null; },
    },
    sessionStorage: { getItem() { assert.fail("v2 must not read the old sessionStorage proof"); } },
    Event: class { constructor(type) { this.type = type; } },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    addEventListener(name, callback) {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name).push(callback);
    },
    dispatchEvent(event) { for (const callback of handlers.get(event.type) || []) callback(event); },
    document: {
      body: { append(node) { nodes.set(node.id, node); } },
      getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, { style: {}, dataset: {}, addEventListener() {} });
        return nodes.get(id);
      },
      createElement: () => ({ style: {}, setAttribute() {} }),
    },
    fetch: async (url, init) => {
      requests.push({ url, init });
      assert.equal(init.headers.Authorization, undefined);
      assert.equal(init.headers.Cookie, undefined); assert.equal(init.credentials, "omit");
      const pair = JSON.parse(stored);
      assert.equal(init.headers["X-OpenWhispr-VR-Session"], pair.token);
      assert.equal(init.headers["X-OpenWhispr-VR-Proof"], pair.proof);
      if (url === "/session") {
        if (options.sessionError) throw new Error("private-network-detail");
        return json({ ok: true }, options.sessionStatus || 200);
      }
      if (url.startsWith("/api/events")) {
        const poll = deferred();
        polls.push(poll);
        init.signal.addEventListener("abort", () => poll.reject(new Error("stopped")), { once: true });
        return poll.promise;
      }
      if (url.startsWith("/api/audio")) {
        const wave = deferred(); waves.push(wave); return wave.promise;
      }
      const { method } = JSON.parse(init.body);
      if (options.rpcResponses?.[method]) return options.rpcResponses[method].promise;
      return json({ result: method === "getPlayback" ? currentPacket : { success: true } }, options.rpcStatus || 200);
    },
    recordCaption: (...args) => captions.push(args),
    recordSpeaker: (...args) => speakers.push(args),
    recordError: (message) => errors.push(message),
  });
  vm.runInContext(bridgeSource, context);
  vm.runInContext(`(() => {
    const $=id=>document.getElementById(id);
    let actx=null,analyser=null,current=null,speaking=false,peakDb=0,playStart=0,playDur=0;
    function finish(){speaking=false;current=null;}
    function stop(){current?.stop();finish();}
    ${audioFunction}
    const speakerVisuals={begin:recordSpeaker};
    const setCaption=recordCaption,showError=recordError;
    const visualizerControls={reconnect:async()=>{}};
    const activityConsole={refresh:async()=>{}},claudeActivityConsole={refresh:async()=>{}};
    const antigravityActivityConsole={refresh:async()=>{}},grokActivityConsole={refresh:async()=>{}};
    ${liveSource}
    window.fixture={finish,get speaking(){return speaking;}};
  })();`, context);
  t.after(async () => {
    for (const callback of handlers.get("beforeunload") || []) callback();
    await flush();
  });
  await flush();
  async function event(packet) {
    currentPacket = packet;
    const poll = polls.shift(); assert.ok(poll, "watch is waiting");
    poll.resolve(json({ revision: packet.sequence + 1, connected: true, channels: { playback: packet } }));
    await flush();
  }
  const transport = () => plain(context.window.openWhisprVisualizer.readbackDiagnostics);
  const audio = () => plain(context.window.getOpenWhisprAudioDiagnostics());
  return { context, event, waves, starts, captions, speakers, errors, gains, decoded, transport, audio, requests, removals, nodes,
    get stored() { return stored; }, set stored(value) { stored = value; } };
}

const playing = (sequence = 1) => ({
  sequence, state: "playing", id: 7, startedAt: Date.now() - 500, durationMs: 20000,
  text: "Private fixture caption", speakerRole: "helper", speakerId: "helper:unknown", speakerName: "Worker",
});
const waveResponse = (bytes = Uint8Array.from([82, 73, 70, 70, 1, 2, 3, 4])) => ({
  ok: true, status: 200, arrayBuffer: async () => bytes.buffer,
});

test("v2 reopens stored credentials without cookies or another bootstrap request", async (t) => {
  const first = await fixture(t), reopened = await fixture(t, { stored: first.stored });
  for (const h of [first, reopened]) {
    assert.ok(h.requests.length >= 3);
    assert.ok(h.requests.every(({ url, init }) => !url.includes("bootstrap") && !(url === "/session" && init.method === "POST")));
    assert.ok(h.requests.every(({ init }) => init.credentials === "omit" && init.headers.Cookie === undefined && init.headers.Authorization === undefined));
    assert.ok(h.requests.every(({ init }) => init.headers["X-OpenWhispr-VR-Session"] === credentials.token && init.headers["X-OpenWhispr-VR-Proof"] === credentials.proof));
    assert.equal(h.removals.length, 0);
  }
});

test("missing, malformed and oversized v2 storage never dispatches an authenticated request", async (t) => {
  const invalid = [null, "", "not-json", "[]", "null", JSON.stringify({ ...credentials, version: 1 }),
    JSON.stringify({ ...credentials, proof: "private-invalid-proof" }), JSON.stringify({ ...credentials, token: "A".repeat(44) }),
    JSON.stringify({ ...credentials, extra: "private-extra-detail" }), JSON.stringify(credentials).padEnd(512, " ")];
  for (const stored of invalid) {
    const h = await fixture(t, { stored });
    assert.equal(h.requests.length, 0); assert.deepEqual(h.transport(), { state: "waiting", connected: false });
    assert.equal(h.audio().state, "sync-failed");
    assert.equal(h.nodes.get("vrBridgeStatus").textContent, "This VR window needs pairing. Open its launcher page to connect.");
    assert.ok(!h.nodes.get("vrBridgeStatus").textContent.includes("private"));
  }
  const denied = await fixture(t, { storageThrows: true }); assert.equal(denied.requests.length, 0);
  assert.match(denied.nodes.get("vrBridgeStatus").textContent, /needs pairing/u);
});

test("each private call reads the current v2 pair and storage clearing prevents another mutation", async (t) => {
  const h = await fixture(t), next = { version: 2, token: "C".repeat(43), proof: "D".repeat(43) };
  h.stored = JSON.stringify(next); await h.context.window.openWhisprVisualizer.getSettings();
  const request = h.requests.at(-1);
  assert.equal(request.init.headers["X-OpenWhispr-VR-Session"], next.token);
  assert.equal(request.init.headers["X-OpenWhispr-VR-Proof"], next.proof);
  h.stored = null; const before = h.requests.length;
  await assert.rejects(h.context.window.openWhisprVisualizer.saveSettings({ flow: 90 }), error => error.code === "needs_pairing");
  assert.equal(h.requests.length, before);
});

test("an unauthorized mutation clears only its unchanged stored pair and is never retried", async (t) => {
  const options = {}, h = await fixture(t, options); options.rpcStatus = 401;
  await assert.rejects(h.context.window.openWhisprVisualizer.saveSettings({ flow: 90 }), error => error.status === 401);
  await flush();
  assert.equal(h.stored, null); assert.equal(h.removals.length, 1);
  const mutations = h.requests.filter(({ init }) => init.body && JSON.parse(init.body).method === "saveSettings");
  assert.equal(mutations.length, 1);
  await assert.rejects(h.context.window.openWhisprVisualizer.saveSettings({ flow: 90 }), error => error.code === "needs_pairing");
  assert.equal(h.requests.filter(({ init }) => init.body && JSON.parse(init.body).method === "saveSettings").length, 1);
});

test("an old unauthorized response cannot erase credentials replaced during that request", async (t) => {
  const response = deferred(), h = await fixture(t, { rpcResponses: { getSettings: response } });
  const pending = h.context.window.openWhisprVisualizer.getSettings(); await flush();
  const next = JSON.stringify({ version: 2, token: "E".repeat(43), proof: "F".repeat(43) }); h.stored = next;
  response.resolve({ ok: false, status: 401 });
  await assert.rejects(pending, error => error.status === 401);
  assert.equal(h.stored, next); assert.equal(h.removals.length, 0);
});

test("blocked or unavailable readiness is distinct from pairing and never exposes raw failures", async (t) => {
  for (const options of [{ sessionStatus: 403 }, { sessionError: true }]) {
    const h = await fixture(t, options), message = h.nodes.get("vrBridgeStatus").textContent;
    assert.equal(h.requests.length, 1); assert.equal(h.removals.length, 0); assert.equal(h.stored, JSON.stringify(credentials));
    assert.doesNotMatch(message, /expired|fresh.*link|private-network-detail/u);
    assert.match(message, options.sessionStatus === 403 ? /request was blocked/u : /bridge is unavailable/u);
    assert.ok(!JSON.stringify(h.transport()).includes(credentials.token));
    assert.ok(!JSON.stringify(h.audio()).includes(credentials.proof));
  }
});

test("actual bridge and live adapter fetch, decode and start one silent analyser with stable helper metadata", async (t) => {
  const decode = deferred(), h = await fixture(t, { decode });
  assert.deepEqual(h.transport(), { state: "idle", connected: false });
  await h.event({ sequence: 1, state: "idle" });
  await h.event(playing(2));
  assert.deepEqual(h.transport(), { state: "fetching", connected: true });
  h.waves.shift().resolve(waveResponse()); await flush();
  assert.deepEqual(h.transport(), { state: "audio-ready", connected: true });
  assert.deepEqual(h.audio(), { state: "decoding", contextState: "running" });
  decode.resolve({ duration: 20 }); await flush();
  assert.deepEqual(h.audio(), { state: "playing", contextState: "running" });
  assert.equal(h.starts.length, 1); assert.equal(h.starts[0][0], 0);
  assert.ok(h.starts[0][1] >= .5 && h.starts[0][1] < 2);
  assert.deepEqual([...h.decoded[0]], [82, 73, 70, 70, 1, 2, 3, 4]);
  assert.equal(h.gains.length, 1); assert.equal(h.gains[0].gain.value, 0);
  assert.equal(h.captions.length, 1); assert.equal(h.speakers[0][0], "helper");
  assert.deepEqual(plain(h.speakers[0][3]), { id: "helper:unknown", name: "Worker" });
  assert.equal(h.errors.filter(Boolean).length, 0);
  h.context.window.fixture.finish();
  assert.equal(h.audio().state, "idle", "natural completion is reflected without another packet");
});

test("a pending browser audio resume reports decoding and suspended before decode or source start", async (t) => {
  const resume = deferred(), h = await fixture(t, { resume });
  await h.event(playing()); h.waves.shift().resolve(waveResponse()); await flush();
  assert.deepEqual(h.audio(), { state: "decoding", contextState: "suspended" });
  assert.equal(h.decoded.length, 0); assert.equal(h.starts.length, 0);
  resume.resolve(); await flush();
  assert.deepEqual(h.audio(), { state: "playing", contextState: "running" });
});

test("wave failure remains visible after idle while old playback stops and no private metadata enters diagnostics", async (t) => {
  const h = await fixture(t);
  await h.event(playing());
  h.waves.shift().resolve({ ok: false, status: 404 }); await flush();
  assert.deepEqual(h.transport(), { state: "audio-failed", connected: true });
  assert.equal(h.audio().state, "idle"); assert.equal(h.starts.length, 0);
  await h.event({ sequence: 2, state: "idle" });
  assert.equal(h.transport().state, "audio-failed");
  assert.deepEqual(Object.keys(h.context.window.openWhisprVisualizer.readbackDiagnostics).sort(), ["connected", "state"]);
  assert.deepEqual(Object.keys(h.context.window.getOpenWhisprAudioDiagnostics()).sort(), ["contextState", "state"]);
  assert.ok(Object.isFrozen(h.context.window.openWhisprVisualizer.readbackDiagnostics));
  assert.ok(Object.isFrozen(h.context.window.getOpenWhisprAudioDiagnostics()));
  await h.event(playing(3)); h.waves.shift().resolve(waveResponse()); await flush();
  assert.equal(h.transport().state, "audio-ready"); assert.equal(h.audio().state, "playing");
});

test("decode failures are visible, preserve the error label and never start a source", async (t) => {
  const decode = deferred(), h = await fixture(t, { decode });
  await h.event(playing()); h.waves.shift().resolve(waveResponse()); await flush();
  decode.reject(new Error("private decoder detail")); await flush();
  assert.deepEqual(h.audio(), { state: "sync-failed", contextState: "running" });
  assert.equal(h.starts.length, 0);
  assert.deepEqual(h.errors.filter(Boolean), ["The voice visualization could not sync to this readback."]);
  await h.event({ sequence: 2, state: "idle" });
  assert.equal(h.audio().state, "sync-failed");
});

test("old wave and decode work cannot replace newer idle diagnostics or start stale playback", async (t) => {
  const decode = deferred(), h = await fixture(t, { decode });
  await h.event(playing()); const oldWave = h.waves.shift();
  await h.event({ sequence: 2, state: "idle" });
  oldWave.resolve(waveResponse()); await flush();
  assert.equal(h.transport().state, "idle"); assert.equal(h.decoded.length, 0);
  await h.event(playing(3)); h.waves.shift().resolve(waveResponse()); await flush();
  assert.equal(h.audio().state, "decoding");
  await h.event({ sequence: 4, state: "idle" });
  decode.resolve({ duration: 20 }); await flush();
  assert.equal(h.starts.length, 0); assert.equal(h.audio().state, "idle");
});
