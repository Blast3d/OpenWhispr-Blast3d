const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { getUnseenDiscordMessages } = require("../../src/helpers/responseReadback");

const flush = () => new Promise((resolve) => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function harness() {
  const timers = new Map();
  const events = [];
  const captures = [];
  let timerId = 0;
  let alias = "contact-a";
  const mocks = {
    "./debugLogger": { debug() {}, info() {}, warn() {} },
    "./windowBroadcast": {
      broadcastToWindows: (event, payload) => events.push({ event, ...payload }),
    },
    "./speechTextSanitizer": { humanizeHandle: (text) => text },
    "./responseReadback": {
      getUnseenDiscordMessages,
      truncateForSpeech: (text) => text,
      getConfiguredDiscordReadbackContact: () => ({
        success: true,
        contact: { alias },
        expectedAuthors: [alias],
      }),
      captureDiscordContactMessages: (options) => {
        const capture = { ...deferred(), options };
        captures.push(capture);
        return capture.promise;
      },
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../../src/helpers/discordReadbackWatcher.js"), "utf8"),
    {
      module,
      require: (id) => {
        assert.ok(mocks[id], id);
        return mocks[id];
      },
      setTimeout: (fn) => {
        timers.set(++timerId, fn);
        return timerId;
      },
      clearTimeout: (id) => timers.delete(id),
    }
  );
  return {
    watcher: module.exports,
    timers,
    events,
    captures,
    manager: { resolveWindowsConfiguredAutoSubmitTargetWindow: async () => 123 },
    setAlias(value) {
      alias = value;
    },
    async poll() {
      assert.equal(timers.size, 1);
      const [id, fn] = [...timers][0];
      timers.delete(id);
      fn();
      await flush();
    },
  };
}
async function startWatcher(h, messages = []) {
  const starting = h.watcher.start({ clipboardManager: h.manager });
  await flush();
  h.captures.at(-1).resolve({ success: true, messages });
  assert.equal((await starting).success, true);
}

test("stop cancels a Discord start still resolving its window", async () => {
  const h = harness();
  const window = deferred();
  h.manager.resolveWindowsConfiguredAutoSubmitTargetWindow = () => window.promise;
  const starting = h.watcher.start({ clipboardManager: h.manager });
  h.watcher.stop();
  window.resolve(123);
  await flush();
  // Settle any baseline created by the old implementation before asserting.
  h.captures[0]?.resolve({ success: true, messages: [] });
  assert.equal((await starting).success, false);
  assert.equal(h.captures.length, 0);
  assert.equal(h.timers.size, 0);
});

test("stop cancels a pending Discord baseline capture", async () => {
  const h = harness();
  const starting = h.watcher.start({ clipboardManager: h.manager });
  await flush();
  h.watcher.stop();
  h.captures[0].resolve({ success: true, messages: [] });
  assert.equal((await starting).success, false);
  assert.equal(h.timers.size, 0);
});

test("a capture finishing after stop cannot broadcast or restart polling", async () => {
  const h = harness();
  await startWatcher(h);
  await h.poll();
  h.watcher.stop();
  h.captures[1].resolve({ success: true, messages: [{ key: "new", author: "A", text: "Late" }] });
  await flush();
  assert.deepEqual(h.events, []);
  assert.equal(h.timers.size, 0);
});

test("an older contact startup cannot replace the newer contact watcher", async () => {
  const h = harness();
  const older = h.watcher.start({ clipboardManager: h.manager });
  await flush();
  h.setAlias("contact-b");
  await startWatcher(h);
  h.captures[0].resolve({ success: true, messages: [] });
  assert.equal((await older).success, false);
  await h.poll();
  assert.deepEqual(Array.from(h.captures.at(-1).options.expectedAuthors), ["contact-b"]);
});

test("Discord baselines history and emits every new message once", async () => {
  const h = harness();
  const old = { key: "old", author: "A", text: "History" };
  const fresh = [
    { key: "1", author: "A", text: "First" },
    { key: "2", author: "A", text: "Second" },
  ];
  await startWatcher(h, [old]);
  await h.poll();
  h.captures.at(-1).resolve({ success: true, messages: [old, ...fresh] });
  await flush();
  assert.deepEqual(
    h.events.map((event) => event.text),
    ["A says: First", "A says: Second"]
  );
  await h.poll();
  h.captures.at(-1).resolve({ success: true, messages: [old, ...fresh] });
  await flush();
  assert.equal(h.events.length, 2);
  h.watcher.stop();
});

test("a failed baseline leaves no polling watcher", async () => {
  const h = harness();
  const starting = h.watcher.start({ clipboardManager: h.manager });
  await flush();
  h.captures[0].resolve({ success: false, error: "capture-failed" });
  assert.equal((await starting).success, false);
  assert.equal(h.timers.size, 0);
});

test("a rejected baseline returns an error instead of an unhandled rejection", async () => {
  const h = harness();
  const starting = h.watcher.start({ clipboardManager: h.manager });
  await flush();
  h.captures[0].reject(new Error("capture failed"));
  assert.equal((await starting).success, false);
  assert.equal(h.timers.size, 0);
});
