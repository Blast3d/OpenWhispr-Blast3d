const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { RelayDesktopTarget } = require("../../src/helpers/relayDesktopTarget");

async function nativeHelperPath(helperDirectory, resourcesPath) {
  const source = fs.readFileSync(require.resolve("../../src/helpers/relayDesktopTarget"), "utf8");
  let requestedPath;
  const fakeSpawn = (_command, args) => {
    requestedPath = args.at(-1);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = new EventEmitter();
    child.kill = () => {};
    child.stdin.end = () =>
      queueMicrotask(() => {
        child.stdout.emit("data", Buffer.from('{"status":"blocked","effect":"none"}'));
        child.emit("close", 0);
      });
    return child;
  };
  const nativeModule = { exports: {} };
  vm.runInNewContext(source, {
    require: (name) => (name === "node:child_process" ? { spawn: fakeSpawn } : require(name)),
    module: nativeModule,
    __dirname: helperDirectory,
    process: { resourcesPath, platform: "win32" },
    setTimeout,
    clearTimeout,
    structuredClone,
  });
  await nativeModule.exports.runDesktop({ action: "bind", expectedName: "Cogo" });
  return requestedPath;
}

test("development delivery executes the adjacent external helper included by the builder", async () => {
  const directory = path.resolve(__dirname, "../../src/helpers");
  const requested = await nativeHelperPath(directory, undefined);
  assert.equal(requested, path.join(directory, "windows-relay-desktop.ps1"));
  assert.ok(fs.statSync(requested).isFile());
  const config = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "../../electron-builder.json"), "utf8")
  );
  assert.ok(config.files.includes("src/helpers/**/*"));
  assert.ok(config.asarUnpack.includes("src/helpers/windows-relay-desktop.ps1"));
});

test("packaged delivery executes the unpacked external helper rather than an ASAR path", async () => {
  const resourcesPath = path.resolve("packaged-fixture", "resources");
  const directory = path.join(resourcesPath, "app.asar", "src", "helpers");
  const requested = await nativeHelperPath(directory, resourcesPath);
  assert.equal(
    requested,
    path.join(resourcesPath, "app.asar.unpacked", "src", "helpers", "windows-relay-desktop.ps1")
  );
});

test("similarly named source directories cannot be mistaken for this app's ASAR helper directory", async () => {
  const resourcesPath = path.resolve("packaged-fixture", "resources");
  const directory = path.join(resourcesPath, "app.asar-backup", "src", "helpers");
  const requested = await nativeHelperPath(directory, resourcesPath);
  assert.equal(requested, path.join(directory, "windows-relay-desktop.ps1"));
});

const binding = {
  name: "Relay",
  pid: 123,
  hwnd: "a001",
  startedAt: "2026-10-03T04:33:19Z",
  documentId: "42,1",
  composerId: "42,2",
  sendId: "42,3",
};
const submitted = { status: "submitted", uiEchoObserved: true, composerCleared: true };
function fixture(t, result = submitted, name = "Relay") {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "relay-desktop-test-"));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const statePath = path.join(directory, "receipts.json");
  const calls = [];
  const run = async (request) => {
    calls.push(request);
    if (request.action === "bind")
      return {
        status: "bound",
        binding: { ...binding, name },
        identityLevel: "active-relay-view",
        cloudThreadIdVerified: false,
      };
    if (result instanceof Error) throw result;
    return result;
  };
  return {
    target: new RelayDesktopTarget({ statePath, run, platform: "win32" }),
    calls,
    run,
    statePath,
  };
}

test("requires explicit binding and rejects unavailable or wrong ChatGPT identity", async (t) => {
  const { target, calls } = fixture(t);
  await assert.rejects(target.submit("Synthetic message", "request-unbound"), /select Cogo again/);
  assert.equal(calls.length, 0);
  for (const name of ["Other agent", "Cogo project", "cogo"]) {
    target.run = async () => ({ status: "bound", binding: { ...binding, name } });
    await assert.rejects(target.bind(), /Open Cogo/);
  }
  assert.equal(target.binding, null);
  target.platform = "linux";
  await assert.rejects(target.bind(), /requires Windows/);
});

test("current Cogo and legacy Relay keep the exact bound name through delivery", async (t) => {
  for (const name of ["Cogo", "Relay"]) {
    const { target, calls } = fixture(t, submitted, name);
    const bound = await target.bind();
    assert.deepEqual(calls[0], { action: "bind", expectedName: "Cogo" });
    assert.equal(bound.binding.name, name);
    assert.equal(bound.identityLevel, "active-relay-view");
    assert.equal(bound.cloudThreadIdVerified, false);
    assert.match(target.statusPhrase(), new RegExp(name + " desktop chat"));
    const result = await target.submit("Synthetic alias test", "request-bound-alias");
    assert.deepEqual(calls.at(-1).binding, { ...binding, name });
    assert.equal(result.directTarget, "relay-desktop");
    assert.match(result.message, new RegExp(name + " chat UI"));
  }
});

test("rebinding the renamed view cannot reuse a previous delivery ID", async (t) => {
  const { target, calls, run } = fixture(t);
  await target.bind();
  await target.submit("Synthetic exact target", "request-legacy-name");
  target.run = async (request) =>
    request.action === "bind"
      ? { status: "bound", binding: { ...binding, name: "Cogo" } }
      : run(request);
  await target.bind();
  await assert.rejects(
    target.submit("Synthetic exact target", "request-legacy-name"),
    /different chat binding/
  );
  assert.equal(calls.filter((request) => request.action === "deliver").length, 1);
});

test("verified UI submission explicitly leaves cloud receipt unconfirmed and stores no text", async (t) => {
  const { target, calls, statePath } = fixture(t);
  await target.bind();
  const result = await target.submit("Synthetic café connectivity text", "request-one");
  assert.equal(result.success, true);
  assert.equal(result.deliveryState, "submitted");
  assert.equal(result.cloudReceipt, false);
  assert.match(result.message, /cloud receipt is unconfirmed/);
  assert.equal(calls.filter((x) => x.action === "deliver").length, 1);
  const journal = fs.readFileSync(statePath, "utf8");
  assert.ok(!journal.includes("connectivity text"));
  const repeated = await target.submit("Synthetic café connectivity text", "request-one");
  assert.equal(repeated.deliveryState, "submitted");
  assert.equal(calls.filter((x) => x.action === "deliver").length, 1);
  await assert.rejects(target.submit("Different text", "request-one"), /different text/);
  await assert.rejects(
    target.submit("Synthetic café connectivity text", "request-one", { send: false }),
    /different text/
  );
});

test("concurrent duplicate IDs share one operation and reject conflicting content before the queue runs", async (t) => {
  const { target, calls } = fixture(t);
  await target.bind();
  const first = target.submit("Synthetic same message", "request-concurrent");
  const same = target.submit("Synthetic same message", "request-concurrent");
  assert.equal(first, same);
  await assert.rejects(
    target.submit("Conflicting message", "request-concurrent"),
    /different operation|different text/
  );
  await first;
  assert.equal(calls.filter((x) => x.action === "deliver").length, 1);
});

test("serializes separate dictations so two writers cannot modify the same composer at once", async (t) => {
  const { target } = fixture(t);
  await target.bind();
  let active = 0;
  let maximum = 0;
  target.run = async () => {
    active++;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
    return submitted;
  };
  await Promise.all([
    target.submit("One", "request-separate-1"),
    target.submit("Two", "request-separate-2"),
  ]);
  assert.equal(maximum, 1);
});

test("lost receipt is uncertain and cannot resend after restart", async (t) => {
  const { target, calls, statePath, run } = fixture(t, new Error("lost response"));
  await target.bind();
  assert.equal(
    (await target.submit("Synthetic lost response", "request-lost")).deliveryState,
    "uncertain"
  );
  const restarted = new RelayDesktopTarget({ statePath, run, platform: "win32" });
  await restarted.bind();
  assert.equal(
    (await restarted.submit("Synthetic lost response", "request-lost")).deliveryState,
    "uncertain"
  );
  assert.equal(calls.filter((x) => x.action === "deliver").length, 1);
});

test("crash with durable started intent never resends", async (t) => {
  const { target, calls, statePath, run } = fixture(t);
  await target.bind();
  await target.submit("Synthetic crash intent", "request-crash");
  const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
  saved.entries["request-crash"].status = "started";
  fs.writeFileSync(statePath, JSON.stringify(saved));
  const restarted = new RelayDesktopTarget({ statePath, run, platform: "win32" });
  await restarted.bind();
  assert.equal(
    (await restarted.submit("Synthetic crash intent", "request-crash")).deliveryState,
    "uncertain"
  );
  assert.equal(calls.filter((x) => x.action === "deliver").length, 1);
});

for (const [name, response] of [
  ["missing echo", { status: "submitted", composerCleared: true }],
  ["uncleared composer", { status: "submitted", uiEchoObserved: true }],
  ["claimed delivery without proof", { status: "delivered", cloudReceipt: true }],
  ["unverified draft", { status: "draft" }],
  ["blocked result after a possible effect", { status: "blocked", effect: "possible" }],
]) {
  test(`${name} remains uncertain without retry`, async (t) => {
    const { target, calls } = fixture(t, response);
    await target.bind();
    const result = await target.submit("Synthetic incomplete receipt", "request-incomplete");
    assert.equal(result.success, false);
    assert.equal(result.deliveryState, "uncertain");
    assert.equal(result.cloudReceipt, false);
    await target.submit("Synthetic incomplete receipt", "request-incomplete");
    assert.equal(calls.filter((x) => x.action === "deliver").length, 1);
  });
}

test("known pre-input block allows an explicit retry with the same ID", async (t) => {
  const { target, calls } = fixture(t, { status: "blocked", effect: "none" });
  await target.bind();
  assert.equal(
    (await target.submit("Synthetic blocked send", "request-blocked")).deliveryState,
    "blocked"
  );
  assert.equal(
    (await target.submit("Synthetic blocked send", "request-blocked")).deliveryState,
    "blocked"
  );
  assert.equal(calls.filter((x) => x.action === "deliver").length, 2);
});

test("send disabled produces an unsent draft and cannot auto-escalate it to Send", async (t) => {
  const { target, calls } = fixture(t, { status: "draft", draftVerified: true });
  await target.bind();
  const result = await target.submit("Synthetic draft", "request-draft", { send: false });
  assert.equal(result.deliveryState, "draft");
  assert.equal(calls.at(-1).send, false);
  assert.match(result.message, /not been sent/);
  await assert.rejects(
    target.submit("Synthetic draft", "request-draft", { send: true }),
    /different text/
  );
});

test("a selection change cancels queued work before input", async (t) => {
  const { target, calls } = fixture(t);
  await target.bind();
  const queued = target.submit("Synthetic canceled message", "request-cancel");
  target.clear();
  await assert.rejects(queued, /selection changed/i);
  assert.equal(calls.filter((x) => x.action === "deliver").length, 0);
});

test("an older asynchronous bind cannot replace a newer selection", async (t) => {
  const { target } = fixture(t);
  let resolve;
  target.run = () =>
    new Promise((r) => {
      resolve = r;
    });
  const bindingWork = target.bind();
  target.clear();
  resolve({ status: "bound", binding });
  await assert.rejects(bindingWork, /selection changed/);
  assert.equal(target.binding, null);
});

test("journal failure before effect aborts input; failure afterward remains uncertain", async (t) => {
  const { target, calls } = fixture(t);
  await target.bind();
  const persist = target.persist.bind(target);
  target.persist = () => {
    throw new Error("disk failed");
  };
  await assert.rejects(
    target.submit("Synthetic before failure", "request-before-failure"),
    /disk failed/
  );
  assert.equal(calls.filter((x) => x.action === "deliver").length, 0);
  target.persist = (id, entry) => {
    if (entry.status !== "started") throw new Error("disk failed");
    persist(id, entry);
  };
  assert.equal(
    (await target.submit("Synthetic after failure", "request-after-failure")).deliveryState,
    "uncertain"
  );
  await target.submit("Synthetic after failure", "request-after-failure");
  assert.equal(calls.filter((x) => x.action === "deliver").length, 1);
});

test("corrupt journal fails closed; special dictionary keys remain legitimate isolated request IDs", async (t) => {
  const { target, statePath, run } = fixture(t);
  await target.bind();
  await target.submit("Synthetic dictionary key", "__proto__");
  assert.equal(target.entries.__proto__.status, "submitted");
  fs.writeFileSync(statePath, "{broken");
  const corrupted = new RelayDesktopTarget({ statePath, run, platform: "win32" });
  await assert.rejects(corrupted.bind(), /history needs review/);
});
