const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { EventEmitter } = require("node:events");

const filename = path.resolve(__dirname, "../../src/helpers/cliBridge.js");
const sourceRequire = createRequire(filename);
const bridgeModule = { exports: {} };
vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
  module: bridgeModule,
  exports: bridgeModule.exports,
  require(name) {
    if (name === "./debugLogger") return { error() {}, info() {}, debug() {} };
    if (name === "./windowBroadcast") return { broadcastToWindows() {} };
    if (
      ["./codexReadbackWatcher", "./cursorReadbackWatcher", "./claudeActivityWatcher", "./antigravityActivityWatcher", "./grokActivityWatcher"].includes(
        name
      )
    )
      return { start() {}, stop() {} };
    if (name === "./responseReadback") return { truncateForSpeech: (text) => text };
    if (name === "../utils/serverUtils") return {};
    return sourceRequire(name);
  },
  Buffer,
  URL,
  setImmediate,
});
const CliBridge = bridgeModule.exports;

function requestFixture({ authorization = "Bearer fixture-token", method = "POST" } = {}) {
  const bridge = new CliBridge({ databaseManager: {} });
  bridge.token = "fixture-token";
  bridge.port = 8200;
  let received = null;
  bridge.routes = [{ method, match: () => ({}), handler: ({ body }) => (received = body) }];
  const req = new EventEmitter();
  Object.assign(req, {
    socket: { remoteAddress: "127.0.0.1" },
    headers: { authorization },
    method,
    url: "/fixture",
    destroy() {
      this.destroyed = true;
    },
  });
  const res = {
    writeHead(status) {
      this.statusCode = status;
    },
    end(body) {
      this.body = JSON.parse(body);
    },
  };
  return { bridge, req, res, received: () => received };
}

test("local API preserves Unicode at every request chunk boundary", async () => {
  const text = "Café — 日本語 🎙️";
  const bytes = Buffer.from(JSON.stringify({ text }));
  for (let split = 1; split < bytes.length; split++) {
    const { bridge, req, res, received } = requestFixture();
    const handled = bridge._handleRequest(req, res);
    req.emit("data", bytes.subarray(0, split));
    req.emit("data", bytes.subarray(split));
    req.emit("end");
    await handled;
    assert.equal(res.statusCode, 200);
    assert.equal(received().text, text, `split at byte ${split}`);
  }
});

test("local API enforces its one-MiB limit by UTF-8 bytes", async () => {
  const { bridge, req, res, received } = requestFixture();
  const handled = bridge._handleRequest(req, res);
  const bytes = Buffer.from(JSON.stringify({ text: "é".repeat(550000) }));
  req.emit("data", bytes);
  req.emit("end");
  await handled;
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error.message, /too large/);
  assert.equal(received(), null);
  assert.equal(req.destroyed, true);
});

test("malformed non-ASCII authorization is rejected without throwing", async () => {
  const { bridge, req, res, received } = requestFixture({
    authorization: "Bearer fixturé-token",
    method: "GET",
  });
  await bridge._handleRequest(req, res);
  assert.equal(res.statusCode, 401);
  assert.equal(received(), null);
});

test("an aborted request settles without invoking its mutation", async () => {
  const { bridge, req, res, received } = requestFixture();
  const handled = bridge._handleRequest(req, res);
  req.emit("data", Buffer.from('{"text":"unfinished'));
  req.emit("aborted");
  const completed = await Promise.race([
    handled.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 100)),
  ]);
  assert.equal(completed, true);
  assert.equal(res.statusCode, 400);
  assert.equal(received(), null);
});

test("invalid JSON is rejected and an empty body remains valid", async () => {
  for (const [body, status] of [
    ["{", 400],
    ["", 200],
  ]) {
    const { bridge, req, res } = requestFixture();
    const handled = bridge._handleRequest(req, res);
    req.emit("data", Buffer.from(body));
    req.emit("end");
    await handled;
    assert.equal(res.statusCode, status);
  }
});

test("same-ID call retry route requires loopback authentication and passes only the explicit request", async () => {
  for (const authorized of [false, true]) {
    const f = requestFixture({
      authorization: authorized ? "Bearer fixture-token" : "Bearer wrong",
    });
    const retries = [];
    f.bridge.ipcHandlers.completionNotifications = {
      retryCall: (body) => {
        retries.push(body);
        return { accepted: true, status: "pending", callRetryCount: 1 };
      },
    };
    f.bridge.routes = f.bridge._buildRouteTable();
    f.req.url = "/v1/completion-notifications/retry-call";
    const handled = f.bridge._handleRequest(f.req, f.res);
    f.req.emit("data", Buffer.from(JSON.stringify({ id: "project:retry:final" })));
    f.req.emit("end");
    await handled;
    assert.equal(f.res.statusCode, authorized ? 202 : 401);
    assert.equal(retries.length, authorized ? 1 : 0);
    if (authorized) assert.equal(retries[0].id, "project:retry:final");
  }
});
