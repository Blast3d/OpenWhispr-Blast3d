const test = require("node:test");
const assert = require("node:assert/strict");
const { createCallGuard } = require("../../src/helpers/completionCallGuard");

test("concurrent playback and monitor checks share one observation; stop releases it", async () => {
  let finish;
  let observations = 0;
  let losses = 0;
  const guard = createCallGuard({
    token: "original",
    signal: new AbortController().signal,
    verify: () => {
      observations++;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
    onLost: () => losses++,
    intervalMs: 5,
  });
  guard.start();
  const first = guard.check("playback");
  const second = guard.check("result");
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(observations, 1);
  guard.stop();
  assert.deepEqual(await Promise.all([first, second]), [false, false]);
  finish({ status: "answered", token: "original" });
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(observations, 1);
  assert.equal(losses, 0);
  assert.equal(await guard.check(), false);
});

test("a late successful observation cannot resurrect a timed out call", async () => {
  let finish;
  const losses = [];
  const guard = createCallGuard({
    token: "original",
    signal: new AbortController().signal,
    verify: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
    onLost: (reason) => losses.push(reason),
    timeoutMs: 10,
  });
  assert.equal(await guard.check(), false);
  finish({ status: "answered", token: "original" });
  assert.equal(await guard.check(), false);
  assert.deepEqual(losses, ["call_check_timeout"]);
});

test("uncertain or tokenless answer evidence never permits speech", async () => {
  for (const state of [
    { status: "answered", token: "original", uncertain: true },
    { status: "answered" },
  ]) {
    let losses = 0;
    const guard = createCallGuard({
      token: "original",
      signal: new AbortController().signal,
      verify: async () => state,
      onLost: () => losses++,
    });
    assert.equal(await guard.check(), false);
    assert.equal(losses, 1);
  }
});
