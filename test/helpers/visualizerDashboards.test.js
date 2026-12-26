const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const flush = () => new Promise((resolve) => setImmediate(resolve));

function element(id, dataset = {}) {
  const listeners = new Map(),
    attributes = new Map(),
    classes = new Set();
  const action = { textContent: "Open dashboard" };
  return {
    id,
    dataset,
    listeners,
    attributes,
    hidden: false,
    disabled: false,
    inert: false,
    textContent: "",
    tabIndex: -1,
    classList: {
      toggle(name, enabled) {
        enabled ? classes.add(name) : classes.delete(name);
      },
      contains: (name) => classes.has(name),
    },
    addEventListener: (type, listener) => listeners.set(type, listener),
    setAttribute: (key, value) => attributes.set(key, value),
    querySelector: () => action,
    focus() {
      this.focused = true;
    },
    click() {
      return listeners.get("click")?.({ target: this });
    },
  };
}

function harness(bridge) {
  const elements = Object.fromEntries(
    [
      "workspaceTabs",
      "visualizerTab",
      "dashboardsTab",
      "visualizerWorkspace",
      "dashboardsWorkspace",
      "dashboardStatus",
      "dashboardContext",
    ].map((id) => [id, element(id)])
  );
  const buttons = [
    "brain",
    "orchestrator",
    "usage",
    "tasks",
    "contributions",
    "experiments",
    "system-map",
    "openwhispr",
    "boise-drone-map",
  ].map((id) =>
    element(id, {
      workspaceDashboard: id,
      dashboardTitle: id === "brain" ? "Brain" : id === "openwhispr" ? "OpenWhispr" : id,
    })
  );
  const window = { openWhisprVisualizer: bridge, addEventListener() {} };
  const root = element("root");
  const timers = new Map();
  let nextTimer = 0;
  vm.runInNewContext(
    fs.readFileSync(
      path.join(__dirname, "../../ui/readback-avatar/dashboard-tabs.js"),
      "utf8"
    ),
    {
      window,
      setTimeout(callback, ms) {
        timers.set(++nextTimer, { callback, ms });
        return nextTimer;
      },
      clearTimeout(id) { timers.delete(id); },
      document: {
        documentElement: root,
        addEventListener() {},
        getElementById: (id) => elements[id],
        querySelectorAll: () => buttons,
      },
    }
  );
  return {
    window,
    root,
    timers,
    elements,
    buttons,
    button: (id) => buttons.find((button) => button.id === id),
  };
}

test("dashboard totals update only in view, survive launches and ignore stale responses", async () => {
  const pending = [];
  const h = harness({
    getMissionSummary: () => new Promise((resolve) => pending.push(resolve)),
    openWorkspaceDashboard: async () => ({ success: true }),
    openDashboard: async () => ({ success: true }),
  });
  const label = (id) => h.button(id).querySelector(".dashboard-action").textContent;
  const tab = h.elements.dashboardsTab;
  assert.equal(pending.length, 0);
  tab.click();
  tab.click();
  tab.click();
  pending.pop()({
    run: "Sample run",
    working: 3, review: 0, blocked: 1, questions: 1, memories: 0,
    lowest: { remaining: 47.5, name: "Anthropic", model: "Claude Opus", asOf: "yesterday" },
  });
  await flush();
  assert.equal(label("brain"), "0 memories");
  assert.equal(label("orchestrator"), "3 working");
  assert.equal(label("openwhispr"), "1 question");
  assert.match(h.elements.dashboardContext.textContent, /Sample run/);
  assert.equal(label("usage"), "Claude Opus\n47.5% left · saved");
  assert.match(h.button("usage").title, /Anthropic.*Saved yesterday/);
  assert.match(h.button("usage").attributes.get("aria-label"), /Claude Opus/);
  await h.button("usage").click();
  assert.equal(label("usage"), "Claude Opus\n47.5% left · saved");
  assert.match(h.button("tasks").title, /1 issue/);
  pending.pop()({ working: 11 });
  await flush();
  await h.button("orchestrator").click();
  assert.equal(label("orchestrator"), "3 working");
  assert.equal(h.timers.size, 1);
  const poll = [...h.timers.values()][0];
  h.timers.clear();
  assert.equal(poll.ms, 10000);
  poll.callback();
  pending.pop()(null);
  await flush();
  assert.equal(label("usage"), "Data unavailable");
  assert.doesNotMatch(h.button("usage").title, /Claude/);
  assert.equal(label("brain"), "Data unavailable");
  assert.equal(h.button("brain").disabled, false);
  tab.click();
  assert.equal(h.timers.size, 0);
});

test("dashboard shortcuts open over the running blob and the Dashboards button toggles them closed", () => {
  const h = harness({ openDashboard() {}, openWorkspaceDashboard() {} });
  const { visualizerTab, dashboardsTab, visualizerWorkspace, dashboardsWorkspace } = h.elements;
  assert.equal(visualizerTab.attributes.get("aria-pressed"), "true");
  assert.equal(dashboardsWorkspace.hidden, true);
  dashboardsTab.click();
  assert.equal(dashboardsTab.attributes.get("aria-expanded"), "true");
  assert.equal(dashboardsTab.tabIndex, 0);
  assert.equal(visualizerTab.tabIndex, -1);
  assert.equal(visualizerWorkspace.inert, false, "The blob stays interactive behind the shortcuts");
  assert.equal(visualizerWorkspace.classList.contains("workspace-inactive"), false);
  assert.equal(h.root.classList.contains("dashboards-open"), true);
  assert.equal(visualizerWorkspace.hidden, false, "Canvas keeps its layout size while inactive");
  assert.equal(dashboardsWorkspace.hidden, false);
  dashboardsTab.click();
  assert.equal(visualizerWorkspace.inert, false);
  assert.equal(visualizerWorkspace.classList.contains("workspace-inactive"), false);
  assert.equal(dashboardsWorkspace.hidden, true);
  assert.equal(dashboardsTab.attributes.get("aria-expanded"), "false");
  assert.equal(h.root.classList.contains("dashboards-open"), false);
});

test("the scene controller receives menu transitions while launches stay on the existing bridge", () => {
  const h = harness({ openDashboard() {}, openWorkspaceDashboard() {} });
  const transitions = [];
  let settled = 0;
  h.window.visualizerDashboardMenu.attach({
    setOpen: (open) => transitions.push(open),
    settle: () => settled++,
  });
  h.elements.dashboardsTab.click();
  assert.equal(h.window.visualizerDashboardMenu.open, true);
  assert.deepEqual(transitions, [true]);
  h.elements.workspaceTabs.listeners.get("keydown")({
    key: "Tab",
    target: h.elements.dashboardsTab,
  });
  assert.equal(settled, 1, "Keyboard navigation makes the buttons ready immediately");
  h.elements.visualizerTab.click();
  assert.equal(h.window.visualizerDashboardMenu.open, false);
  assert.deepEqual(transitions, [true, false]);
});

test("arrow, Home and End keys follow tab keyboard conventions; Escape returns from dashboards", () => {
  const h = harness({ openDashboard() {}, openWorkspaceDashboard() {} });
  const key = (key, target = h.elements.visualizerTab) => {
    const event = {
      key,
      target,
      preventDefault() {
        this.prevented = true;
      },
    };
    h.elements.workspaceTabs.listeners.get("keydown")(event);
    return event;
  };
  assert.equal(key("ArrowRight").prevented, true);
  assert.equal(h.elements.dashboardsTab.focused, true);
  assert.equal(h.elements.dashboardsWorkspace.hidden, false);
  key("Home", h.elements.dashboardsTab);
  assert.equal(h.elements.dashboardsWorkspace.hidden, true);
  key("End");
  assert.equal(h.elements.dashboardsWorkspace.hidden, false);
  key("ArrowLeft", h.elements.dashboardsTab);
  assert.equal(h.elements.dashboardsWorkspace.hidden, true);
  h.elements.dashboardsTab.click();
  const event = { key: "Escape", preventDefault() {} };
  h.elements.dashboardsWorkspace.listeners.get("keydown")(event);
  assert.equal(h.elements.dashboardsWorkspace.hidden, true);
  assert.equal(h.elements.visualizerTab.focused, true);
});

test("launch buttons route fixed ids, suppress double clicks and restore their state after failure or retry", async () => {
  const calls = [],
    pending = [];
  const h = harness({
    openWorkspaceDashboard: (id) => {
      calls.push(id);
      return new Promise((resolve) => pending.push(resolve));
    },
    openDashboard() {},
  });
  const button = h.button("brain"),
    status = h.elements.dashboardStatus;
  button.click();
  button.click();
  assert.deepEqual(calls, ["brain"]);
  assert.equal(button.disabled, true);
  assert.equal(button.attributes.get("aria-busy"), "true");
  assert.match(status.textContent, /Opening Brain/);
  pending.shift()({ success: false, error: "Brain is unavailable. Try again." });
  await flush();
  assert.equal(button.disabled, false);
  assert.equal(button.attributes.get("aria-busy"), "false");
  assert.equal(status.textContent, "Brain is unavailable. Try again.");
  button.click();
  pending.shift()({ success: true });
  await flush();
  assert.equal(button.disabled, false);
  assert.match(status.textContent, /Opened Brain in OpenWhispr/);
});

test("a later dashboard request retains its status when an earlier one finishes", async () => {
  const pending = new Map();
  const h = harness({
    openWorkspaceDashboard: (id) => new Promise((resolve) => pending.set(id, resolve)),
  });
  h.button("brain").click();
  h.button("tasks").click();
  pending.get("tasks")({ success: true });
  await flush();
  const latest = h.elements.dashboardStatus.textContent;
  pending.get("brain")({ success: false, error: "Earlier error" });
  await flush();
  assert.equal(h.elements.dashboardStatus.textContent, latest);
  assert.equal(h.button("brain").disabled, false);
});

test("OpenWhispr uses the existing control panel bridge, and missing connections disable shortcuts clearly", async () => {
  let opens = 0;
  const h = harness({
    openDashboard: async () => {
      opens++;
      return { success: true };
    },
  });
  assert.equal(h.button("brain").disabled, true);
  assert.equal(h.button("openwhispr").disabled, false);
  h.button("openwhispr").click();
  await flush();
  assert.equal(opens, 1);
  assert.match(h.elements.dashboardStatus.textContent, /Opened OpenWhispr/);
  const standalone = harness();
  assert.ok(standalone.buttons.every((button) => button.disabled));
  assert.match(standalone.elements.dashboardStatus.textContent, /OpenWhispr/);
});

test("Boise Drone Map opens its named launcher from the dashboard menu", async () => {
  const calls = [];
  const h = harness({
    openWorkspaceDashboard: async (id) => {
      calls.push(id);
      return { success: true, message: "Launched the Boise Drone Leads Command Center." };
    },
  });
  h.elements.dashboardsTab.click();
  h.button("boise-drone-map").click();
  await flush();
  assert.deepEqual(calls, ["boise-drone-map"]);
  assert.match(h.elements.dashboardStatus.textContent, /Launched the Boise Drone Leads Command Center/);
});

test("rejected bridge calls produce a retry message and unlock the button", async () => {
  const h = harness({
    openWorkspaceDashboard: () => Promise.reject(new Error("private internal failure")),
  });
  h.button("brain").click();
  await flush();
  assert.equal(h.button("brain").disabled, false);
  assert.match(h.elements.dashboardStatus.textContent, /try again/i);
  assert.doesNotMatch(h.elements.dashboardStatus.textContent, /private internal/);
});

test("the desktop preload forwards the full dashboard argument list to the guarded main-process selector", () => {
  let api;
  const calls = [];
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../../src/helpers/readbackVisualizerPreload.js"), "utf8"),
    {
      require: () => ({
        contextBridge: {
          exposeInMainWorld: (_name, value) => {
            api = value;
          },
        },
        ipcRenderer: {
          invoke: (...args) => {
            calls.push(args);
          },
        },
      }),
    }
  );
  api.openWorkspaceDashboard("brain", { url: "https://example.com" });
  assert.deepEqual(
    calls.map((args) => Array.from(args)),
    [["readback-visualizer-workspace-dashboard", "brain", { url: "https://example.com" }]]
  );
});
