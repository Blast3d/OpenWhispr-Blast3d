const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { EventEmitter } = require("node:events");

function harness(t, { throws = false } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const children = [];
  const scripts = [];
  const kills = [];
  const modulePath = require.resolve("../../src/helpers/clipboard");
  delete require.cache[modulePath];
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return {};
    if (parent?.filename === modulePath && request === "../utils/process") {
      return { killProcess: (child) => kills.push(child) };
    }
    if (parent?.filename === modulePath && request === "child_process") {
      return { spawn: (_command, args, options) => {
        assert.equal(options.windowsHide, true);
        scripts.push(args.at(-1));
        if (throws) throw new Error("synthetic spawn failure");
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        children.push(child);
        return child;
      } };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let ClipboardManager;
  try { ClipboardManager = require(modulePath); }
  finally { Module._load = originalLoad; }
  const manager = Object.create(ClipboardManager.prototype);
  manager.safeLog = () => {};
  manager.resolveWindowsChatInputBinary = () => null;
  t.after(() => delete require.cache[modulePath]);
  return { manager, scripts, children, kills };
}

const target = {
  targetWindow: "A001",
  targetMode: "vscode-codex-chat",
  composerRuntimeId: "42,-2,123",
};

test("Enter requires both successful exit and explicit completion receipt", async (t) => {
  const { manager, children, scripts } = harness(t);
  const done = manager._sendWindowsEnter(target);
  t.mock.timers.tick(260);
  const script = scripts[0];
  assert.ok(script.indexOf("FocusedElement") < script.indexOf("[KB]::keybd_event(0x0D"));
  assert.ok(script.indexOf("GetForegroundWindow() -ne $hwnd") < script.indexOf("[KB]::keybd_event(0x0D"));
  assert.match(script, /GetRuntimeId\(\).*42,-2,123/);
  children[0].stdout.emit("data", "ENTER_SENT\r\n");
  children[0].emit("close", 0);
  await done;
});

for (const [label, code, receipt] of [
  ["changed foreground", 2, ""],
  ["different composer", 3, ""],
  ["failed helper after output", 1, "ENTER_SENT"],
  ["missing completion receipt", 0, ""],
]) {
  test(`Enter fails closed on ${label}`, async (t) => {
    const { manager, children } = harness(t);
    const done = assert.rejects(manager._sendWindowsEnter(target), /Check it before sending again/);
    t.mock.timers.tick(260);
    children[0].stdout.emit("data", receipt);
    children[0].emit("close", code);
    await done;
  });
}

test("spawn errors and thrown spawns reject without retry", async (t) => {
  const { manager, children, scripts } = harness(t);
  const done = assert.rejects(manager._sendWindowsEnter(target), /Auto-send could not be confirmed/);
  t.mock.timers.tick(260);
  children[0].emit("error", new Error("synthetic"));
  children[0].emit("close", 0);
  await done;
  assert.equal(scripts.length, 1);
});

test("synchronous spawn failures are observed", async (t) => {
  const { manager } = harness(t, { throws: true });
  const done = assert.rejects(manager._sendWindowsEnter(target), /Auto-send could not be confirmed/);
  t.mock.timers.tick(260);
  await done;
});

test("timeout reports uncertain delivery and kills only its own helper", async (t) => {
  const { manager, children, kills } = harness(t);
  const done = assert.rejects(manager._sendWindowsEnter(target), /may already be in the composer/);
  t.mock.timers.tick(260);
  t.mock.timers.tick(3500);
  await done;
  assert.deepEqual(kills, [children[0]]);
});

test("compiled Enter keeps the 260 ms settle and ignores a late success after timeout", async (t) => {
  const { manager, scripts, children, kills } = harness(t);
  manager.resolveWindowsChatInputBinary = () => "compiled.exe";
  const done = assert.rejects(manager._sendWindowsEnter(target), /may already be in the composer/);
  t.mock.timers.tick(259);
  assert.equal(children.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(scripts, [target.composerRuntimeId]);
  t.mock.timers.tick(3500);
  children[0].stdout.emit("data", "ENTER_SENT");
  children[0].emit("close", 0);
  await done;
  assert.deepEqual(kills, [children[0]]);
  assert.equal(children.length, 1);
});

test("missing window or composer identity never starts a helper", async (t) => {
  const { manager, scripts } = harness(t);
  for (const info of [{}, { ...target, targetWindow: "not-hex" }, { ...target, composerRuntimeId: "" }]) {
    await assert.rejects(manager._sendWindowsEnter(info), /Auto-send could not be confirmed/);
  }
  t.mock.timers.tick(5000);
  assert.equal(scripts.length, 0);
});

test("composer identity survives alternate-window targeting", async (t) => {
  const { manager } = harness(t);
  manager._focusWindowsVsCodeChatComposer = async (hwnd) => ({ success: hwnd === "B002", runtimeId: "42,8,9" });
  manager._findWindowsTargetWindowsByExe = async () => ["A001", "B002"];
  const result = await manager._focusWindowsChatTarget({ ...target, allowedExes: ["code.exe"] });
  assert.equal(result.targetWindow, "B002");
  assert.equal(result.composerRuntimeId, "42,8,9");
});
