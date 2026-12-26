const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const WorkspaceDashboards = require("../../src/helpers/workspaceDashboards");
const os = require("node:os");
const path = require("node:path");

function harness() {
  const messages = [],
    loads = [],
    scripts = [],
    children = new Set();
  const wc = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getZoomFactor: () => 1,
    send: (...args) => messages.push(args),
  });
  const owner = Object.assign(new EventEmitter(), {
    webContents: wc,
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    getContentSize: () => [800, 600],
    contentView: {
      get children() {
        return [...children];
      },
      addChildView: (v) => children.add(v),
      removeChildView: (v) => children.delete(v),
    },
  });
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
        async executeJavaScript(code) {
          scripts.push(code);
        },
        setWindowOpenHandler() {},
        async loadURL(url) {
          loads.push(url);
          this.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
          this.url = url;
          this.mainFrame = { origin: new URL(url).origin };
          this.emit("did-navigate", {}, url, 200);
        },
        getURL() {
          return this.url;
        },
        getZoomFactor: () => 1,
        isCrashed: () => false,
        isLoadingMainFrame: () => false,
        isDestroyed: () => false,
        close() {},
      }),
      setVisible(visible) {
        this.visible = visible;
      },
      getVisible() {
        return this.visible;
      },
      setBounds(bounds) {
        this.bounds = bounds;
      },
      getBounds() {
        return this.bounds;
      },
    };
  }
  const hiddenChildren = new Set();
  function createHiddenHost() {
    return {
      contentView: {
        get children() {
          return [...hiddenChildren];
        },
        addChildView: (view) => hiddenChildren.add(view),
        removeChildView: (view) => hiddenChildren.delete(view),
      },
      isDestroyed: () => false,
      destroy() {
        assert.equal(hiddenChildren.size, 0);
      },
    };
  }
  const desk = new WorkspaceDashboards({
    windowManager: manager,
    service,
    createView,
    createHiddenHost,
  });
  return { desk, owner, messages, loads, scripts, children, hiddenChildren, service };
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

test("docked shortcuts wait for the requested page without showing the desktop", async () => {
  const { desk, owner, messages } = harness();
  const visibility = [];
  desk.manager.createControlPanelWindow = async ({ show }) => visibility.push(show);
  for (const id of ["tasks", "brain", "orchestrator"]) {
    let finished = false;
    const opened = desk.openDocked(id).then((result) => {
      finished = true;
      return result;
    });
    await new Promise(setImmediate);
    assert.equal(finished, false);
    assert.equal(desk.takeSelection(), id);
    assert.equal(desk.takeSelection(), id, "a remounted panel must still receive the selection");
    const layout = { id, bounds: [10, 20, 500, 400] };
    await desk.sync(owner, { ...layout, hidden: true });
    assert.equal(finished, false);
    await desk.sync(owner, layout);
    assert.deepEqual(await opened, { success: true });
    assert.equal(desk.takeSelection(), null);
  }
  assert.deepEqual(visibility, [false, false, false]);
  assert.equal(messages.length, 3);
});

test("a docked shortcut acknowledges Electron's final loading event without a second layout", async () => {
  const { desk, owner } = harness();
  const create = desk.createView;
  let busy = true;
  desk.createView = () => {
    const view = create();
    view.webContents.isLoadingMainFrame = () => busy;
    return view;
  };
  const id = "skills-video";
  const opened = desk.openDocked(id);
  assert.equal(desk.takeSelection(), id);
  await desk.sync(owner, { id, bounds: [0, 0, 600, 400] });
  assert.equal(desk.takeSelection(), id, "loadURL resolved before the main frame settled");
  busy = false;
  desk.view.webContents.emit("did-stop-loading");
  assert.equal(desk.takeSelection(), null);
  assert.deepEqual(await opened, { success: true });
});

test("a late page event cannot accept a hidden, changed or superseded shortcut", async () => {
  const { desk, owner } = harness();
  const layout = { id: "skills-video", bounds: [0, 0, 600, 400] };
  await desk.sync(owner, layout);
  const wc = desk.view.webContents;
  wc.isLoadingMainFrame = () => true;
  const first = desk.openDocked(layout.id);
  assert.equal(desk.takeSelection(), layout.id);
  await desk.sync(owner, layout);
  wc.isLoadingMainFrame = () => false;
  wc.url = desk.origin + "/skills?pack=video#project=agent-orchestrator";
  wc.emit("did-stop-loading");
  assert.equal(desk.takeSelection(), layout.id);
  await desk.sync(owner, { ...layout, hidden: true });
  wc.emit("did-stop-loading");
  assert.equal(desk.takeSelection(), layout.id);
  const next = desk.openDocked("brain");
  assert.equal((await first).success, false);
  assert.equal(desk.takeSelection(), "brain");
  wc.emit("did-stop-loading");
  assert.equal(desk.takeSelection(), "brain");
  await desk.sync(owner, { ...layout, id: "brain" });
  assert.deepEqual(await next, { success: true });
});

test("skill shortcuts open only the selected OpenWhispr pack", async () => {
  const { desk, owner, loads } = harness();
  desk.manager.createControlPanelWindow = async () => {};
  for (const pack of ["video", "engineering", "modeling"]) {
    const id = "skills-" + pack;
    const result = desk.openDocked(id);
    await new Promise(setImmediate);
    assert.equal(desk.takeSelection(), id);
    await desk.sync(owner, { id, bounds: [10, 20, 500, 400] });
    assert.deepEqual(await result, { success: true });
    assert.equal(loads.at(-1), "http://127.0.0.1:5271/skills?pack=" + pack + "#project=openwhispr");
  }
  for (const bad of ["skills-other", "skills-video#run=123", "skills-video?project=other"]) {
    assert.equal((await desk.openDocked(bad)).success, false);
  }
});

test("returning to a task pack restores the project only on explicit selection", async () => {
  const { desk, owner } = harness();
  const request = { id: "skills-video", bounds: [20, 20, 480, 360] };
  await desk.sync(owner, request);
  const wc = desk.view.webContents;
  const target = desk.origin + "/skills?pack=video";
  await wc.loadURL(target + "#project=video");
  await desk.sync(owner, { ...request, bounds: [20, 20, 600, 500] });
  assert.equal(wc.getURL(), target + "#project=video");
  const opened = desk.openDocked(request.id);
  assert.equal(desk.takeSelection(), request.id);
  await desk.sync(owner, request);
  assert.equal((await opened).success, true);
  assert.equal(wc.getURL(), target + "#project=openwhispr");
});

test("a superseded or failed docked shortcut cannot reopen its page later", async () => {
  const { desk, owner, service } = harness();
  const older = desk.openDocked("tasks");
  const newer = desk.openDocked("brain");
  assert.equal((await older).success, false);
  assert.equal(desk.takeSelection(), "brain");
  service.origin = async () => {
    throw new Error("offline");
  };
  await desk.sync(owner, { id: "brain", bounds: [0, 0, 500, 400] });
  assert.equal((await newer).success, false);
  assert.equal(desk.takeSelection(), null);
  assert.equal((await desk.openDocked("boise-drone-map")).success, false);
  desk.manager.createControlPanelWindow = async () => {
    throw new Error("closed");
  };
  assert.equal((await desk.openDocked("tasks")).success, false);
  assert.equal(desk.takeSelection(), null);
});

test("Boise Drone Map uses only its standalone launcher and reports launch errors", async () => {
  const calls = [];
  let error = "";
  const desk = new WorkspaceDashboards({
    openPath: async (file) => {
      calls.push(file);
      return error;
    },
  });
  assert.equal((await desk.open("boise-drone-map", "other.cmd")).success, false);
  assert.deepEqual(await desk.open("boise-drone-map"), {
    success: true,
    message: "Launched the Boise Drone Leads Command Center.",
  });
  assert.deepEqual(calls, [
    path.join(os.homedir(), "Boise", "Drone Leads", "Start Boise Drone Leads.cmd"),
  ]);
  assert.equal(desk.takeSelection(), null);
  error = "Missing file";
  assert.match((await desk.open("boise-drone-map")).error, /Start Boise Drone Leads/);
});

test("embedded dashboard cards share one restricted child view, resizing preserves navigation", async () => {
  const { desk, owner, children, loads, scripts } = harness();
  const bounds = [10, 10, 700, 500];
  for (const [id, path] of Object.entries({
    orchestrator: "/",
    brain: "/memory",
    tasks: "/tasks",
    usage: "/usage",
    contributions: "/contributions",
    experiments: "/experiments",
    "system-map": "/system-map",
    skills: "/skills#project=openwhispr",
    jev: "/jev",
    "team-mix": "/#team-mix",
  })) {
    assert.equal(await desk.sync(owner, { id, bounds }), true);
    assert.equal(loads.at(-1), "http://127.0.0.1:5271" + path);
    assert.equal(children.size, 1);
  }
  await desk.sync(owner, { id: "team-mix", bounds: [20, 20, 500, 400] });
  assert.equal(loads.length, 10);
  assert.ok(
    scripts.some(
      (code) => code.includes('workspaceEmbed = "1"') && code.includes("workspaceTheme")
    ),
    "embedded workspace view sets workspaceEmbed and workspaceTheme"
  );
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

test("Mission Control distinguishes an empty or pinned run from the standalone viewer", async () => {
  const { desk, owner, loads } = harness();
  const base = { id: "orchestrator", bounds: [0, 0, 500, 400], mission: true };
  for (const extra of [
    { section: "settings" },
    { run: "", section: "../lead" },
    { run: null, section: "review" },
    { run: "../abc", section: "review" },
    { run: "a&run=b", section: "workers" },
    { run: "x".repeat(161), section: "conversation" },
    { id: "tasks", run: "other", section: "workers" },
  ]) {
    assert.equal(await desk.sync(owner, { ...base, ...extra }), false);
  }
  assert.deepEqual(loads, []);
  const request = { ...base, run: "run-a", section: "review" };
  for (const [props, path] of [
    [base, "/"],
    [{ ...request, run: "" }, "/?panel=controls&run=&section=review"],
    [request, "/?panel=controls&run=run-a&section=review"],
    [{ ...request, section: "team-mix" }, "/?panel=controls&run=run-a&section=settings#team-mix"],
  ]) {
    assert.equal(await desk.sync(owner, props), true);
    assert.equal(loads.at(-1), "http://127.0.0.1:5271" + path);
    await desk.sync(owner, { ...props, hidden: true });
    await desk.sync(owner, { ...props, bounds: [20, 40, 310, 430] });
  }
  assert.equal(loads.length, 4, "resize or overlay should preserve an unsaved review");
});

test("a dock request cannot succeed on a previous run or on the standalone root", async () => {
  for (const wrong of ["/", "/?panel=controls&run=old&section=review"]) {
    const { desk, owner } = harness();
    const request = { id: "orchestrator", bounds: [0, 0, 500, 400], run: "new", section: "review" };
    await desk.sync(owner, { ...request, run: "old" });
    const result = desk.openDocked("orchestrator");
    desk.takeSelection();
    desk.view.webContents.loadURL = async function (url) {
      this.url = new URL(wrong, url).href;
      this.emit("did-navigate", {}, this.url, 200);
    };
    assert.equal(await desk.sync(owner, request), false);
    assert.equal((await result).success, false);
    assert.equal(desk.getDockedView(owner), null);
  }
});

test("Workspace links return to Run controls with their exact run and settings target", async () => {
  const { desk, owner, messages } = harness();
  await desk.sync(owner, { id: "tasks", mission: true, bounds: [0, 0, 500, 400] });
  const navigate = (url) => {
    let stopped = false;
    desk.view.webContents.emit("will-navigate", { preventDefault: () => { stopped = true; } }, url);
    return stopped;
  };
  assert.equal(navigate("http://127.0.0.1:5271/memory"), false);
  assert.equal(navigate("http://127.0.0.1:5271/?run=../bad"), true);
  assert.equal(navigate("https://example.test/?run=other"), true);
  assert.deepEqual(messages, []);
  assert.equal(navigate("http://127.0.0.1:5271/?run=project-A#lead"), true);
  assert.deepEqual(messages, [["workspace-selected"]]);
  assert.deepEqual(desk.takeSelection(), { id: "orchestrator", run: "project-A", section: "lead" });
});

test("restoring a minimized window attaches the requested page without a connection error", async () => {
  const { desk, owner, children } = harness();
  assert.equal(await desk.sync(owner, { id: "brain", bounds: [810, 1, 300, 300] }), true);
  assert.equal(children.size, 0);
  assert.equal(await desk.sync(owner, { id: "brain", bounds: [-1, 1, 300, 300] }), true);
  assert.equal(children.size, 1);
});

test("a tab selected while minimized uses the frameless renderer's preserved size", async () => {
  const { desk, owner } = harness();
  owner.getContentSize = () => [0, 0];
  owner.getNormalBounds = () => ({ x: 70, y: 20, width: 500, height: 350 });
  owner.isMinimized = () => true;
  const request = { id: "tasks", bounds: [80, 70, 700, 700] };
  await desk.sync(owner, request);
  assert.deepEqual(desk.getDockedView(owner).bounds, { x: 80, y: 70, width: 420, height: 280 });
  owner.isMinimized = () => false;
  await desk.sync(owner, request);
  assert.equal(desk.getDockedView(owner), null);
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

test("a resize during navigation waits for the same load and surfaces failures for retry", async () => {
  const { desk, owner, children } = harness();
  const request = { id: "brain", bounds: [0, 0, 400, 300] };
  await desk.sync(owner, request);
  const pending = Promise.withResolvers();
  const wc = desk.view.webContents;
  let attempts = 0;
  wc.loadURL = () => {
    attempts++;
    wc.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    return pending.promise;
  };
  const open = desk.sync(owner, { ...request, id: "tasks" });
  await new Promise(setImmediate);
  const resize = desk.sync(owner, { id: "tasks", bounds: [0, 0, 640, 480] });
  await new Promise(setImmediate);
  pending.reject(new Error("offline"));
  assert.deepEqual(await Promise.all([open, resize]), [true, false]);
  assert.equal(attempts, 1);
  assert.equal(children.size, 0);
  assert.equal(await desk.sync(owner, { ...request, id: "tasks" }), true);
  assert.ok(desk.getDockedView(owner));
});

test("a crashed dashboard is loaded again on the next layout, even for the same selection", async () => {
  const { desk, owner, loads } = harness();
  const request = { id: "skills", bounds: [0, 0, 400, 300] };
  await desk.sync(owner, request);
  desk.view.webContents.emit("render-process-gone");
  assert.equal(desk.getDockedView(owner), null);
  assert.equal(await desk.sync(owner, request), true);
  assert.equal(loads.length, 2);
  assert.ok(desk.getDockedView(owner));
});

test("a closed child is replaced and a failed internal navigation can be retried", async () => {
  const { desk, owner, loads } = harness();
  const request = { id: "skills", bounds: [0, 0, 400, 300] };
  await desk.sync(owner, request);
  const contents = desk.view.webContents;
  contents.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", contents.getURL(), true);
  assert.equal(await desk.sync(owner, request), true);
  assert.equal(loads.length, 2);
  assert.ok(desk.getDockedView(owner));
  contents.isDestroyed = () => true;
  assert.equal(await desk.sync(owner, request), true);
  assert.notEqual(desk.getDockedView(owner).contents, contents);
});

test(
  "a destroyed hidden host stops supplying frames and is replaced on the next sync",
  { skip: process.platform !== "win32" },
  async () => {
    const { desk, owner, loads } = harness();
    owner.isVisible = () => false;
    const request = { id: "tasks", bounds: [0, 0, 400, 300] };
    await desk.sync(owner, request);
    const host = desk.hiddenHost;
    const first = desk.getDockedView(owner);
    host.isDestroyed = () => true;
    Object.defineProperty(host, "contentView", {
      get() {
        throw new Error("Object has been destroyed");
      },
    });
    assert.equal(desk.getDockedView(owner), null);
    assert.equal(await desk.sync(owner, request), true);
    assert.notEqual(desk.hiddenHost, host);
    assert.equal(desk.getDockedView(owner).contents, first.contents);
    assert.equal(loads.length, 1);
  }
);

test("a replacement service on the same port gets a new page and document identity", async () => {
  const { desk, owner, service, children, loads } = harness();
  const request = { id: "brain", bounds: [0, 0, 400, 300] };
  service.instanceId = "a".repeat(32);
  await desk.sync(owner, request);
  const first = desk.getDockedView(owner);
  service.instanceId = "b".repeat(32);
  assert.equal(await desk.sync(owner, request), true);
  const second = desk.getDockedView(owner);
  assert.notEqual(second.contents, first.contents);
  assert.notEqual(second.documentId, first.documentId);
  assert.equal(children.size, 1);
  assert.equal(loads.length, 2);
});

test("an explicit docked shortcut returns from child navigation, but a resize stays put", async () => {
  const { desk, owner, loads } = harness();
  const request = { id: "tasks", bounds: [0, 0, 400, 300] };
  await desk.sync(owner, request);
  const wc = desk.view.webContents;
  await wc.loadURL(desk.origin + "/skills");
  await desk.sync(owner, { ...request, bounds: [0, 0, 500, 400] });
  assert.equal(wc.getURL(), desk.origin + "/skills");
  const opened = desk.openDocked("tasks");
  assert.equal(desk.takeSelection(), "tasks");
  await desk.sync(owner, request);
  assert.equal(loads.at(-1), desk.origin + "/tasks");
  assert.equal((await opened).success, true);
});

test("a dashboard HTTP failure reports an error instead of confirming the page opened", async () => {
  const { desk, owner, children } = harness();
  const request = { id: "brain", bounds: [0, 0, 400, 300] };
  await desk.sync(owner, request);
  const wc = desk.view.webContents;
  wc.loadURL = async (url) => wc.emit("did-navigate", {}, url, 503);
  const opened = desk.openDocked("tasks");
  assert.equal(desk.takeSelection(), "tasks");
  assert.equal(await desk.sync(owner, { ...request, id: "tasks" }), false);
  assert.equal((await opened).success, false);
  assert.equal(children.size, 0);
});

test(
  "the Windows workspace keeps its document across desktop close and restore",
  {
    skip: process.platform !== "win32",
  },
  async () => {
    const { desk, owner, children, hiddenChildren, loads } = harness();
    let visible = false;
    owner.isVisible = () => visible;
    const request = { id: "tasks", bounds: [40, 50, 350, 200] };
    await desk.sync(owner, request);
    const view = desk.view;
    assert.deepEqual([...hiddenChildren], [view]);
    visible = true;
    owner.emit("show");
    assert.deepEqual([...children], [view]);
    assert.equal(hiddenChildren.size, 0);
    visible = false;
    owner.emit("hide");
    assert.equal(children.size, 0);
    assert.deepEqual([...hiddenChildren], [view]);
    assert.equal(desk.getDockedView(owner).contents, view.webContents);
    assert.equal(loads.length, 1);
    desk.detach();
    assert.equal(hiddenChildren.size, 0);
    assert.equal(owner.listenerCount("show"), 0);
    owner.emit("show");
    assert.equal(children.size, 0);
  }
);

test("docked workspace matches the eligible native child's document, bounds and zoom", async () => {
  const { desk, owner, children, hiddenChildren } = harness();
  const request = { id: "orchestrator", bounds: [10, 20, 400, 300] };
  owner.isVisible = () => false;
  assert.equal(desk.getDockedView(owner), null);
  await desk.sync(owner, request);
  const first = desk.getDockedView(owner);
  const wc = desk.view.webContents;
  assert.equal(first.contents, wc);
  assert.deepEqual(first.bounds, { x: 10, y: 20, width: 400, height: 300 });
  assert.equal(first.zoom, 1);
  assert.equal(desk.getDockedView({}), null);
  await desk.sync(owner, { ...request, theme: "dark" });
  assert.equal(desk.getDockedView(owner), first);

  wc.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
  assert.equal(desk.getDockedView(owner), first);
  wc.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  assert.equal(desk.getDockedView(owner), null);
  wc.emit("did-navigate", {}, wc.getURL(), 200);
  const next = desk.getDockedView(owner);
  assert.notEqual(next.documentId, first.documentId);
  wc.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  wc.emit("did-stop-loading"); // A blocked link leaves the existing document in place.
  assert.notEqual(desk.getDockedView(owner).documentId, next.documentId);
  wc.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  wc.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", wc.getURL(), true);
  wc.emit("did-stop-loading");
  assert.equal(desk.getDockedView(owner), null);
  wc.emit("did-navigate", {}, wc.getURL(), 200);
  const unzoomed = desk.getDockedView(owner);
  wc.getZoomFactor = () => 1.25;
  assert.notEqual(desk.getDockedView(owner).documentId, unzoomed.documentId);
  owner.webContents.getZoomFactor = () => 2;
  await desk.sync(owner, request);
  assert.deepEqual(desk.getDockedView(owner).bounds, { x: 20, y: 40, width: 780, height: 560 });

  wc.isLoadingMainFrame = () => true;
  assert.equal(desk.getDockedView(owner), null);
  wc.isLoadingMainFrame = () => false;
  wc.url = "https://example.test/";
  assert.equal(desk.getDockedView(owner), null);
  wc.url = "blob:http://127.0.0.1:5271/fake";
  assert.equal(desk.getDockedView(owner), null);
  wc.url = "http://127.0.0.1:5271/tasks";
  assert.ok(desk.getDockedView(owner));
  wc.mainFrame.origin = "null";
  assert.equal(desk.getDockedView(owner), null);
  wc.mainFrame.origin = desk.origin;
  wc.emit("did-navigate", {}, wc.getURL(), 503);
  assert.equal(desk.getDockedView(owner), null);
  wc.emit("did-navigate", {}, wc.getURL(), 200);
  desk.view.setBounds({ x: 1, y: 1, width: 0, height: 2 });
  assert.equal(desk.getDockedView(owner), null);
  desk.view.setBounds(first.bounds);
  assert.ok(desk.getDockedView(owner));
  desk.manager.controlPanelWindow = {};
  assert.equal(desk.getDockedView(owner), null);
  desk.manager.controlPanelWindow = owner;
  assert.ok(desk.getDockedView(owner));
  (process.platform === "win32" ? hiddenChildren : children).delete(desk.view);
  assert.equal(desk.getDockedView(owner), null);
  desk.detach();
  assert.equal(desk.getDockedView(owner), null);
});

test("overlays hide docked workspace input while service validation is still in flight", async () => {
  const { desk, owner, service } = harness();
  const request = { id: "orchestrator", bounds: [10, 20, 400, 300] };
  await desk.sync(owner, request);
  const before = desk.getDockedView(owner);
  let release;
  service.origin = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const pending = desk.sync(owner, { ...request, hidden: true });
  assert.equal(desk.getDockedView(owner), null);
  release(desk.origin);
  await pending;
  assert.equal(desk.getDockedView(owner), null);
  service.origin = async () => desk.origin;
  await desk.sync(owner, request);
  assert.notEqual(desk.getDockedView(owner).documentId, before.documentId);
  await desk.sync(owner, { ...request, bounds: [0, 0, 0, 0] });
  assert.equal(desk.getDockedView(owner), null);
});

test("detach and notifyPanel stay safe on destroyed windows and sync resizes the hidden Windows host", async () => {
  const { desk, owner, messages } = harness();
  const hostSizes = [];
  const origCreateHiddenHost = desk.createHiddenHost;
  desk.createHiddenHost = (options) => {
    const host = origCreateHiddenHost(options);
    host.setContentSize = (w, h) => hostSizes.push([w, h]);
    return host;
  };
  owner.isVisible = () => false;
  await desk.sync(owner, { id: "tasks", bounds: [0, 0, 400, 300] });
  if (process.platform === "win32") {
    owner.getContentSize = () => [1200, 900];
    await desk.sync(owner, { id: "tasks", bounds: [0, 0, 1100, 850] });
    assert.deepEqual(hostSizes.at(-1), [1200, 900]);
  }
  owner.isDestroyed = () => true;
  owner.webContents.isDestroyed = () => true;
  owner.removeListener = () => {
    throw new Error("Object has been destroyed");
  };
  owner.webContents.removeListener = () => {
    throw new Error("Object has been destroyed");
  };
  assert.doesNotThrow(() => desk.detach());
  desk.pending = "tasks";
  await desk.notifyPanel(false);
  assert.equal(messages.length, 0);
});
