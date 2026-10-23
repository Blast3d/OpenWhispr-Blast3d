const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");

function harness({ authenticated = false, snapshot, warmup = true, policyError = false } = {}) {
  const match = source.match(
    /ipcMain\.handle\("prewarm-local-cleanup", (async[\s\S]*?)\n {4}\}\);/
  );
  assert.ok(match, "the cleanup prewarm IPC handler is registered");
  const calls = [];
  let destroyed = false;
  const modelManager = {
    findModelById: (id) => (id === "installed-local" ? { model: { id } } : null),
    prewarmServer: async (id) => {
      calls.push(["warmup", id]);
      if (warmup instanceof Error) throw warmup;
      return warmup;
    },
  };
  const handler = vm.runInNewContext(`(${match[1]}\n})`, {
    require: (name) => {
      assert.equal(name, "./modelManagerBridge");
      return { default: modelManager };
    },
    getAuthHeader: async () => (authenticated ? { Authorization: "synthetic" } : {}),
    tokenStore: { getState: () => ({ generation: 7 }) },
    workspacePolicyManager: {
      getPolicy: async (request) => {
        calls.push(["policy", request.expectedAuthGeneration]);
        if (policyError) throw new Error("synthetic unavailable policy");
        return snapshot;
      },
    },
    debugLogger: { debug: (...args) => calls.push(["diagnostic", ...args]) },
  });
  return {
    calls,
    destroy: () => (destroyed = true),
    invoke: (id) => handler({ sender: { isDestroyed: () => destroyed } }, id),
  };
}

test("cleanup warmup accepts only registered local model IDs without downloading", async () => {
  const h = harness();
  for (const invalid of [undefined, null, 42, {}, "", " ", "cloud-model", "../model.gguf"]) {
    assert.equal((await h.invoke(invalid)).success, false);
  }
  assert.equal(h.calls.length, 0);
  assert.equal((await h.invoke(" installed-local ")).success, true);
  assert.deepEqual(h.calls, [["warmup", "installed-local"]]);
});

test("cleanup warmup skips an authenticated denied or unresolved local-mode policy", async () => {
  for (const snapshot of [
    undefined,
    { success: false, status: "error" },
    { success: true, managed: true, policy: { llm: { allowedModes: ["cloud"] } } },
  ]) {
    const h = harness({ authenticated: true, snapshot });
    assert.equal((await h.invoke("installed-local")).success, false);
    assert.deepEqual(h.calls, [["policy", 7]]);
  }
});

test("cleanup warmup respects successful unmanaged and local-allowed policies", async () => {
  for (const snapshot of [
    { success: true, managed: false },
    { success: true, managed: true, policy: { llm: { allowedModes: ["local"] } } },
  ]) {
    const h = harness({ authenticated: true, snapshot });
    assert.equal((await h.invoke("installed-local")).success, true);
    assert.deepEqual(h.calls, [
      ["policy", 7],
      ["warmup", "installed-local"],
    ]);
  }
});

test("missing model, unavailable server and warmup errors remain best effort", async () => {
  for (const warmup of [false, new Error("synthetic model start failure")]) {
    const h = harness({ warmup });
    assert.equal((await h.invoke("installed-local")).success, false);
    assert.equal(h.calls.filter(([kind]) => kind === "warmup").length, 1);
  }
  const h = harness({ authenticated: true, policyError: true });
  assert.equal((await h.invoke("installed-local")).success, false);
  assert.equal(
    h.calls.some(([kind]) => kind === "warmup"),
    false
  );
});

test("a destroyed renderer cannot start a cleanup model", async () => {
  const h = harness();
  h.destroy();
  assert.equal((await h.invoke("installed-local")).success, false);
  assert.equal(h.calls.length, 0);
});
