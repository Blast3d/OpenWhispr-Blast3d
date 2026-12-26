"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  ControlPanelTab,
  nextDelay,
} = require("../../tools/vscode-voice-visualizer/src/controlPanelTab");

const extensionPath = path.join(__dirname, "../../tools/vscode-voice-visualizer");
const disposable = { dispose() {} };

test("the frame budget includes capture time, slows when still and never spins on overrun", () => {
  const delay = (options) =>
    nextDelay({
      active: true,
      interactive: true,
      incremental: true,
      full: false,
      changed: true,
      unchanged: 0,
      elapsed: 15,
      ...options,
    });
  assert.equal(delay(), 27);
  assert.equal(delay({ elapsed: 6 }), 36);
  assert.equal(delay({ elapsed: 200 }), 12);
  assert.equal(delay({ elapsed: 170, full: true }), 40);
  assert.equal(delay({ interactive: false }), 35);
  assert.ok(delay({ changed: false, unchanged: 8 }) <= 80);
  const idle = { changed: false, interactive: false, elapsed: 0 };
  assert.equal(delay({ ...idle, unchanged: 1 }), 100);
  assert.equal(delay({ ...idle, unchanged: 4 }), 400);
  assert.equal(delay({ ...idle, unchanged: 99, active: false }), 800);
  assert.equal(delay({ ...idle, changed: true, active: false, incremental: false }), 250);
});

test("only a painted frame can be a delta base, and a rejected paint requests a new image", async (t) => {
  const { tab, receive, frame, requests, messages } = setup(t);
  delete frame.data;
  const id = "a".repeat(36);
  Object.assign(frame, {
    id,
    base: null,
    patches: [{ x: 0, y: 0, data: "YQ==" }],
    pixelWidth: 800,
    pixelHeight: 500,
  });
  receive({ type: "ready" });
  const pending = tab.refresh();
  await new Promise(setImmediate);
  assert.equal(requests[0].panelFrame, "png");
  assert.equal(messages[0].type, "patches");
  assert.ok(!JSON.stringify(messages).includes("private-capability"));
  receive({ type: "painted", id: "unrelated", ok: true });
  await tab.refresh();
  assert.equal(requests.length, 1);
  receive({ type: "painted", id, ok: true });
  await pending;
  Object.assign(frame, { base: id, patches: [] });
  await tab.refresh();
  assert.equal(requests[1].panelFrame, "png:" + id);
  assert.equal(messages.length, 1);
  Object.assign(frame, { id: "b".repeat(36), patches: [{ x: 2, y: 1, data: "YQ==" }] });
  const update = tab.refresh();
  await new Promise(setImmediate);
  receive({ type: "painted", id: frame.id, ok: false });
  await update;
  assert.equal(messages.at(-1).type, "status");
  const retry = tab.refresh();
  assert.equal(requests.at(-1).panelFrame, "png");
  await retry;
  assert.equal(messages.at(-1).type, "status", "an orphan delta cannot be displayed");
});
function setup(t) {
  const messages = [];
  const requests = [];
  let receive, changeView;
  const panel = {
    visible: true,
    active: true,
    onDidChangeViewState(fn) {
      changeView = fn;
      return disposable;
    },
    webview: {
      onDidReceiveMessage(fn) {
        receive = fn;
        return disposable;
      },
      async postMessage(message) {
        messages.push(message);
        return true;
      },
    },
  };
  const frame = { instance: "document1", data: "cGhvdG8=", width: 800, height: 500 };
  class Client {
    constructor({ linkFile }) {
      this.linkFile = linkFile;
    }
    readLink() {
      return { port: 12, token: "private-capability" };
    }
    async request(link, method, route, options) {
      requests.push({ link, method, route, ...options });
      return method === "GET" ? frame : { ok: true };
    }
  }
  const windowState = { focused: true };
  const tab = new ControlPanelTab(
    panel,
    extensionPath,
    () => "/private/custom-link.json",
    Client,
    undefined,
    () => windowState.focused
  );
  t.after(() => tab.dispose());
  return { tab, panel, windowState, frame, receive, changeView, messages, requests };
}

test("only the active, focused editor requests layout using its latest viewport", async (t) => {
  const { tab, panel, windowState, receive, requests } = setup(t);
  receive({ type: "ready" });
  receive({ type: "viewport", mode: "fill", width: 400, height: 250 });
  receive({ type: "viewport", mode: "fill", width: 1398, height: 1190 });
  await tab.refresh();
  assert.deepEqual(
    requests.map((request) => request.route),
    ["/v1/control-panel/frame?width=1398&height=1190"]
  );
  panel.active = false;
  await tab.refresh();
  assert.equal(requests.at(-1).route, "/v1/control-panel/frame");
  panel.active = true;
  windowState.focused = false;
  await tab.refresh();
  assert.equal(requests.at(-1).route, "/v1/control-panel/frame");
  windowState.focused = true;
  receive({ type: "viewport", mode: "fill", width: "300&size=desktop", height: 200 });
  await tab.refresh();
  assert.equal(requests.at(-1).route, "/v1/control-panel/frame");
  for (const mode of ["fit", "actual"]) {
    receive({ type: "viewport", mode, width: 820, height: 600 });
    await tab.refresh();
    assert.equal(requests.at(-1).route, "/v1/control-panel/frame?size=desktop");
  }
});

test("only a ready visible control tab gets the frame, never its connection credential", async (t) => {
  const { tab, receive, requests, messages, frame, panel, changeView } = setup(t);
  assert.match(tab.client.linkFile, /control-panel-link\.json$/);
  assert.equal(requests.length, 0);
  receive({ type: "ready" });
  await tab.refresh();
  assert.deepEqual(messages, [{ type: "frame", ...frame }]);
  assert.equal(requests[0].route, "/v1/control-panel/frame");
  await tab.refresh();
  assert.equal(messages.length, 1, "an unchanged frame is not sent again");
  panel.visible = false;
  changeView();
  await tab.refresh();
  assert.equal(requests.length, 2);
  assert.equal(tab.lastFrame, null);
});

test("moving windows refreshes identical pixels at the new size and cancels old input", async (t) => {
  const { tab, panel, receive, changeView, messages, requests, frame } = setup(t);
  receive({ type: "ready" });
  receive({ type: "viewport", mode: "fill", width: 640, height: 400 });
  await tab.refresh();
  const old = tab.client.controller.signal;
  panel.viewColumn = 3;
  changeView();
  assert.equal(old.aborted, true);
  receive({ type: "input", instance: frame.instance, event: { kind: "text", text: "late" } });
  receive({ type: "viewport", mode: "fill", width: 1920, height: 1080 });
  await tab.refresh();
  assert.deepEqual(
    requests.map(({ route }) => route),
    [
      "/v1/control-panel/frame?width=640&height=400",
      "/v1/control-panel/frame?width=1920&height=1080",
    ]
  );
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[1], messages[0]);
  changeView();
  await tab.refresh();
  assert.equal(messages.length, 2, "ordinary focus changes still deduplicate the image");
});

test("a stale frame, a hidden tab and a background tab cannot submit input", async (t) => {
  const { tab, panel, receive, requests, changeView } = setup(t);
  receive({ type: "ready" });
  await tab.refresh();
  const event = { kind: "text", text: "hello" };
  receive({ type: "input", instance: "old", event });
  panel.active = false;
  receive({ type: "input", instance: "document1", event });
  assert.equal(requests.length, 1);
  panel.active = true;
  receive({ type: "input", instance: "document1", event });
  await Promise.resolve();
  assert.deepEqual(requests[1].body, { instance: "document1", event });
  panel.visible = false;
  changeView();
  receive({ type: "input", instance: "document1", event });
  assert.equal(requests.length, 2);
});

test("a missed refresh keeps the last image, blocks input, and recovers on identical pixels", async (t) => {
  const { tab, receive, messages, requests, frame } = setup(t);
  receive({ type: "ready" });
  await tab.refresh();
  const request = tab.client.request.bind(tab.client);
  tab.client.request = async () => {
    throw Object.assign(new Error("timed out"), { code: "timeout" });
  };
  for (let attempt = 0; attempt < 4; attempt++) {
    await tab.refresh();
    assert.equal(messages.at(-1).type, "status");
    assert.equal(messages.at(-1).keepFrame, true);
  }
  tab.client.request = request;
  const input = { type: "input", instance: frame.instance, event: { kind: "text", text: "edit" } };
  receive(input);
  assert.equal(requests.length, 1);
  await tab.refresh();
  assert.deepEqual(messages.at(-1), { type: "frame", ...frame });
  receive(input);
  assert.equal(requests.at(-1).method, "POST");
});

test("a sustained disconnect clears the image and a restarted app supplies a new frame", async (t) => {
  const { tab, receive, messages, frame } = setup(t);
  receive({ type: "ready" });
  await tab.refresh();
  const readLink = tab.client.readLink;
  tab.client.readLink = () => {
    throw Object.assign(new Error("missing"), { code: "invalid_link_file" });
  };
  for (let i = 0; i < 3; i++) await tab.refresh();
  assert.equal(messages.at(-1).type, "status");
  assert.ok(!messages.at(-1).keepFrame);
  assert.doesNotMatch(messages.at(-1).message, /start the updated desktop app/i);
  assert.equal(tab.lastFrame, null);
  tab.client.readLink = readLink;
  frame.instance = "restarted";
  await tab.refresh();
  assert.deepEqual(messages.at(-1), { type: "frame", ...frame });
});

test("a desktop dialog or replaced link immediately clears an old frame", async (t) => {
  const { tab, receive, messages } = setup(t);
  receive({ type: "ready" });
  const request = tab.client.request.bind(tab.client);
  await tab.refresh();
  tab.client.request = async () => {
    throw Object.assign(new Error("Finish the dialog"), { code: "http_409" });
  };
  await tab.refresh();
  assert.deepEqual(messages.at(-1), {
    type: "status",
    message: "Finish the dialog",
    keepFrame: false,
  });
  tab.client.request = request;
  await tab.refresh();
  tab.client.readLink = () => ({ port: 12, token: "replacement" });
  tab.client.request = async () => {
    throw Object.assign(new Error("loading"), { code: "http_503" });
  };
  await tab.refresh();
  assert.equal(messages.at(-1).keepFrame, false);
});

test("a late frame from a previous visibility or connection cannot reach the tab", async (t) => {
  const { tab, panel, receive, changeView, messages, frame } = setup(t);
  let finish;
  tab.client.request = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  receive({ type: "ready" });
  const pending = tab.refresh();
  panel.visible = false;
  changeView();
  finish(frame);
  await pending;
  assert.deepEqual(messages, []);
});

test("a large paste preserves Unicode and input order across bounded requests", async (t) => {
  const { tab, receive, requests } = setup(t);
  receive({ type: "ready" });
  await tab.refresh();
  const text = "a".repeat(8191) + "🎙" + "界".repeat(9000);
  receive({ type: "input", instance: "document1", event: { kind: "text", text } });
  const end = { kind: "key", action: "up", key: "v", code: "KeyV", modifiers: 2 };
  receive({ type: "input", instance: "document1", event: end });
  await new Promise(setImmediate);
  const events = requests.filter((r) => r.method === "POST").map((r) => r.body.event);
  assert.deepEqual(events.pop(), end);
  assert.equal(events.map((e) => e.text).join(""), text);
  assert.ok(events.every((e) => e.text.length <= 8192 && e.text.isWellFormed()));
});

test("a frame with identical image bytes and instance but updated dimensions is forwarded", async (t) => {
  const { tab, receive, messages, frame } = setup(t);
  receive({ type: "ready" });
  await tab.refresh();
  assert.equal(messages.length, 1);
  frame.width = 1024;
  frame.height = 640;
  await tab.refresh();
  assert.equal(messages.length, 2);
  assert.deepEqual(messages.at(-1), { type: "frame", ...frame });
});

test("reconnect while a POST input is settling never runs overlapping send loops", async (t) => {
  const { tab, receive, frame } = setup(t);
  receive({ type: "ready" });
  await tab.refresh();
  let releaseFirst;
  let activePosts = 0;
  let maxActivePosts = 0;
  const delivered = [];
  tab.client.request = async (_link, method, _route, options) => {
    if (method === "GET") return frame;
    activePosts++;
    maxActivePosts = Math.max(maxActivePosts, activePosts);
    try {
      if (!releaseFirst) {
        await new Promise((resolve, reject) => {
          releaseFirst = () => reject(Object.assign(new Error("aborted"), { code: "ABORT_ERR" }));
        });
      }
      delivered.push(options.body.event.text);
      return { ok: true };
    } finally {
      activePosts--;
    }
  };
  receive({ type: "input", instance: frame.instance, event: { kind: "text", text: "first" } });
  await Promise.resolve();
  assert.equal(activePosts, 1);
  tab.reconnect();
  await tab.refresh();
  receive({ type: "input", instance: frame.instance, event: { kind: "text", text: "second" } });
  await Promise.resolve();
  assert.equal(activePosts, 1, "new input waits for the aborted send loop to settle");
  releaseFirst();
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.equal(maxActivePosts, 1);
  assert.deepEqual(delivered, ["second"]);
});
