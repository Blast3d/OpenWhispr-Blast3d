const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const TeamMixBridge = require("../../src/helpers/teamMixBridge");

const ROOT = "C:\\Users\\tester\\Documents\\Agent-Orchestrator";
test("workspace, worker activity and team settings follow the same installation override", () => {
  const { OrchestratorActivityWatcher } = require("../../src/helpers/orchestratorActivityWatcher");
  const WorkspaceService = require("../../src/helpers/workspaceService");
  const key = "OPENWHISPR_RELAY_ORCHESTRATOR_ROOT";
  const saved = process.env[key];
  const customRoot = path.resolve("test", "alternative installation");
  try {
    process.env[key] = customRoot;
    assert.equal(new WorkspaceService().root, customRoot);
    assert.equal(new TeamMixBridge().root, customRoot);
    assert.equal(new OrchestratorActivityWatcher().root, customRoot);
    assert.equal(new TeamMixBridge({ root: ROOT }).root, ROOT);
    assert.equal(new OrchestratorActivityWatcher({ root: ROOT }).root, path.resolve(ROOT));
  } finally {
    if (saved === undefined) delete process.env[key];
    else process.env[key] = saved;
  }
});

const SCRIPT = path.join(ROOT, "orchestrator.py");
const BUNDLED = path.join(ROOT, "python", "python.exe");

const DESCRIBE = {
  scope: "run",
  run_id: "abc",
  lead_family: "OpenAI",
  history_count: 1,
};
const LISTING = {
  runs: [
    {
      run_id: "abc",
      path: "C:/Users/tester/Documents/Agent-Orchestrator/.orchestration/abc",
      title: "Demo",
      status: "active",
      lead_family: "OpenAI",
    },
  ],
  model_calls: 0,
};

function bridge(t, options = {}) {
  const calls = [];
  const execFile =
    options.execFile ||
    ((python, args, opts, callback) => {
      calls.push({ python, args, opts });
      callback(null, options.stdout === undefined ? JSON.stringify(DESCRIBE) : options.stdout);
    });
  const existsSync = options.existsSync || ((file) => file === SCRIPT || file === BUNDLED);
  const mix = new TeamMixBridge({
    root: ROOT,
    execFile,
    existsSync,
    logger: { warn() {} },
  });
  t.after(() => {
    calls.length = 0;
  });
  return { mix, calls };
}

test("get uses mix show --json with bundled python and no shell", async (t) => {
  const { mix, calls } = bridge(t);
  const result = await mix.get();
  assert.deepEqual(result, { success: true, mix: DESCRIBE });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].python, BUNDLED);
  assert.deepEqual(calls[0].args, [SCRIPT, "mix", "show", "--json"]);
  assert.equal(calls[0].opts.shell, false);
  assert.equal(calls[0].opts.windowsHide, true);
  assert.equal(calls[0].opts.timeout, 20000);
  assert.equal(calls[0].opts.maxBuffer, 256 * 1024);
  assert.equal(calls[0].opts.cwd, ROOT);
  assert.equal(calls[0].opts.encoding, "utf8");
});

test("get with runId lists runs then show --run path", async (t) => {
  const { mix, calls } = bridge(t, {
    execFile: (python, args, opts, callback) => {
      calls.push({ python, args, opts });
      if (args.includes("runs")) callback(null, JSON.stringify(LISTING));
      else callback(null, JSON.stringify(DESCRIBE));
    },
  });
  const result = await mix.get("abc");
  assert.equal(result.success, true);
  assert.deepEqual(calls[0].args, [SCRIPT, "mix", "runs", "--json"]);
  assert.deepEqual(calls[1].args, [SCRIPT, "mix", "show", "--json", "--run", LISTING.runs[0].path]);
});

test("runs uses mix runs --json", async (t) => {
  const { mix, calls } = bridge(t, { stdout: JSON.stringify(LISTING) });
  const result = await mix.runs();
  assert.deepEqual(result, { success: true, runs: LISTING.runs });
  assert.deepEqual(calls[0].args, [SCRIPT, "mix", "runs", "--json"]);
});

test("save builds set args after validating the patch", async (t) => {
  const { mix, calls } = bridge(t, {
    execFile: (python, args, opts, callback) => {
      calls.push({ python, args, opts });
      if (args.includes("runs")) callback(null, JSON.stringify(LISTING));
      else callback(null, JSON.stringify(DESCRIBE));
    },
  });
  const result = await mix.save({
    runId: "abc",
    preset: "code",
    shares: { OpenAI: 30, Anthropic: 40, xAI: 15, Google: 15 },
    tolerance: 10,
    tiers: { OpenAI: "best", Anthropic: "economy", xAI: "balanced", Google: "best" },
  });
  assert.equal(result.success, true);
  assert.deepEqual(calls[1].args, [
    SCRIPT,
    "mix",
    "set",
    "--json",
    "--source",
    "visualizer",
    "--run",
    LISTING.runs[0].path,
    "--preset",
    "code",
    // The preset fixes the shares; the CLI accepts --preset or --shares, not both.
    "--tolerance",
    "10",
    "--tier",
    "OpenAI=best",
    "--tier",
    "Anthropic=economy",
    "--tier",
    "xAI=balanced",
    "--tier",
    "Google=best",
  ]);
});

test("unknown patch keys are rejected before spawn", async (t) => {
  const { mix, calls } = bridge(t);
  const result = await mix.save({ preset: "code", extra: true });
  assert.equal(result.success, false);
  assert.equal(typeof result.error, "string");
  assert.equal(calls.length, 0);
});

test("Python validates numeric shares and named tiers and its error reaches the caller", async (t) => {
  const { mix, calls } = bridge(t, {
    stdout: JSON.stringify({ error: "Invalid mix from Python" }),
  });
  for (const patch of [
    { shares: { OpenAI: 40, Anthropic: 40, xAI: 15, Google: 15 } },
    { tiers: { OpenAI: "best", Anthropic: "fast", xAI: "balanced", Google: "best" } },
  ]) {
    assert.deepEqual(await mix.save(patch), { success: false, error: "Invalid mix from Python" });
  }
  assert.equal(calls.length, 2);
});

test("runId missing from listing fails without set", async (t) => {
  const { mix, calls } = bridge(t, { stdout: JSON.stringify(LISTING) });
  const result = await mix.save({ runId: "missing", preset: "balanced" });
  assert.equal(result.success, false);
  assert.match(result.error, /listed run/i);
  assert.equal(
    calls.some((call) => call.args.includes("set")),
    false
  );
});

test("oversized output fails", async (t) => {
  const { mix } = bridge(t, { stdout: "x".repeat(256 * 1024 + 1) });
  const result = await mix.runs();
  assert.equal(result.success, false);
  assert.match(result.error, /limit/i);
});

test("non-JSON output fails", async (t) => {
  const { mix } = bridge(t, { stdout: "not-json" });
  const result = await mix.get();
  assert.equal(result.success, false);
});

test("CLI error object fails", async (t) => {
  const { mix } = bridge(t, { stdout: JSON.stringify({ error: "nope" }) });
  const result = await mix.get();
  assert.equal(result.success, false);
});

test("missing installation fails without execFile", async (t) => {
  const { mix, calls } = bridge(t, { existsSync: () => false });
  const result = await mix.get();
  assert.equal(result.success, false);
  assert.match(result.error, /unavailable/i);
  assert.equal(calls.length, 0);
});

test("concurrent save calls run one at a time", async (t) => {
  let active = 0;
  let maxActive = 0;
  const { mix } = bridge(t, {
    execFile: (_python, _args, _opts, callback) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      setTimeout(() => {
        active -= 1;
        callback(null, JSON.stringify(DESCRIBE));
      }, 20);
    },
  });
  const results = await Promise.all([
    mix.save({ preset: "code" }),
    mix.save({ preset: "visual" }),
    mix.save({ preset: "research" }),
  ]);
  assert.ok(results.every((item) => item.success));
  assert.equal(maxActive, 1);
});

test("non-JSON output from a real asynchronous callback is a failure, not a crash", async (t) => {
  const { mix } = bridge(t, {
    execFile: (python, args, opts, callback) => {
      setImmediate(() =>
        callback(
          Object.assign(new Error("exit 1"), { code: 1 }),
          "Traceback (most recent call last):"
        )
      );
    },
  });
  const result = await mix.get();
  assert.deepEqual(result, { success: false, error: "Could not read the team mix." });
});

test("the CLI's own validation message reaches the panel", async (t) => {
  const { mix } = bridge(t, {
    execFile: (python, args, opts, callback) => {
      const reply = args.includes("runs") ? LISTING : { error: "Completed runs cannot be retuned" };
      setImmediate(() =>
        callback(args.includes("runs") ? null : new Error("exit 2"), JSON.stringify(reply))
      );
    },
  });
  const result = await mix.save({ runId: "abc", preset: "code" });
  assert.deepEqual(result, { success: false, error: "Completed runs cannot be retuned" });
});

test("a custom mix sends shares, and a named preset wins over shares", async (t) => {
  const shares = { OpenAI: 30, Anthropic: 40, xAI: 20, Google: 10 };
  const { mix, calls } = bridge(t);
  await mix.save({ runId: null, preset: null, shares });
  await mix.save({ preset: "code", shares: { OpenAI: 30, Anthropic: 40, xAI: 15, Google: 15 } });
  assert.deepEqual(calls[0].args.slice(1), [
    "mix",
    "set",
    "--json",
    "--source",
    "visualizer",
    "--shares",
    "OpenAI=30,Anthropic=40,xAI=20,Google=10",
  ]);
  assert.deepEqual(calls[1].args.slice(1), [
    "mix",
    "set",
    "--json",
    "--source",
    "visualizer",
    "--preset",
    "code",
  ]);
});
