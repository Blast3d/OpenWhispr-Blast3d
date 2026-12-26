"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { BridgeHost } = require("../../tools/vscode-voice-visualizer/src/bridgeHost");
const { FeedState } = require("../../tools/vscode-voice-visualizer/src/feedState");
const manifest = require("../../tools/vscode-voice-visualizer/api-manifest.json");

const flush = () => new Promise((resolve) => setImmediate(resolve));

async function waitFor(predicate, timeoutMs = 1000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

class FakeClient extends EventEmitter {
  constructor() {
    super();
    this.state = "connected";
    this.instance = "inst-1";
    this.calls = [];
    this.audioFetches = [];
    this.audio = new Map();
    this.results = {};
    this.audioGate = null;
  }

  whenConnected(timeoutMs) {
    if (this.state === "connected") return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off("state", onState);
        reject(Object.assign(new Error("not connected"), { code: "not_connected" }));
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

  async call(method, args) {
    this.calls.push({ method, args });
    if (!(method in this.results)) throw new Error(`no result for ${method}`);
    return this.results[method];
  }

  async fetchAudio(id) {
    this.audioFetches.push(id);
    if (this.audioGate) await this.audioGate;
    return this.audio.get(id) ?? null;
  }

  snapshot(channel, snapshot, instance = this.instance) {
    this.emit("snapshot", { channel, snapshot, instance });
  }
}

function fakeWebview() {
  const messages = [];
  let listener = null;
  return {
    messages,
    postMessage: (message) => {
      messages.push(message);
      return Promise.resolve(true);
    },
    onDidReceiveMessage: (callback) => {
      listener = callback;
      return {
        dispose() {
          listener = null;
        },
      };
    },
    send: (message) => listener && listener(message),
    get listening() {
      return listener !== null;
    },
  };
}

function bytes(...values) {
  const buffer = new ArrayBuffer(values.length);
  new Uint8Array(buffer).set(values);
  return buffer;
}

function setup(options = {}) {
  const client = new FakeClient();
  const state = new FeedState();
  const host = new BridgeHost({ client, state, manifest, connectGraceMs: 60, ...options });
  const webview = fakeWebview();
  const attachment = host.attach(webview, options.attach);
  return { client, state, host, webview, attachment };
}

const results = (webview) => webview.messages.filter((m) => m.type === "result");
const events = (webview, channel) =>
  webview.messages.filter((m) => m.type === "event" && (!channel || m.channel === channel));

test("only named dashboards and fixed task packs use the docked workspace route", async () => {
  const docked = [];
  const { client, host } = setup({
    openDockedWorkspace: (id) => { docked.push(id); return { success: true }; },
    openDashboard: () => "control panel",
  });
  client.state = "disconnected";
  const allowed = ["tasks", "brain", "orchestrator", "skills-video", "skills-modeling", "skills-engineering"];
  for (const id of allowed) {
    assert.deepEqual(await host.execute("openWorkspaceDashboard", [id]), { success: true });
  }
  assert.equal(await host.execute("openWorkspaceDashboard", ["openwhispr"]), "control panel");
  assert.equal(await host.execute("openDashboard", []), "control panel");
  client.state = "connected";
  client.results.openWorkspaceDashboard = "existing route";
  for (const id of ["usage", "skills", "team-mix", "unrecognized"]) {
    assert.equal(await host.execute("openWorkspaceDashboard", [id]), "existing route");
  }
  assert.deepEqual(docked, allowed);
  assert.deepEqual(client.calls.map((call) => call.args[0]), ["usage", "skills", "team-mix", "unrecognized"]);
  host.dispose();
});

test("Open VR is local and works before the Electron feed connects", async () => {
  let calls = 0;
  const { client, webview, host } = setup({ openVR: async () => { calls++; return { success: true, state: "launch-requested" }; } });
  client.state = "disconnected";
  client.whenConnected = () => assert.fail("local Open VR must never wait for the feed");
  webview.send({ type: "call", id: 1, method: "openVR", args: [] }); await flush();
  assert.equal(calls, 1); assert.equal(results(webview)[0].ok, true);
  assert.deepEqual(results(webview)[0].value, { success: true, state: "launch-requested" });
  assert.equal(client.calls.length, 0); host.dispose();
});

test("Open VR rejects paths and arguments and never marks playback stale", async () => {
  let calls = 0;
  const { client, webview, host } = setup({ openVR: async () => { calls++; } });
  for (const [index,args] of [["C:/arbitrary.exe"],{path:"private"},null,undefined].entries()) {
    webview.send({ type: "call", id: index + 1, method: "openVR", args });
  }
  await flush();assert.equal(calls,0);assert.equal(results(webview).length,4);
  assert.ok(results(webview).every(result=>result.ok===false));
  client.emit("state","connected");assert.equal(webview.messages.some(message=>message.type==="reconnected"),false);
  assert.equal(client.calls.length,0);host.dispose();
});

test("getPlayback waits for the first snapshot and answers an idle packet", async () => {
  const { client, webview, host } = setup();
  webview.send({ type: "call", id: 1, method: "getPlayback", args: [] });
  await flush();
  assert.equal(results(webview).length, 0, "no answer before any snapshot exists");
  client.snapshot("playback", { sequence: 7, state: "idle" });
  await waitFor(() => results(webview).length === 1);
  assert.deepEqual(results(webview)[0], {
    type: "result",
    id: 1,
    ok: true,
    value: { sequence: 1, state: "idle" },
  });
  host.dispose();
});

test("a playing clip is fetched once and every delivery gets its own audio copy", async () => {
  const { client, webview, host } = setup();
  const second = fakeWebview();
  host.attach(second);
  client.audio.set("clip-1", bytes(1, 2, 3, 4));
  client.snapshot("playback", {
    sequence: 3,
    state: "playing",
    id: "clip-1",
    startedAt: 1000,
    durationMs: 4000,
    text: "hello",
    speakerRole: "main",
  });
  await waitFor(() => events(webview, "playback").length === 1 && events(second).length === 1);
  const one = events(webview, "playback")[0].packet;
  const two = events(second, "playback")[0].packet;
  assert.equal(one.state, "playing");
  assert.equal(one.text, "hello");
  assert.deepEqual([...new Uint8Array(one.audio)], [1, 2, 3, 4]);
  assert.notEqual(one.audio, two.audio, "each webview receives a separate buffer");

  webview.send({ type: "call", id: 5, method: "getPlayback", args: [] });
  await waitFor(() => results(webview).length === 1);
  const answered = results(webview)[0].value;
  assert.equal(answered.sequence, one.sequence);
  assert.deepEqual([...new Uint8Array(answered.audio)], [1, 2, 3, 4]);
  assert.equal(client.audioFetches.length, 1, "the clip is fetched only once");
  host.dispose();
});

test("a reused playback id after app restart fetches the new instance's audio", async () => {
  const { client, state, host } = setup();
  const snapshot = { sequence: 1, state: "playing", id: "1" };
  client.audio.set("1", bytes(1, 2));
  const old = state.observe("playback", snapshot, "old-app").packet;
  await host.withAudio(old);
  client.audio.set("1", bytes(8, 9));
  const current = state.observe("playback", snapshot, "new-app").packet;
  const delivered = await host.withAudio(current);
  assert.deepEqual([...new Uint8Array(delivered.audio)], [8, 9]);
  assert.equal(client.audioFetches.length, 2);
  host.dispose();
});

test("an old instance's pending fetch cannot overwrite or deliver the new clip", async () => {
  const { client, state, host } = setup();
  let finishOld;
  let fetches = 0;
  client.fetchAudio = () =>
    ++fetches === 1
      ? new Promise((resolve) => {
          finishOld = resolve;
        })
      : Promise.resolve(bytes(8, 9));
  const snapshot = { sequence: 1, state: "playing", id: "1" };
  const old = state.observe("playback", snapshot, "old-app").packet;
  const pending = host.withAudio(old);
  const current = state.observe("playback", snapshot, "new-app").packet;
  await host.withAudio(current);
  finishOld(bytes(1, 2));
  const stale = await pending;
  assert.equal(stale.state, "idle");
  assert.deepEqual([...new Uint8Array(state.audioFor("1"))], [8, 9]);
  host.dispose();
});

test("a clip that ended before its audio could be fetched is reported as idle", async () => {
  const { client, webview, host } = setup();
  client.snapshot("playback", { sequence: 2, state: "playing", id: "gone" });
  await waitFor(() => events(webview, "playback").length === 1);
  assert.deepEqual(events(webview, "playback")[0].packet, { sequence: 1, state: "idle" });
  host.dispose();
});

test("an older playing packet is not broadcast after a newer packet arrived", async () => {
  const { client, webview, host } = setup();
  let release;
  client.audioGate = new Promise((resolve) => {
    release = resolve;
  });
  client.audio.set("slow", bytes(9));
  client.snapshot("playback", { sequence: 2, state: "playing", id: "slow" });
  await flush();
  client.snapshot("playback", { sequence: 3, state: "idle" });
  await waitFor(() => events(webview, "playback").length === 1);
  release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const delivered = events(webview, "playback");
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].packet.state, "idle");
  host.dispose();
});

test("page sequences keep rising across an app restart (new instance, lower sequence)", async () => {
  const { client, webview, host } = setup();
  client.snapshot("activity", { sequence: 40, entries: [] }, "run-a");
  client.snapshot("activity", { sequence: 41, entries: [] }, "run-a");
  client.snapshot("activity", { sequence: 1, entries: [] }, "run-b");
  client.snapshot("activity", { sequence: 1, entries: [] }, "run-b");
  const sequences = events(webview, "activity").map((m) => m.packet.sequence);
  assert.deepEqual(sequences, [1, 2, 3], "the repeated run-b snapshot is not re-sent");
  host.dispose();
});

test("calls are forwarded; snapshot results are remapped and shared with other views", async () => {
  const { client, webview, host } = setup();
  const other = fakeWebview();
  host.attach(other);
  client.results.getActivity = { sequence: 5, entries: [{ id: "a" }], sessions: [] };
  client.results.saveSettings = { success: true, settings: { palette: "nyx" } };
  webview.send({ type: "call", id: 1, method: "getActivity", args: [] });
  webview.send({ type: "call", id: 2, method: "saveSettings", args: [{ palette: "nyx" }] });
  await waitFor(() => results(webview).length === 2);
  const [activity, saved] = results(webview);
  assert.equal(activity.ok, true);
  assert.equal(activity.value.sequence, 1);
  assert.deepEqual(activity.value.entries, [{ id: "a" }]);
  assert.deepEqual(saved.value, { success: true, settings: { palette: "nyx" } });
  assert.deepEqual(client.calls[1], { method: "saveSettings", args: [{ palette: "nyx" }] });
  assert.equal(
    events(other, "activity").length,
    1,
    "the other view is told about the new snapshot"
  );

  // The same snapshot arriving from the poll loop afterwards is not announced a second time.
  client.snapshot("activity", { sequence: 5, entries: [{ id: "a" }], sessions: [] });
  assert.equal(events(other, "activity").length, 1);
  host.dispose();
});

test("unknown methods and failing calls come back as errors, not hangs", async () => {
  const { client, webview, host } = setup();
  webview.send({ type: "call", id: 1, method: "nope", args: [] });
  webview.send({ type: "call", id: 2, method: "getSettings", args: [] });
  await waitFor(() => results(webview).length === 2);
  const [unknown, failing] = results(webview);
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /Unknown visualizer method/);
  assert.equal(failing.ok, false);
  assert.match(failing.error, /no result for getSettings/);
  assert.equal(client.calls.length, 1, "an unknown method never reaches the link");
  host.dispose();
});

test("a page whose calls failed while the app was down is told to refresh in place once it connects", async () => {
  const { client, webview, host } = setup();
  const healthy = fakeWebview();
  host.attach(healthy);
  client.state = "disconnected";
  webview.send({ type: "call", id: 1, method: "getActivity", args: [] });
  await waitFor(() => results(webview).length === 1);
  assert.equal(results(webview)[0].ok, false);
  assert.match(results(webview)[0].error, /not running/);

  client.state = "connected";
  client.emit("state", "connected");
  client.emit("state", "connected");
  const reconnects = (view) => view.messages.filter((m) => m.type === "reconnected");
  assert.equal(reconnects(webview).length, 1, "sent once, not on every state event");
  assert.equal(reconnects(healthy).length, 0, "a page without failed calls is left alone");
  host.dispose();
});

test("a call that fails mid-request (not a 'not connected' error) still earns a refresh", async () => {
  const { client, webview, host } = setup();
  webview.send({ type: "call", id: 1, method: "saveSettings", args: [{ size: 120 }] });
  await waitFor(() => results(webview).length === 1);
  assert.equal(results(webview)[0].ok, false, "the fake link has no result for saveSettings");
  client.emit("state", "disconnected");
  client.emit("state", "connected");
  assert.equal(webview.messages.filter((m) => m.type === "reconnected").length, 1);
  host.dispose();
});

test("a call that fails after the link already came back refreshes the page right after its error", async () => {
  const { client, webview, host } = setup();
  let fail;
  client.call = (method, args) => {
    client.calls.push({ method, args });
    return new Promise((_resolve, reject) => {
      fail = reject;
    });
  };
  webview.send({ type: "call", id: 1, method: "saveSettings", args: [{ size: 120 }] });
  await waitFor(() => typeof fail === "function");
  // The link drops and reconnects while the save is still in flight; nothing is stale yet.
  client.state = "disconnected";
  client.emit("state", "disconnected");
  client.state = "connected";
  client.emit("state", "connected");
  assert.equal(webview.messages.filter((m) => m.type === "reconnected").length, 0);
  fail(Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }));
  await waitFor(() => webview.messages.some((m) => m.type === "reconnected"));
  const order = webview.messages.filter((m) => ["result", "reconnected"].includes(m.type));
  assert.deepEqual(
    order.map((m) => m.type),
    ["result", "reconnected"],
    "the failure is reported before the refresh"
  );
  client.emit("state", "connected");
  assert.equal(
    webview.messages.filter((m) => m.type === "reconnected").length,
    1,
    "the page is not left stale for another refresh"
  );
  host.dispose();
});

test("a failed save while the app was down also refreshes the page once it connects", async () => {
  const { client, webview, host } = setup();
  client.state = "disconnected";
  webview.send({ type: "call", id: 1, method: "saveSettings", args: [{ size: 120 }] });
  await waitFor(() => results(webview).length === 1);
  assert.equal(results(webview)[0].ok, false);
  client.state = "connected";
  client.emit("state", "connected");
  assert.equal(webview.messages.filter((m) => m.type === "reconnected").length, 1);
  host.dispose();
});

test("a call made during connection waits for the link instead of failing", async () => {
  const { client, webview, host } = setup({ connectGraceMs: 500 });
  client.state = "connecting";
  client.results.getSettings = { palette: "vesper" };
  webview.send({ type: "call", id: 1, method: "getSettings", args: [] });
  await flush();
  assert.equal(results(webview).length, 0);
  client.state = "connected";
  client.emit("state", "connected");
  await waitFor(() => results(webview).length === 1);
  assert.deepEqual(results(webview)[0].value, { palette: "vesper" });
  host.dispose();
});

test("diagnostics collects each page's report and times out silent pages", async () => {
  const { webview, host } = setup();
  const silent = fakeWebview();
  host.attach(silent);
  const pending = host.diagnostics(80);
  await flush();
  const request = webview.messages.find((m) => m.type === "diagnostics-request");
  assert.ok(request, "the page is asked for diagnostics");
  webview.send({ type: "shim-ready" });
  webview.send({
    type: "diagnostics",
    id: request.id,
    data: { canvases: 4, audioContexts: ["running"] },
  });
  const reports = await pending;
  assert.equal(reports.length, 2);
  assert.deepEqual(reports[0], { canvases: 4, audioContexts: ["running"], ready: true });
  assert.equal(reports[1].error, "no response from the page");
  host.dispose();
});

test("detaching a webview stops delivery to it; dispose releases the client listeners", async () => {
  const { client, webview, host, attachment } = setup();
  attachment.dispose();
  assert.equal(webview.listening, false);
  client.snapshot("activity", { sequence: 1, entries: [] });
  assert.equal(webview.messages.length, 0);
  host.dispose();
  assert.equal(client.listenerCount("snapshot"), 0);
  assert.equal(client.listenerCount("state"), 0);
});

test("a call answered with older activity than the poll already delivered returns the newer state", async () => {
  const { client, webview, host } = setup();
  client.snapshot("activity", { sequence: 11, entries: [{ id: "newer" }] });
  client.results.getActivity = { sequence: 10, entries: [{ id: "older" }] };
  webview.send({ type: "call", id: 1, method: "getActivity", args: [] });
  await waitFor(() => results(webview).length === 1);
  const value = results(webview)[0].value;
  assert.deepEqual(value.entries, [{ id: "newer" }]);
  assert.equal(value.sequence, events(webview, "activity")[0].packet.sequence);
  assert.equal(events(webview, "activity").length, 1, "the older state is not broadcast");
  host.dispose();
});
