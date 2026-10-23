const assert = require("node:assert/strict");
const test = require("node:test");
const LlamaServerManager = require("../../src/helpers/llamaServer");
const http = require("node:http");

test("an inference requesting another model waits for warmup then starts its own model", async () => {
  const server = new LlamaServerManager();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const starts = [];
  server._doStart = async (modelPath) => {
    starts.push(modelPath);
    if (modelPath === "cleanup.gguf") await gate;
    Object.assign(server, { ready: true, modelPath, draftModelPath: null });
  };
  const warmup = server.start("cleanup.gguf", { contextSize: 16384 });
  const inference = server.start("chat.gguf", { contextSize: 16384 });
  release();
  await Promise.all([warmup, inference]);
  assert.deepEqual(starts, ["cleanup.gguf", "chat.gguf"]);
  assert.equal(server.modelPath, "chat.gguf");
});

test("same model callers share startup once", async () => {
  const server = new LlamaServerManager();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let starts = 0;
  server._doStart = async (modelPath) => {
    starts++;
    await gate;
    Object.assign(server, { ready: true, modelPath, draftModelPath: null });
  };
  const a = server.start("cleanup.gguf", { contextSize: 16384 });
  const b = server.start("cleanup.gguf", { contextSize: 16384 });
  release();
  await Promise.all([a, b]);
  assert.equal(starts, 1);
});

test("concurrent starts own admission before waiting for a resident server to stop", async () => {
  const server = new LlamaServerManager();
  server.process = {};
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let stops = 0;
  let starts = 0;
  server.stop = async () => {
    stops++;
    await gate;
    server.process = null;
  };
  server._doStart = async (modelPath) => {
    starts++;
    Object.assign(server, { ready: true, modelPath, draftModelPath: null });
  };
  const a = server.start("cleanup.gguf", { contextSize: 16384 });
  const b = server.start("cleanup.gguf", { contextSize: 16384 });
  release();
  await Promise.all([a, b]);
  assert.equal(stops, 1);
  assert.equal(starts, 1);
});

for (const requested of ["cleanup.gguf", "chat.gguf"]) {
  test(`failed speculative warmup does not fail waiting inference for ${requested}`, async () => {
    const server = new LlamaServerManager();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const starts = [];
    server._doStart = async (modelPath, options) => {
      starts.push(modelPath);
      if (options.prewarm) {
        await gate;
        throw new Error("synthetic optional warmup failure");
      }
      Object.assign(server, { ready: true, modelPath, draftModelPath: null });
    };
    const warmup = server.start("cleanup.gguf", { contextSize: 16384, prewarm: true });
    warmup.catch(() => {});
    const inference = server.start(requested, { contextSize: 16384 });
    release();
    await assert.rejects(warmup, /optional warmup failure/);
    await inference;
    assert.deepEqual(starts, ["cleanup.gguf", requested]);
    assert.equal(server.modelPath, requested);
  });
}

test("failure of a required startup is shared without an automatic retry", async () => {
  const server = new LlamaServerManager();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let starts = 0;
  server._doStart = async () => {
    starts++;
    await gate;
    throw new Error("required failure");
  };
  const a = server.start("cleanup.gguf");
  const b = server.start("cleanup.gguf");
  const results = Promise.allSettled([a, b]);
  release();
  assert.deepEqual(
    (await results).map((x) => x.status),
    ["rejected", "rejected"]
  );
  assert.equal(starts, 1);
});

test("a real request retries failed warmup only once and reports its own failure", async () => {
  const server = new LlamaServerManager();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let starts = 0;
  server._doStart = async (_modelPath, options) => {
    starts++;
    if (options.prewarm) {
      await gate;
      throw new Error("optional failure");
    }
    throw new Error("required failure");
  };
  const warmup = server.start("cleanup.gguf", { prewarm: true });
  const inference = server.start("cleanup.gguf");
  const results = Promise.allSettled([warmup, inference]);
  release();
  const settled = await results;
  assert.equal(settled[0].reason.message, "optional failure");
  assert.equal(settled[1].reason.message, "required failure");
  assert.equal(starts, 2);
  assert.equal(server.startupPromise, null);
});

test("overlapping HTTP inferences renew idle only after both requests finish", async (t) => {
  const responses = [];
  let entered;
  const bothEntered = new Promise((resolve) => {
    entered = resolve;
  });
  const fixture = http.createServer((_req, res) => {
    responses.push(res);
    if (responses.length === 2) entered();
  });
  await new Promise((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    fixture.closeAllConnections();
    fixture.close();
  });
  const server = new LlamaServerManager();
  Object.assign(server, { ready: true, process: {}, port: fixture.address().port });
  let renewals = 0;
  server.resetIdleTimer = () => {
    renewals++;
  };
  const first = server.inference([{ role: "user", content: "synthetic one" }]);
  const second = server.inference([{ role: "user", content: "synthetic two" }]);
  await bothEntered;
  assert.equal(server.activeInferenceCount, 2);
  const finish = (res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "fixture" } }] }));
  };
  finish(responses[0]);
  await first;
  assert.equal(server.activeInferenceCount, 1);
  assert.equal(renewals, 0);
  finish(responses[1]);
  await second;
  assert.equal(server.activeInferenceCount, 0);
  assert.equal(renewals, 1);
});
