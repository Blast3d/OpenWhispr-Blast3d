const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const WorkspaceDashboards = require("../../src/helpers/workspaceDashboards");

function harness() {
  const messages = [],
    loads = [],
    children = new Set();
  const wc = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getZoomFactor: () => 1,
    send: (...args) => messages.push(args),
  });
  const owner = {
    webContents: wc,
    isDestroyed: () => false,
    getContentSize: () => [800, 600],
    contentView: {
      addChildView: (v) => children.add(v),
      removeChildView: (v) => children.delete(v),
    },
  };
  const session = { setPermissionCheckHandler() {}, setPermissionRequestHandler() {} };
  const manager = { controlPanelWindow: owner, async createControlPanelWindow() {} };
  const service = {
    async origin() {
      return "http://127.0.0.1:5271";
    },
    async stop() {},
  };
  function createView() {
    return {
      webContents: Object.assign(new EventEmitter(), {
        session,
        async executeJavaScript() {},
        setWindowOpenHandler() {},
        loadURL: async (url) => loads.push(url),
        isDestroyed: () => false,
        close() {},
      }),
      setVisible() {},
      setBounds() {},
    };
  }
  const desk = new WorkspaceDashboards({ windowManager: manager, service, createView });
  return { desk, owner, messages, loads, children, service };
}

test("visualizer accepts named selections and replays a cold selection to the control panel once", async () => {
  const { desk, messages } = harness();
  for (const id of ["constructor", "http://127.0.0.1:5271", null, {}, "../brain"]) {
    assert.equal((await desk.open(id)).success, false);
  }
  assert.equal((await desk.open("brain", "extra")).success, false);
  assert.deepEqual(messages, []);
  assert.deepEqual(await desk.open("brain"), { success: true });
  assert.equal(desk.takeSelection(), "brain");
  assert.equal(desk.takeSelection(), null);
  assert.deepEqual(messages, [["workspace-selected"]]);
});

test("all dashboard cards share one restricted child view, resizing preserves navigation", async () => {
  const { desk, owner, children, loads } = harness();
  const bounds = [10, 10, 700, 500];
  for (const [id, path] of Object.entries({
    orchestrator: "/",
    brain: "/memory",
    tasks: "/tasks",
    usage: "/usage",
    contributions: "/contributions",
    experiments: "/experiments",
    "system-map": "/system-map",
    skills: "/skills",
    jev: "/jev",
    "team-mix": "/#team-mix",
  })) {
    assert.equal(await desk.sync(owner, { id, bounds }), true);
    assert.equal(loads.at(-1), "http://127.0.0.1:5271" + path);
    assert.equal(children.size, 1);
  }
  await desk.sync(owner, { id: "team-mix", bounds: [20, 20, 500, 400] });
  assert.equal(loads.length, 10);
  let blocked = false;
  desk.view.webContents.emit(
    "will-navigate",
    {
      preventDefault() {
        blocked = true;
      },
    },
    "https://example.test"
  );
  assert.equal(blocked, true);
  await desk.sync(owner, null);
  assert.equal(children.size, 0);
});

test("restoring a minimized window attaches the requested page without a connection error", async () => {
  const { desk, owner, children } = harness();
  assert.equal(await desk.sync(owner, { id: "brain", bounds: [810, 1, 300, 300] }), true);
  assert.equal(children.size, 0);
  assert.equal(await desk.sync(owner, { id: "brain", bounds: [-1, 1, 300, 300] }), true);
  assert.equal(children.size, 1);
});

test("leaving during service startup cannot attach a view over the next panel", async () => {
  const { desk, service, owner, children } = harness();
  let release;
  service.origin = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const open = desk.sync(owner, { id: "brain", bounds: [1, 1, 300, 300] });
  await desk.sync(owner, null);
  release("http://127.0.0.1:5271");
  await open;
  assert.equal(children.size, 0);
});
