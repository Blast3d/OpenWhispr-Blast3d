"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { ControlPanelSurface } = require("../../src/helpers/controlPanelSurface");

const page = "http://localhost:8190/?panel=true";

function fixture(t, { cold = false } = {}) {
  const debuggerAPI = Object.assign(new EventEmitter(), {
    commands: [],
    attached: false,
    attach() {
      this.attached = true;
    },
    detach() {
      this.attached = false;
      this.emit("detach");
    },
    isAttached() {
      return this.attached;
    },
    async sendCommand(method, params) {
      this.commands.push({ method, params });
    },
  });
  const contents = Object.assign(new EventEmitter(), {
    debugger: debuggerAPI,
    url: page,
    zoom: 1,
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    isCrashed: () => false,
    getURL() {
      return this.url;
    },
    getZoomFactor() {
      return this.zoom;
    },
    async capturePage(rect, options) {
      assert.equal(rect, undefined);
      assert.deepEqual(options, { stayHidden: true, stayAwake: true });
      return { isEmpty: () => false, toJPEG: () => Buffer.from("frame") };
    },
  });
  const win = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => false,
    isEnabled: () => true,
    isMinimized: () => false,
    getContentSize: () => [1200, 800],
  });
  const manager = {
    controlPanelWindow: cold ? null : win,
    async createControlPanelWindow(options) {
      assert.deepEqual(options, { show: false });
      this.controlPanelWindow = win;
    },
  };
  const surface = new ControlPanelSurface(manager, () => ({ appUrl: page }));
  t.after(() => surface.dispose());
  return { surface, contents, win, manager, debuggerAPI };
}

test("a cold hidden control panel supplies pixels and scoped input", async (t) => {
  const { surface, contents, debuggerAPI } = fixture(t, { cold: true });
  contents.zoom = 2;
  const pending = surface.frame();
  assert.equal(surface.frame(), pending);
  const frame = await pending;
  assert.deepEqual([frame.width, frame.height], [600, 400]);
  assert.equal(Buffer.from(frame.data, "base64").toString(), "frame");
  const event = { kind: "text", text: "Hello!" };
  assert.deepEqual(await surface.input({ instance: frame.instance, event }), { ok: true });
  assert.deepEqual(debuggerAPI.commands, [
    { method: "Input.insertText", params: { text: "Hello!" } },
  ]);
  surface.dispose();
  assert.equal(debuggerAPI.isAttached(), false);
});

test("document navigation, resize and a blocked native window invalidate panel input", async (t) => {
  const { surface, contents, win, debuggerAPI } = fixture(t);
  const event = { kind: "text", text: "stale" };
  const frame = await surface.frame();
  contents.emit("did-start-navigation", { isMainFrame: true });
  contents.isLoadingMainFrame = () => true;
  await assert.rejects(surface.input({ instance: frame.instance, event }), { status: 409 });
  contents.isLoadingMainFrame = () => false;
  const next = await surface.frame();
  contents.zoom = 2;
  await assert.rejects(surface.input({ instance: next.instance, event }), { status: 409 });
  const resized = await surface.frame();
  win.isEnabled = () => false;
  await assert.rejects(surface.input({ instance: resized.instance, event }), {
    code: "panel_busy",
  });
  assert.equal(debuggerAPI.commands.length, 0);
});

test("frames never include a different app route, even during asynchronous capture", async (t) => {
  const { surface, contents } = fixture(t);
  for (const url of ["http://localhost:8190/", "http://example.org/?panel=true", "about:blank"]) {
    contents.url = url;
    await assert.rejects(surface.frame(), { status: 503 });
  }
  contents.url = page;
  let finish;
  contents.capturePage = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const pending = surface.frame();
  contents.url = "http://example.org/?panel=true";
  contents.emit("did-navigate");
  finish({
    isEmpty: () => false,
    toJPEG: () => {
      throw Error("should not encode");
    },
  });
  await assert.rejects(pending, { code: "stale_frame" });
});

test("malformed input and a debugger owned elsewhere are rejected", async (t) => {
  const { surface, debuggerAPI } = fixture(t);
  const { instance } = await surface.frame();
  await assert.rejects(surface.input({ instance, event: { method: "not-an-input-event" } }), {
    status: 400,
  });
  debuggerAPI.attach();
  await assert.rejects(surface.input({ instance, event: { kind: "text", text: "test" } }), {
    code: "panel_busy",
  });
  surface.dispose();
  assert.equal(debuggerAPI.isAttached(), true);
  assert.deepEqual(debuggerAPI.commands, []);
});

test("workspace coordinates, keyboard focus and drag capture follow the displayed child", async (t) => {
  const { surface, contents, manager, debuggerAPI: parentInput } = fixture(t);
  const { contents: child, debuggerAPI: childInput } = fixture(t);
  contents.zoom = 2;
  const workspace = {
    contents: child,
    bounds: { x: 100, y: 50, width: 400, height: 200 },
    zoom: 1.25,
    documentId: 1,
  };
  let layer = workspace;
  manager.workspaceDashboards = { getDockedView: () => layer };
  const { instance } = surface.current();
  const send = (event) => surface.input({ instance, event });
  const pointer = (action, x, y, buttons) =>
    send({
      kind: "pointer",
      action,
      x,
      y,
      buttons,
      button: "left",
      clickCount: action === "move" ? 0 : 1,
    });
  await pointer("down", 75, 50, 1);
  assert.deepEqual([childInput.commands[0].params.x, childInput.commands[0].params.y], [40, 40]);
  await pointer("up", 20, 10, 0);
  assert.ok(
    childInput.commands[1].params.x < 0,
    "a release outside still belongs to the drag owner"
  );
  await send({ kind: "text", text: "find" });
  assert.equal(childInput.commands.at(-1).method, "Input.insertText");
  await pointer("down", 20, 10, 1);
  await pointer("up", 20, 10, 0);
  await send({ kind: "text", text: "search" });
  assert.equal(parentInput.commands.at(-1).method, "Input.insertText");
  assert.equal(childInput.isAttached(), false);
  layer = { ...workspace, documentId: 2 };
  await assert.rejects(pointer("down", 75, 50, 1), { code: "stale_frame" });
  const fresh = surface.current().instance;
  layer = null;
  await assert.rejects(surface.input({ instance: fresh, event: { kind: "text", text: "stale" } }), {
    code: "stale_frame",
  });
});

test("a cold workspace waits for its first paint and abandons a replaced view", async (t) => {
  const { surface, manager } = fixture(t);
  let attempts = 0;
  const painted = { isEmpty: () => false };
  const workspace = {
    contents: {
      async capturePage() {
        attempts++;
        if (attempts === 1) throw new Error("Current display surface not available for capture");
        return painted;
      },
    },
  };
  let layer = workspace;
  manager.workspaceDashboards = { getDockedView: () => layer };
  const stamp = surface.current();
  assert.equal(await surface.captureWorkspace(stamp, {}), painted);
  assert.equal(attempts, 2);
  attempts = 0;
  const pending = surface.captureWorkspace(stamp, {});
  layer = null;
  await assert.rejects(pending, { code: "stale_frame" });
  assert.equal(attempts, 1);
});

test("a minimized frameless control panel keeps its previous capture dimensions", async (t) => {
  const { win, surface } = fixture(t);
  win.getContentSize = () => [0, 0];
  win.isMinimized = () => true;
  win.getNormalBounds = () => ({ x: 200, y: 250, width: 940, height: 630 });
  const frame = await surface.frame();
  assert.deepEqual([frame.width, frame.height], [940, 630]);
  win.isMinimized = () => false;
  await assert.rejects(surface.frame(), { code: "panel_unavailable" });
});

test("editor sizing reflows a hidden panel, observers keep its size and showing it restores desktop layout", async (t) => {
  const { win, contents, surface } = fixture(t);
  let visible = false;
  win.isVisible = () => visible;
  const emulations = [];
  contents.enableDeviceEmulation = (params) => emulations.push(params);
  contents.disableDeviceEmulation = () => emulations.push(null);
  contents.capturePage = async () => ({ isEmpty: () => false, toJPEG: () => Buffer.from("image") });
  const viewport = { width: 650, height: 840 };
  const frame = await surface.frame(viewport);
  assert.deepEqual([frame.width, frame.height], [650, 840]);
  assert.equal((await surface.frame()).instance, frame.instance);
  assert.equal((await surface.frame(viewport)).instance, frame.instance);
  assert.equal(emulations.length, 1);
  const native = await surface.frame(null);
  assert.deepEqual([native.width, native.height], [1200, 800]);
  assert.notEqual(native.instance, frame.instance);
  await surface.frame(viewport);
  visible = true;
  win.emit("show");
  assert.equal(emulations.at(-1), null);
  const desktop = await surface.frame(viewport);
  assert.deepEqual([desktop.width, desktop.height], [1200, 800]);
  assert.deepEqual(win.getContentSize(), [1200, 800]);
});

test("interrupted drag clears on idle detach, external detach, and failed pointer down", async (t) => {
  const { surface, manager, debuggerAPI: parentInput } = fixture(t);
  const { contents: child, debuggerAPI: childInput } = fixture(t);
  const workspace = {
    contents: child,
    bounds: { x: 100, y: 50, width: 400, height: 200 },
    zoom: 1,
    documentId: 1,
  };
  manager.workspaceDashboards = { getDockedView: () => workspace };
  const { instance } = surface.current();
  const send = (event) => surface.input({ instance, event });
  const pointer = (action, x, y, buttons) =>
    send({
      kind: "pointer",
      action,
      x,
      y,
      buttons,
      button: action === "move" ? "none" : "left",
      clickCount: action === "move" ? 0 : 1,
    });

  // 1) External debugger detach mid-drag resets drag routing back to position hit-testing.
  await pointer("down", 150, 100, 1);
  assert.equal(childInput.commands.length, 1);
  childInput.detach();
  await pointer("move", 20, 10, 0);
  assert.equal(childInput.commands.length, 1);
  assert.equal(parentInput.commands.length, 1);
  assert.deepEqual([parentInput.commands[0].params.x, parentInput.commands[0].params.y], [20, 10]);

  // 2) Idle detach timer resets drag routing even when no final pointer up arrives.
  const origSetTimeout = global.setTimeout;
  let idleCallback = null;
  global.setTimeout = (fn, delay) => {
    if (delay === 10000) {
      idleCallback = fn;
      return { unref() {} };
    }
    return origSetTimeout(fn, delay);
  };
  t.after(() => {
    global.setTimeout = origSetTimeout;
  });
  await pointer("down", 150, 100, 1);
  assert.equal(childInput.commands.length, 2);
  assert.ok(idleCallback, "idle detach timer was scheduled");
  idleCallback();
  await pointer("move", 25, 15, 0);
  assert.equal(childInput.commands.length, 2);
  assert.equal(parentInput.commands.length, 2);
  assert.deepEqual([parentInput.commands[1].params.x, parentInput.commands[1].params.y], [25, 15]);

  // 3) Rejected sendCommand on pointer down restores prior drag target.
  const origSend = childInput.sendCommand.bind(childInput);
  childInput.sendCommand = async () => {
    throw new Error("debugger failed");
  };
  await assert.rejects(pointer("down", 150, 100, 1), /debugger failed/);
  childInput.sendCommand = origSend;
  await pointer("move", 30, 20, 0);
  assert.equal(childInput.commands.length, 2);
  assert.equal(parentInput.commands.length, 3);
  assert.deepEqual([parentInput.commands[2].params.x, parentInput.commands[2].params.y], [30, 20]);
});

test("render-process-gone clears cached docked viewport emulation and window close disposes safely", async (t) => {
  const { win, contents, surface } = fixture(t);
  win.isVisible = () => false;
  const emulations = [];
  contents.enableDeviceEmulation = (params) => emulations.push(params);
  contents.disableDeviceEmulation = () => emulations.push(null);
  contents.capturePage = async () => ({
    isEmpty: () => false,
    toJPEG: () => Buffer.from("image"),
  });
  const viewport = { width: 650, height: 840 };
  await surface.frame(viewport);
  assert.equal(emulations.length, 1);

  contents.emit("render-process-gone");
  assert.equal(emulations.at(-1), null);
  await surface.frame(viewport);
  assert.equal(emulations.length, 3);
  assert.deepEqual(emulations.at(-1).viewSize, viewport);

  win.isDestroyed = () => true;
  contents.isDestroyed = () => true;
  win.removeListener = () => {
    throw new Error("Object has been destroyed");
  };
  contents.removeListener = () => {
    throw new Error("Object has been destroyed");
  };
  assert.doesNotThrow(() => win.emit("closed"));
});
