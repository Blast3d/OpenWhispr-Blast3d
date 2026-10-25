"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const manifest = require("../../tools/vscode-voice-visualizer/api-manifest.json");

const shimSource = fs.readFileSync(
  path.join(__dirname, "../../tools/vscode-voice-visualizer/webview/shim.js"),
  "utf8"
);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Runs the real shim file in a sandbox that looks enough like a VS Code webview document.
function load({
  withAudio = true,
  audioStartState = "suspended",
  elements = {},
  activated = false,
} = {}) {
  const posted = [];
  const handlers = { message: [], pointerdown: [], keydown: [] };
  const created = [];
  const body = { children: [] };
  class FakeAudioContext {
    constructor() {
      this.state = audioStartState;
      this.resumed = 0;
      this.closed = false;
      created.push(this);
    }
    resume() {
      this.resumed += 1;
      this.state = "running";
      return Promise.resolve();
    }
    close() {
      this.closed = true;
      this.state = "closed";
      return Promise.resolve();
    }
  }
  const dom = {
    "openwhispr-bridge-manifest": {
      textContent: JSON.stringify({
        methods: manifest.methods,
        subscriptions: manifest.subscriptions,
      }),
    },
    ...elements,
  };
  const dispatched = [];
  const window = {
    addEventListener: (type, handler) => {
      if (handlers[type]) handlers[type].push(handler);
    },
    dispatchEvent: (event) => dispatched.push(event.type),
  };
  if (withAudio) window.AudioContext = FakeAudioContext;
  const userActivation = { hasBeenActive: activated };
  const sandbox = {
    window,
    navigator: { userActivation },
    document: {
      readyState: "complete",
      body,
      getElementById: (id) => dom[id] || body.children.find((child) => child.id === id) || null,
      querySelectorAll: () => [{}, {}, {}],
      createElement: (tag) => {
        const element = {
          tag,
          attributes: {},
          setAttribute: (name, value) => (element.attributes[name] = value),
          remove: () => {
            body.children = body.children.filter((child) => child !== element);
          },
        };
        return element;
      },
      addEventListener() {},
    },
    setTimeout,
    Event: class {
      constructor(type) {
        this.type = type;
      }
    },
    // Objects made inside the sandbox have another realm's prototypes; copy them out as plain data.
    acquireVsCodeApi: () => ({
      postMessage: (message) => posted.push(JSON.parse(JSON.stringify(message))),
    }),
    console: { error() {} },
  };
  body.appendChild = (element) => body.children.push(element);
  vm.runInNewContext(shimSource, sandbox);
  return {
    api: window.openWhisprVisualizer,
    window,
    dispatched,
    body,
    posted,
    created,
    userActivation,
    deliver: (data) => handlers.message.forEach((handler) => handler({ data })),
    press: () => {
      userActivation.hasBeenActive = true;
      handlers.pointerdown.forEach((handler) => handler({}));
    },
    diagnostics: (id = 1) => {
      handlers.message.forEach((handler) => handler({ data: { type: "diagnostics-request", id } }));
      return posted.filter((m) => m.type === "diagnostics").at(-1).data;
    },
  };
}

test("exposes the manifest and local Open VR members, frozen, and announces itself", () => {
  const { api, posted } = load();
  assert.deepEqual(
    Object.keys(api).sort(),
    [...manifest.methods, ...Object.keys(manifest.subscriptions), "openVR"].sort()
  );
  assert.ok(Object.isFrozen(api));
  assert.deepEqual(posted, [{ type: "shim-ready" }]);
});

test("local Open VR posts no caller-supplied path, URL or arguments", async () => {
  const {api,posted,deliver}=load({withAudio:false});
  const request=api.openVR("C:/arbitrary.exe",{url:"https://private.invalid"});
  assert.deepEqual(posted.at(-1),{type:"call",id:1,method:"openVR",args:[]});
  deliver({type:"result",id:1,ok:true,value:{success:true,state:"launch-requested"}});
  assert.deepEqual(await request,{success:true,state:"launch-requested"});
});

test("methods post a numbered call and settle from the matching result", async () => {
  const { api, posted, deliver } = load();
  const first = api.saveSettings({ palette: "nyx" });
  const second = api.getActivity();
  const calls = posted.filter((m) => m.type === "call");
  assert.deepEqual(calls[0], {
    type: "call",
    id: 1,
    method: "saveSettings",
    args: [{ palette: "nyx" }],
  });
  assert.deepEqual(calls[1], { type: "call", id: 2, method: "getActivity", args: [] });

  deliver({ type: "result", id: 2, ok: false, error: "link down" });
  deliver({ type: "result", id: 1, ok: true, value: { success: true } });
  deliver({ type: "result", id: 99, ok: true, value: "stray" });
  assert.deepEqual(await first, { success: true });
  await assert.rejects(second, /link down/);
});

test("subscriptions receive their channel's packets until unsubscribed", () => {
  const { api, deliver } = load();
  const seen = [];
  const other = [];
  const off = api.onPlayback((packet) => seen.push(packet));
  api.onPlayback(() => {
    throw new Error("a broken listener must not stop the others");
  });
  api.onPlayback((packet) => other.push(packet));
  api.onActivity((packet) => seen.push({ activity: packet }));

  deliver({ type: "event", channel: "playback", packet: { sequence: 1 } });
  deliver({ type: "event", channel: "activity", packet: { sequence: 9 } });
  deliver({ type: "event", channel: "claude-activity", packet: { sequence: 3 } });
  off();
  deliver({ type: "event", channel: "playback", packet: { sequence: 2 } });

  assert.deepEqual(seen, [{ sequence: 1 }, { activity: { sequence: 9 } }]);
  assert.deepEqual(other, [{ sequence: 1 }, { sequence: 2 }]);
  assert.throws(() => api.onPlayback("nope"), /callback function/);
});

test("ignores messages that are not objects", () => {
  const { deliver, posted } = load();
  assert.doesNotThrow(() => {
    deliver(null);
    deliver("text");
    deliver(42);
  });
  assert.equal(posted.length, 1);
});

test("a reconnected message tells the page to refresh in place and keeps its audio unlock", () => {
  const shim = load();
  shim.press();
  const context = new shim.window.AudioContext();
  shim.press();
  shim.deliver({ type: "reconnected" });
  assert.deepEqual(shim.dispatched, ["openwhispr-visualizer-reconnected"]);
  assert.equal(context.state, "running", "the unlocked context is untouched");
  assert.deepEqual(shim.posted, [{ type: "shim-ready" }], "nothing is sent back to the host");
});

test("diagnostics report page state, audio contexts and the last packet per channel", () => {
  const shim = load({
    audioStartState: "running",
    elements: {
      status: { dataset: { state: "speaking" } },
      statusText: { textContent: "Speaking · OpenWhispr" },
      err: { textContent: "" },
    },
  });
  const context = new shim.window.AudioContext();
  assert.ok(context instanceof shim.created[0].constructor, "the page still gets a real context");
  shim.deliver({
    type: "event",
    channel: "playback",
    packet: { sequence: 4, state: "playing", audio: new ArrayBuffer(8) },
  });
  assert.deepEqual(shim.diagnostics(7), {
    readyState: "complete",
    canvases: 3,
    audioContexts: ["running"],
    audioBlocked: false,
    audioHint: false,
    userActivated: false,
    statusState: "speaking",
    statusText: "Speaking · OpenWhispr",
    errorText: "",
    delivered: { playback: { sequence: 4, state: "playing", hasAudio: true } },
    bridge: Object.keys(shim.window.openWhisprVisualizer),
  });
});

test("when audio cannot start, a hint asks for one click that resumes every context", async () => {
  const shim = load({ audioStartState: "suspended" });
  await wait(300);
  assert.equal(shim.created[0].closed, true, "the load-time probe is closed again");
  assert.equal(shim.body.children.length, 1, "the hint is shown before the first clip");
  assert.equal(shim.body.children[0].id, "openwhispr-audio-hint");
  assert.match(shim.body.children[0].textContent, /Click once/);

  const pageContext = new shim.window.AudioContext();
  await wait(300);
  let report = shim.diagnostics();
  assert.equal(report.audioBlocked, true);
  assert.equal(report.audioHint, true);
  assert.deepEqual(report.audioContexts, ["suspended"]);

  shim.press();
  assert.equal(pageContext.resumed, 1);
  assert.equal(shim.body.children.length, 0, "the hint goes away");
  report = shim.diagnostics();
  assert.deepEqual(report.audioContexts, ["running"]);
  assert.equal(report.audioBlocked, false);
  assert.equal(report.audioHint, false);
  assert.equal(report.userActivated, true);
});

test("no hint when audio is allowed or the page was already clicked", async () => {
  const allowed = load({ audioStartState: "running" });
  await wait(300);
  assert.equal(allowed.body.children.length, 0);
  assert.equal(allowed.created[0].closed, true);

  const clicked = load({ audioStartState: "suspended", activated: true });
  await wait(300);
  assert.equal(clicked.created.length, 0, "no probe once the user has interacted");
  assert.equal(clicked.body.children.length, 0);
});

test("works on a document without audio or status elements", () => {
  const shim = load({ withAudio: false });
  const report = shim.diagnostics();
  assert.deepEqual(report.audioContexts, []);
  assert.equal(report.statusState, null);
  assert.equal(report.statusText, null);
  assert.deepEqual(report.delivered, {});
});
