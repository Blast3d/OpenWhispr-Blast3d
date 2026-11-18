const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");

function fixture(kind) {
  let now = 0;
  let exists = true;
  let failWatch = false;
  const timers = new Set();
  const watchers = [];
  const reads = [];
  const io = {
    existsSync: () => exists,
    watch(_directory, _options, callback) {
      if (failWatch) throw new Error("temporarily unavailable");
      const watcher = new EventEmitter();
      watcher.callback = callback;
      watcher.closed = false;
      watcher.close = () => {
        watcher.closed = true;
      };
      watchers.push(watcher);
      return watcher;
    },
  };
  class Reader {
    constructor() {
      this.maxFiles = 2048;
      this.files = new Map();
    }
    clear() {
      this.files.clear();
    }
    poll(file) {
      reads.push(file);
      return { state: this.files.get(file), hasMore: false };
    }
  }
  const activity = { reset() {}, observe() {} };
  const modules = {
    fs: io,
    "node:fs": io,
    os: { homedir: () => "C:\\synthetic" },
    "node:os": { homedir: () => "C:\\synthetic" },
    path,
    "node:path": path,
    "./incrementalJsonlReader": { IncrementalJsonlReader: Reader },
    "./debugLogger": { debug() {}, warn() {}, info() {} },
    "./helperReadbackSettings": { isHelperReadbackEnabled: () => false },
    "./codexActivity": { codexActivity: activity },
    "./claudeActivity": { claudeActivity: activity },
  };
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(
      path.join(
        __dirname,
        `../../src/helpers/${kind === "codex" ? "codexReadbackWatcher" : "claudeActivityWatcher"}.js`
      ),
      "utf8"
    ),
    {
      module,
      require: (name) => modules[name] || {},
      process: { platform: "win32" },
      setTimeout(callback, delay) {
        const timer = { at: now + delay, callback, unref() {} };
        timers.add(timer);
        return timer;
      },
      clearTimeout(timer) {
        timers.delete(timer);
      },
    }
  );
  const watcher = module.exports;
  const root =
    kind === "codex"
      ? path.join("C:\\synthetic", ".codex", "sessions")
      : path.resolve("C:\\synthetic", ".claude", "projects");
  const relative = `project/${"11111111-1111-1111-1111-111111111111"}.jsonl`;
  const file = path.join(root, relative);
  return {
    watcher,
    watchers,
    reads,
    timers,
    relative,
    file,
    exists: (value) => {
      exists = value;
    },
    failWatch: (value) => {
      failWatch = value;
    },
    tick(ms) {
      const end = now + ms;
      while (true) {
        const next = [...timers].filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.delete(next);
        now = next.at;
        next.callback();
      }
      now = end;
    },
  };
}

for (const kind of ["codex", "claude"]) {
  test(`${kind} retries a missing sessions directory and stops retrying after stop`, () => {
    const f = fixture(kind);
    f.exists(false);
    f.watcher.start();
    f.tick(5000);
    assert.equal(f.watchers.length, 0);
    f.exists(true);
    f.tick(10000);
    assert.equal(f.watchers.length, 1);
    f.watcher.stop();
    assert.equal(f.timers.size, 0);
    f.tick(120000);
    assert.equal(f.watchers.length, 1);
  });

  test(`${kind} retries a thrown watch open and cancels a pending retry on stop`, () => {
    const f = fixture(kind);
    f.failWatch(true);
    f.watcher.start();
    f.failWatch(false);
    f.tick(5000);
    assert.equal(f.watchers.length, 1);
    f.watchers[0].emit("error", new Error("watch overflow"));
    f.watcher.stop();
    f.tick(120000);
    assert.equal(f.watchers.length, 1);
    assert.equal(f.timers.size, 0);
  });

  test(`${kind} recovers with retained cursors and ignores callbacks from the dead watcher`, () => {
    const f = fixture(kind);
    f.watcher.start();
    const state = { offset: 42 };
    f.watcher.reader.files.set(f.file, state);
    const old = f.watchers[0];
    old.emit("error", new Error("temporary failure"));
    assert.equal(old.closed, true);
    assert.equal(f.watcher.reader.files.get(f.file), state);
    f.tick(5150);
    assert.equal(f.watchers.length, 2);
    assert.deepEqual(f.reads, [f.file]);
    old.callback("change", f.relative);
    old.emit("error", new Error("late duplicate error"));
    f.tick(60000);
    assert.equal(f.watchers.length, 2);
    assert.equal(f.watchers[1].closed, false);
    assert.deepEqual(f.reads, [f.file]);
    f.watcher.stop();
  });

  test(`${kind} null filename rechecks only retained files and stop cancels pending reads`, () => {
    const f = fixture(kind);
    f.watcher.start();
    f.watcher.reader.files.set(f.file, { offset: 42 });
    f.watchers[0].callback("change", null);
    f.tick(150);
    assert.deepEqual(f.reads, [f.file]);
    f.watchers[0].callback("change", f.relative);
    f.watcher.stop();
    f.watchers[0].callback("change", f.relative);
    f.tick(10000);
    assert.deepEqual(f.reads, [f.file]);
    assert.equal(f.timers.size, 0);
  });
}
