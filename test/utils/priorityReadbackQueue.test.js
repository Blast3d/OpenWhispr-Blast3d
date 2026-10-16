const test = require("node:test");
const assert = require("node:assert/strict");
const load = () => import("../../src/utils/priorityReadbackQueue.js");
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("activity signals only transitions and identifies the work that became idle", async () => {
  const { createPriorityReadbackQueue } = await load();
  const events = [];
  const releases = [];
  const queue = createPriorityReadbackQueue({
    run: () => new Promise((resolve) => releases.push(resolve)),
    onActivity: (event) => events.push(event),
  });
  queue.setHeld(false);
  assert.deepEqual(events, []);
  const first = { id: "one", generation: 1 };
  const second = { id: "two", generation: 2 };
  queue.push(first);
  queue.push(second);
  assert.deepEqual(events.map((event) => event.waiting), [true]);
  releases.shift()("read");
  await flush();
  assert.deepEqual(events.map((event) => event.waiting), [true]);
  releases.shift()("read");
  await flush();
  assert.deepEqual(events.map((event) => event.waiting), [true, false]);
  assert.equal(events[1].item, second);
});

test("greeting preempts an ordinary wait, preserves FIFO and holds replies while the user answers", async () => {
  const { createPriorityReadbackQueue } = await load();
  const started = [];
  const completed = [];
  let release;
  let control;
  const queue = createPriorityReadbackQueue({
    run: async (item, attempt) => {
      started.push(item.id);
      if (item.id === "first" && started.length === 1) {
        control = attempt;
        await new Promise((resolve) => {
          release = resolve;
        });
      }
      return attempt.preempted ? "deferred" : "read";
    },
    complete: (item, status) => completed.push([item.id, status]),
    interrupt: () => release(),
  });
  queue.push({ id: "first" });
  queue.push({ id: "second" });
  await flush();
  queue.setHeld(true);
  queue.push({ id: "greeting", priority: true });
  await flush();
  assert.equal(control.preempted, true);
  assert.deepEqual(started, ["first", "greeting"]);
  assert.deepEqual(completed, [["greeting", "read"]]);
  queue.push({ id: "result", priority: true });
  await flush();
  assert.deepEqual(started, ["first", "greeting", "result"]);
  queue.setHeld(false);
  await flush();
  assert.deepEqual(started, ["first", "greeting", "result", "first", "second"]);
  assert.deepEqual(
    completed.map(([id]) => id),
    ["greeting", "result", "first", "second"]
  );
});

test("a cancelled preempted reply is never resurrected; greetings stay sequential", async () => {
  const { createPriorityReadbackQueue } = await load();
  let release;
  const item = { id: "ordinary", cancelled: false };
  const started = [];
  const queue = createPriorityReadbackQueue({
    run: async (entry, attempt) => {
      started.push(entry.id);
      if (entry === item)
        await new Promise((resolve) => {
          release = resolve;
        });
      return attempt.preempted ? "deferred" : "read";
    },
    isCancelled: (entry) => entry.cancelled,
    interrupt: () => {
      item.cancelled = true;
      release();
    },
  });
  queue.push(item);
  await flush();
  queue.push({ id: "greeting-1", priority: true });
  queue.push({ id: "greeting-2", priority: true });
  await flush();
  assert.deepEqual(started, ["ordinary", "greeting-1", "greeting-2"]);
});
