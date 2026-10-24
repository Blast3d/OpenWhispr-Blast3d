const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const WorkspaceDashboards = require("../../src/helpers/workspaceDashboards");

const flush = () => new Promise((resolve) => setImmediate(resolve));
const root = path.resolve("test-workspace", "Agent Orchestrator");
const state = (service = "viewer", origin = "http://127.0.0.1:51329") => ({
  service: service === "brain" ? "orchestrator-brain-dashboard" : "orchestrator-session-viewer",
  version: 1,
  origin,
  reused: true,
});

function harness({ bundled = false, missing = false, openError = false } = {}) {
  const calls = [],
    pending = [],
    opened = [];
  const dashboards = new WorkspaceDashboards({
    root,
    existsSync: (file) => !missing && (bundled || file !== path.join(root, "python", "python.exe")),
    execFile: (file, args, options, callback) => {
      calls.push({ file, args, options });
      pending.push(callback);
    },
    openExternal: async (url) => {
      opened.push(url);
      if (openError) throw new Error("Deliberate browser error");
    },
    logger: { warn() {} },
  });
  const reply = (value = state(), error = null) => {
    assert.ok(pending.length, "A process should be waiting");
    pending.shift()(error, typeof value === "string" ? value : JSON.stringify(value), "");
  };
  return { dashboards, calls, pending, opened, reply };
}

test("only named dashboard ids can cause a process or browser launch", async () => {
  const h = harness();
  for (const value of [
    undefined,
    null,
    "",
    {},
    [],
    2,
    "constructor",
    "__proto__",
    "Brain",
    "../brain",
    "http://127.0.0.1:51329/",
  ]) {
    assert.equal((await h.dashboards.open(value)).success, false);
  }
  assert.equal((await h.dashboards.open("brain", "https://example.com")).success, false);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.opened, []);
});

test("Brain and Orchestrator use the maintained no-browser launchers hidden with bounded output and time", async () => {
  const h = harness();
  const brain = h.dashboards.open("brain");
  assert.equal(h.calls[0].file, "python");
  assert.deepEqual(h.calls[0].args, [
    path.join(root, "app", "start_brain_dashboard.py"),
    "--root",
    root,
    "--no-open",
  ]);
  assert.equal(h.calls[0].options.cwd, root);
  assert.equal(h.calls[0].options.windowsHide, true);
  assert.equal(h.calls[0].options.shell, false);
  assert.ok(h.calls[0].options.timeout > 0 && h.calls[0].options.timeout <= 30000);
  assert.ok(h.calls[0].options.maxBuffer > 0 && h.calls[0].options.maxBuffer <= 256 * 1024);
  h.reply(state("brain"));
  assert.deepEqual(await brain, { success: true });
  const viewer = h.dashboards.open("orchestrator");
  assert.equal(h.calls[1].args[0], path.join(root, "app", "start_coordinator_viewer.py"));
  h.reply();
  assert.deepEqual(await viewer, { success: true });
  assert.deepEqual(h.opened, ["http://127.0.0.1:51329/", "http://127.0.0.1:51329/"]);
});

test("a portable installation uses its bundled Python and unavailable installations do not execute", async () => {
  const h = harness({ bundled: true });
  const opening = h.dashboards.open("brain");
  assert.equal(h.calls[0].file, path.join(root, "python", "python.exe"));
  h.reply(state("brain"));
  assert.equal((await opening).success, true);
  const absent = harness({ missing: true });
  assert.equal((await absent.dashboards.open("brain")).success, false);
  assert.deepEqual(absent.calls, []);
  assert.deepEqual(absent.opened, []);
});

test("same-page clicks and different pages sharing a service coalesce only while launching", async () => {
  const h = harness();
  const first = h.dashboards.open("orchestrator");
  assert.equal(h.dashboards.open("orchestrator"), first);
  const second = h.dashboards.open("experiments");
  const third = h.dashboards.open("tasks");
  assert.equal(h.calls.length, 1);
  h.reply();
  assert.equal((await first).success, true);
  assert.equal((await second).success, true);
  assert.equal((await third).success, true);
  assert.deepEqual(
    h.opened.sort(),
    [
      "http://127.0.0.1:51329/",
      "http://127.0.0.1:51329/experiments",
      "http://127.0.0.1:51329/tasks",
    ].sort()
  );
  const reopened = h.dashboards.open("orchestrator");
  assert.equal(
    h.calls.length,
    2,
    "A new click rechecks the maintained service rather than caching a stale origin"
  );
  h.reply();
  assert.equal((await reopened).success, true);
});

test("every dashboard opens its fixed route and report pages generate their snapshot first", async () => {
  const h = harness();
  const routes = {
    tasks: "/tasks",
    experiments: "/experiments",
    "system-map": "/system-map",
    usage: "/usage",
    contributions: "/contributions",
  };
  for (const [id, route] of Object.entries(routes)) {
    const before = h.calls.length;
    const opening = h.dashboards.open(id);
    if (id === "usage" || id === "contributions") {
      assert.equal(
        h.calls[before].args[0],
        path.join(root, "app", id === "usage" ? "usage_guard.py" : "project_visuals.py")
      );
      assert.ok(!h.calls[before].args.includes("--open"));
      if (id === "usage")
        assert.deepEqual(h.calls[before].args.slice(1), [
          "--root",
          path.join(root, "runtime"),
          "dashboard",
        ]);
      h.reply({ output: "report" });
      await flush();
      assert.equal(h.calls.length, before + 2);
    }
    h.reply();
    assert.equal((await opening).success, true);
    assert.equal(h.opened.at(-1), "http://127.0.0.1:51329" + route);
  }
});

test("foreign, malformed, credentialed and redirected-looking service origins never reach the browser", async () => {
  const invalid = [
    "http://localhost:1234",
    "https://127.0.0.1:1234",
    "http://127.0.0.1:0",
    "http://127.0.0.1:65536",
    "http://127.0.0.1:1234/",
    "http://127.0.0.1:1234@evil.example",
    "http://127.0.0.1:1234?next=https://evil.example",
    "file:///C:/a.html",
    "http://127.0.0.1:1234\n",
  ];
  for (const origin of invalid) {
    const h = harness();
    const opening = h.dashboards.open("brain");
    h.reply(state("brain", origin));
    assert.equal((await opening).success, false, origin);
    assert.deepEqual(h.opened, []);
  }
  for (const value of [
    null,
    [],
    "not json",
    {},
    state("viewer"),
    { ...state("brain"), version: 2 },
    " ".repeat(256 * 1024 + 1),
  ]) {
    const h = harness();
    const opening = h.dashboards.open("brain");
    h.reply(value);
    assert.equal((await opening).success, false);
    assert.deepEqual(h.opened, []);
  }
});

test("launcher and browser failures are contained, shown plainly, and permit a retry", async () => {
  const h = harness();
  const first = h.dashboards.open("brain");
  h.reply("", Object.assign(new Error("private diagnostic text"), { code: "ETIMEDOUT" }));
  const failed = await first;
  assert.equal(failed.success, false);
  assert.match(failed.error, /Brain/);
  assert.doesNotMatch(failed.error, /private|ETIMEDOUT|python/);
  const retry = h.dashboards.open("brain");
  h.reply(state("brain"));
  assert.equal((await retry).success, true);
  const browser = harness({ openError: true });
  const opening = browser.dashboards.open("brain");
  browser.reply(state("brain"));
  assert.equal((await opening).success, false);
});
