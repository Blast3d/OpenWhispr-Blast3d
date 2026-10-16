const test = require("node:test");
const assert = require("node:assert/strict");

global.window = { electronAPI: {}, addEventListener() {} };
const row = (id) => ({
  id,
  text: `synthetic ${id}`,
  timestamp: "2026-10-08 12:00:00",
  status: "completed",
});

test("history keeps a bounded window and loads past 500 without losing navigation", async () => {
  const store = await import("../../src/stores/transcriptionStore.ts");
  let calls = 0;
  global.window.electronAPI.getTranscriptionPage = async (options) => {
    calls++;
    const start = options.cursor?.id || 1000;
    const items = Array.from({ length: 50 }, (_, i) => row(start - i - 1));
    return {
      items,
      hasMore: true,
      nextCursor: { id: items.at(-1).id, timestamp: items.at(-1).timestamp },
    };
  };
  await store.initializeTranscriptions();
  for (let i = 0; i < 11; i++) await store.loadOlderTranscriptions();
  const state = store.getHistoryState();
  assert.equal(calls, 12);
  assert.equal(state.transcriptions.length, 500);
  assert.equal(new Set(state.transcriptions.map((r) => r.id)).size, 500);
  assert.equal(state.windowShifted, true);
  assert.equal(state.hasMore, true);
});

test("filter change invalidates in-flight older pages and duplicate load clicks", async () => {
  const store = await import("../../src/stores/transcriptionStore.ts");
  let resolveOld;
  let pendingCalls = 0;
  global.window.electronAPI.getTranscriptionPage = async (options) => {
    if (options.search === "new") return { items: [row(99)], hasMore: false, nextCursor: null };
    if (options.cursor) {
      pendingCalls++;
      return new Promise((resolve) => {
        resolveOld = resolve;
      });
    }
    return {
      items: [row(100)],
      hasMore: true,
      nextCursor: { id: 100, timestamp: row(100).timestamp },
    };
  };
  await store.setHistoryFilters({ search: "" });
  const stale = store.loadOlderTranscriptions();
  await store.loadOlderTranscriptions();
  assert.equal(pendingCalls, 1);
  await store.setHistoryFilters({ search: "new" });
  resolveOld({ items: [row(1)], hasMore: false, nextCursor: null });
  await stale;
  assert.deepEqual(
    store.getHistoryState().transcriptions.map((r) => r.id),
    [99]
  );
  assert.equal(store.getHistoryState().loading, false);
});

test("local date filters produce UTC bounds and calendar days across DST", async () => {
  const { historyDateBounds } = await import("../../src/stores/transcriptionStore.ts");
  const now = new Date(2026, 9, 8, 12, 34);
  const bounds = historyDateBounds("today", now);
  assert.equal(new Date(bounds.from).getHours(), 0);
  assert.equal(new Date(bounds.until).getDate(), 9);
  const week = historyDateBounds("week", now);
  assert.equal(new Date(week.from).getDate(), 2);
  assert.deepEqual(historyDateBounds("all", now), {});
});

test("editing a displayed row refreshes active filters rather than leaving a nonmatch visible", async () => {
  const store = await import("../../src/stores/transcriptionStore.ts");
  let items = [{ ...row(100), text: "match" }];
  global.window.electronAPI.getTranscriptionPage = async () => ({
    items,
    hasMore: false,
    nextCursor: null,
  });
  await store.setHistoryFilters({ search: "match" });
  items = [];
  store.updateTranscription({ ...row(100), text: "changed" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(store.getHistoryState().transcriptions, []);
});
