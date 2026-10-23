const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");
const os = require("node:os");
const ModelManager = require("../../src/helpers/modelManagerBridge").default.constructor;
const LlamaServerManager = require("../../src/helpers/llamaServer");

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness() {
  const manager = new ModelManager();
  const calls = [];
  manager.modelsDir = path.join(os.tmpdir(), "synthetic-warmup-no-files");
  manager.ensureInitialized = () => {};
  manager.findModelById = (id) =>
    id === "cleanup" ? { model: { fileName: "cleanup.gguf" } } : null;
  manager.checkModelValid = async () => true;
  manager.serverStartOptions = async () => ({ contextSize: 16384, draftModelPath: "draft.gguf" });
  manager.serverManager = {
    ready: false,
    process: null,
    startupPromise: null,
    modelPath: null,
    isAvailable: () => true,
    start: async (modelPath, options) => {
      calls.push({ modelPath, options });
      manager.serverManager.ready = true;
      manager.serverManager.process = {};
      manager.serverManager.modelPath = modelPath;
    },
    resetIdleTimer: () => calls.push("renew-idle"),
  };
  return { manager, calls };
}

test("prewarm preserves a different resident model and its owner", async () => {
  const h = harness();
  Object.assign(h.manager.serverManager, { ready: true, process: {}, modelPath: "chat.gguf" });
  h.manager.currentServerModelId = "chat";
  assert.equal(await h.manager.prewarmServer("cleanup"), false);
  assert.deepEqual(h.calls, []);
  assert.equal(h.manager.currentServerModelId, "chat");
});

test("already warm cleanup renews idle once without a restart", async () => {
  const h = harness();
  Object.assign(h.manager.serverManager, {
    ready: true,
    process: {},
    modelPath: path.join(h.manager.modelsDir, "cleanup.gguf"),
  });
  assert.equal(await h.manager.prewarmServer("cleanup"), true);
  assert.deepEqual(h.calls, ["renew-idle"]);
});

test("prewarm deduplicates simultaneous requests before filesystem awaits finish", async () => {
  const h = harness();
  const gate = deferred();
  h.manager.checkModelValid = () => gate.promise;
  const first = h.manager.prewarmServer("cleanup");
  const second = h.manager.prewarmServer("cleanup");
  gate.resolve(true);
  assert.equal(await first, true);
  await second;
  assert.equal(h.calls.filter((x) => typeof x === "object").length, 1);
});

test("prewarm gives an admitted inference priority even during model checks", async () => {
  const h = harness();
  const gate = deferred();
  h.manager.checkModelValid = () => gate.promise;
  const warming = h.manager.prewarmServer("cleanup");
  h.manager._inferenceInFlight = 1;
  gate.resolve(true);
  assert.equal(await warming, false);
  assert.deepEqual(h.calls, []);
});

test("prewarm never joins another server startup or changes its recorded owner", async () => {
  const h = harness();
  h.manager.serverManager.startupPromise = Promise.resolve();
  h.manager.currentServerModelId = "chat";
  assert.equal(await h.manager.prewarmServer("cleanup"), false);
  assert.equal(h.manager.currentServerModelId, "chat");
  assert.deepEqual(h.calls, []);
});

test("prewarm failure is best effort and permits a later retry", async () => {
  const h = harness();
  let starts = 0;
  h.manager.serverManager.start = async () => {
    starts++;
    throw new Error("synthetic startup failure");
  };
  assert.equal(await h.manager.prewarmServer("cleanup"), false);
  assert.equal(await h.manager.prewarmServer("cleanup"), false);
  assert.equal(starts, 2);
});

test("a running HTTP inference is not rearmed with an idle expiry", async () => {
  const h = harness();
  Object.assign(h.manager.serverManager, {
    ready: true,
    process: {},
    activeInferenceCount: 1,
    modelPath: path.join(h.manager.modelsDir, "cleanup.gguf"),
  });
  assert.equal(await h.manager.prewarmServer("cleanup"), false);
  assert.deepEqual(h.calls, []);
});

test("inference admission remains owned until its async request settles", async () => {
  const h = harness();
  const gate = deferred();
  h.manager._runInference = () => gate.promise;
  const inference = h.manager.runInference("cleanup", "synthetic text");
  inference.catch(() => {});
  assert.equal(await h.manager.prewarmServer("cleanup"), false);
  assert.deepEqual(h.calls, []);
  gate.resolve("cleaned");
  assert.equal(await inference, "cleaned");
  assert.equal(await h.manager.prewarmServer("cleanup"), true);
});

test("ready-model renewal expires after one ordinary idle window", async (t) => {
  const h = harness();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const server = new LlamaServerManager();
  Object.assign(server, {
    ready: true,
    process: {},
    modelPath: path.join(h.manager.modelsDir, "cleanup.gguf"),
  });
  let stops = 0;
  server.isAvailable = () => true;
  server.stop = async () => {
    stops++;
    server.clearIdleTimer();
  };
  server.start = () => assert.fail("ready warmup must not restart");
  h.manager.serverManager = server;
  server.resetIdleTimer();
  t.mock.timers.tick(200_000);
  assert.equal(await h.manager.prewarmServer("cleanup"), true);
  t.mock.timers.tick(100_000);
  assert.equal(stops, 0, "old timer must be replaced");
  t.mock.timers.tick(200_000);
  assert.equal(stops, 1, "warmup must not establish a permanent residency lease");
});

test("inference arriving during warmup option resolution prevents startup", async () => {
  const h = harness();
  const entered = deferred();
  const gate = deferred();
  h.manager.serverStartOptions = async () => {
    entered.resolve();
    return gate.promise;
  };
  const warming = h.manager.prewarmServer("cleanup");
  await entered.promise;
  h.manager._inferenceInFlight = 1;
  gate.resolve({ contextSize: 16384 });
  assert.equal(await warming, false);
  assert.deepEqual(h.calls, []);
});

test("failed inference releases admission for future warmup", async () => {
  const h = harness();
  h.manager._runInference = async () => {
    throw new Error("synthetic inference failure");
  };
  await assert.rejects(h.manager.runInference("cleanup", "synthetic text"), /synthetic inference/);
  assert.equal(await h.manager.prewarmServer("cleanup"), true);
});

test("absent or invalid models do not download or start a server", async () => {
  const h = harness();
  for (const id of [null, undefined, "", " ", {}, 17, "unknown"]) {
    assert.equal(await h.manager.prewarmServer(id), false);
  }
  h.manager.checkModelValid = async () => false;
  assert.equal(await h.manager.prewarmServer("cleanup"), false);
  assert.deepEqual(h.calls, []);
});

test("completed warmup replaces stale ownership before an admitted request chooses its model", async () => {
  const h = harness();
  const warmingEntered = deferred();
  const finishWarmup = deferred();
  const chatChecks = deferred();
  h.manager.currentServerModelId = "chat";
  h.manager.findModelById = (id) => ({
    model: { fileName: `${id}.gguf`, name: id },
    provider: { id: "local" },
  });
  h.manager.checkModelValid = (modelPath) =>
    modelPath.endsWith("chat.gguf") ? chatChecks.promise : Promise.resolve(true);
  h.manager._ensurePromptFits = async () => 512;
  h.manager.serverManager.start = async (modelPath) => {
    if (modelPath.endsWith("cleanup.gguf")) {
      warmingEntered.resolve();
      await finishWarmup.promise;
    }
    Object.assign(h.manager.serverManager, {
      ready: true,
      process: {},
      modelPath,
      contextSize: 16384,
    });
  };
  h.manager.serverManager.inference = async () => path.basename(h.manager.serverManager.modelPath);
  const warming = h.manager.prewarmServer("cleanup");
  await warmingEntered.promise;
  const request = h.manager.runInference("chat", "synthetic text");
  finishWarmup.resolve();
  assert.equal(await warming, true);
  chatChecks.resolve(true);
  assert.equal(await request, "chat.gguf");
  assert.equal(h.manager.currentServerModelId, "chat");
});
