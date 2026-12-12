const assert = require("node:assert/strict");
const test = require("node:test");
const WorkspaceService = require("../../src/helpers/workspaceService");

const shared = {
  origin: "http://127.0.0.1:5271",
  instance_id: "a".repeat(32),
  service: "orchestrator-unified-workspace",
  version: 1,
  owned: false,
};

test("overlapping layouts share the health probe and reconnect once after a service restart", async (t) => {
  const service = new WorkspaceService();
  const next = { ...shared, origin: "http://127.0.0.1:5272", instance_id: "b".repeat(32) };
  let starts = 0;
  let state = shared;
  service.start = async () => {
    starts++;
    return state;
  };
  const probes = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    probes.push(url);
    assert.equal(options.redirect, "error");
    return Response.json(state);
  });
  assert.equal(await service.origin(), shared.origin);
  state = next;
  assert.deepEqual(await Promise.all([service.origin(), service.origin()]), [
    next.origin,
    next.origin,
  ]);
  assert.equal(starts, 2);
  assert.deepEqual(probes, [
    shared.origin + "/health",
    shared.origin + "/health",
    next.origin + "/health",
  ]);
});

test("rejects an unhealthy or incompatible shared service and lets the next request retry", async (t) => {
  const service = new WorkspaceService();
  service.start = async () => shared;
  const probe = t.mock.method(globalThis, "fetch", async () => Response.json(shared));
  for (const response of [
    Response.json(shared, { status: 503 }),
    Response.json({ ...shared, version: 2 }),
    Response.json({ ...shared, instance_id: "b".repeat(32) }),
  ]) {
    probe.mock.mockImplementationOnce(async () => response);
    await assert.rejects(service.origin(), /shared workspace/);
  }
  assert.equal(await service.origin(), shared.origin);
});

test("shutdown during a pending health probe cannot return an origin or launch a replacement", async (t) => {
  const service = new WorkspaceService();
  let starts = 0;
  service.start = async () => {
    starts++;
    return shared;
  };
  const probe = t.mock.method(globalThis, "fetch", async () => Response.json(shared));
  await service.origin();
  const pending = Promise.withResolvers();
  probe.mock.mockImplementationOnce(() => pending.promise);
  const connecting = service.origin();
  await new Promise(setImmediate);
  await service.stop();
  pending.resolve(Response.json(shared));
  await assert.rejects(connecting, /shutting down/);
  await assert.rejects(service.origin(), /shutting down/);
  assert.equal(starts, 1);
});
