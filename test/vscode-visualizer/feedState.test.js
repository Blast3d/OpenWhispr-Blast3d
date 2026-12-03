"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { FeedState } = require("../../tools/vscode-voice-visualizer/src/feedState");
const { subscriptions } = require("../../tools/vscode-voice-visualizer/api-manifest.json");

test("each docked card preserves its worker and pinned conversation across an app restart", () => {
  const feed = new FeedState();
  for (const [provider, name] of [["codex", ""], ["claude", "Claude"], ["gemini", "Antigravity"], ["grok", "Grok"]]) {
    const channel = subscriptions["on" + name + "Activity"];
    assert.equal(typeof channel, "string");
    const worker = { id: "1".repeat(32), provider, status: "in_progress" };
    const snapshot = { sequence: 9, selectedSessionId: "pinned", sessions: [{ id: "job", worker }] };
    const before = feed.observe(channel, snapshot, "before");
    assert.deepEqual(before.packet.sessions[0].worker, worker);
    const finished = { ...worker, status: "finished", restored: true };
    const next = { ...snapshot, sequence: 0, sessions: [{ id: "job", worker: finished }] };
    const after = feed.observe(channel, next, "after");
    assert.equal(after.isNew, true);
    assert.deepEqual(after.packet.sessions[0].worker, finished);
    assert.equal(after.packet.selectedSessionId, "pinned");
    assert.ok(after.packet.sequence > before.packet.sequence);
    assert.equal(feed.observe(channel, next, "after").isNew, false);
  }
});

test("first packet sequence is 1", () => {
  const state = new FeedState();
  const snapshot = { sequence: 0, state: "idle" };
  const { packet, isNew } = state.observe("playback", snapshot, "inst-a");
  assert.equal(packet.sequence, 1);
  assert.equal(isNew, true);
});

test("same (instance, sequence) returns the same object with isNew false", () => {
  const state = new FeedState();
  const snapshot = { sequence: 3, state: "idle" };
  const first = state.observe("playback", snapshot, "inst-a");
  const second = state.observe("playback", { sequence: 3, state: "idle" }, "inst-a");
  assert.equal(second.isNew, false);
  assert.equal(second.packet, first.packet);
  assert.equal(second.packet.sequence, first.packet.sequence);
});

test("a new snapshot sequence increments the counter", () => {
  const state = new FeedState();
  const first = state.observe("playback", { sequence: 1, state: "idle" }, "inst-a");
  const second = state.observe("playback", { sequence: 2, state: "idle" }, "inst-a");
  assert.equal(first.isNew, true);
  assert.equal(second.isNew, true);
  assert.equal(second.packet.sequence, first.packet.sequence + 1);
});

test("a new instance with equal or lower app sequence still increments", () => {
  const state = new FeedState();
  const first = state.observe("playback", { sequence: 5, state: "idle" }, "inst-a");
  const equal = state.observe("playback", { sequence: 5, state: "idle" }, "inst-b");
  assert.equal(equal.isNew, true);
  assert.equal(equal.packet.sequence, first.packet.sequence + 1);
  const lower = state.observe("playback", { sequence: 1, state: "idle" }, "inst-c");
  assert.equal(lower.isNew, true);
  assert.equal(lower.packet.sequence, equal.packet.sequence + 1);
});

test("latest returns the last packet or null", () => {
  const state = new FeedState();
  assert.equal(state.latest("playback"), null);
  const { packet } = state.observe("playback", { sequence: 1, state: "idle" }, "inst-a");
  assert.equal(state.latest("playback"), packet);
});

test("channels are independent", () => {
  const state = new FeedState();
  const playback = state.observe("playback", { sequence: 1, state: "idle" }, "inst-a");
  const activity = state.observe("activity", { sequence: 9, entries: [] }, "inst-a");
  assert.equal(playback.packet.sequence, 1);
  assert.equal(activity.packet.sequence, 1);
  const playback2 = state.observe("playback", { sequence: 2, state: "idle" }, "inst-a");
  assert.equal(playback2.packet.sequence, 2);
  assert.equal(state.latest("activity").sequence, 1);
});

test("setAudio stores only for matching playing packet; audioFor lookups", () => {
  const state = new FeedState();
  const bytes = new ArrayBuffer(4);
  new Uint8Array(bytes).set([1, 2, 3, 4]);
  state.setAudio("id-1", bytes);
  assert.equal(state.audioFor("id-1"), null);

  state.observe("playback", { sequence: 1, state: "playing", id: "id-1" }, "inst-a");
  state.setAudio("id-1", bytes);
  assert.equal(state.audioFor("id-1"), bytes);

  state.setAudio("other", new ArrayBuffer(2));
  assert.equal(state.audioFor("id-1"), bytes);
  assert.equal(state.audioFor("other"), null);

  state.observe("playback", { sequence: 2, state: "idle" }, "inst-a");
  state.setAudio("id-1", new ArrayBuffer(8));
  assert.equal(state.audioFor("id-1"), bytes);
});

test("storing audio for a new id drops the previous one", () => {
  const state = new FeedState();
  const firstBytes = new ArrayBuffer(2);
  const secondBytes = new ArrayBuffer(3);
  state.observe("playback", { sequence: 1, state: "playing", id: "a" }, "inst-a");
  state.setAudio("a", firstBytes);
  assert.equal(state.audioFor("a"), firstBytes);

  state.observe("playback", { sequence: 2, state: "playing", id: "b" }, "inst-a");
  state.setAudio("b", secondBytes);
  assert.equal(state.audioFor("b"), secondBytes);
  assert.equal(state.audioFor("a"), null);
});

test("reset forgets packets and audio but never lowers counters", () => {
  const state = new FeedState();
  const { packet } = state.observe(
    "playback",
    { sequence: 1, state: "playing", id: "a" },
    "inst-a"
  );
  const before = packet.sequence;
  state.setAudio("a", new ArrayBuffer(4));
  state.reset();
  assert.equal(state.latest("playback"), null);
  assert.equal(state.audioFor("a"), null);
  const after = state.observe("playback", { sequence: 1, state: "idle" }, "inst-a");
  assert.equal(after.isNew, true);
  assert.ok(after.packet.sequence > before);
});

test("packets are shallow copies; the input snapshot is not mutated", () => {
  const state = new FeedState();
  const snapshot = { sequence: 7, state: "idle", nested: { k: 1 } };
  const { packet } = state.observe("playback", snapshot, "inst-a");
  assert.notEqual(packet, snapshot);
  assert.equal(snapshot.sequence, 7);
  assert.equal(packet.nested, snapshot.nested);
  assert.equal(packet.state, "idle");
});

test("a delayed older snapshot from the same app run never rolls the page back", () => {
  const state = new FeedState();
  const newer = state.observe("activity", { sequence: 11, entries: ["new"] }, "run-a");
  const older = state.observe("activity", { sequence: 10, entries: ["old"] }, "run-a");
  assert.equal(older.isNew, false);
  assert.equal(older.packet, newer.packet);
  assert.deepEqual(state.latest("activity").entries, ["new"]);
  const restarted = state.observe("activity", { sequence: 2, entries: ["after restart"] }, "run-b");
  assert.equal(restarted.isNew, true, "a new app run is always news");
  assert.ok(restarted.packet.sequence > newer.packet.sequence);
});
