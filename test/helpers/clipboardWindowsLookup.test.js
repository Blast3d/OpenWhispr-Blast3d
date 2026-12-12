const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const HELPER = "C:\\openwhispr\\resources\\bin\\windows-fast-paste.exe";
const LOOKUP_CAPABLE =
  "paste-v1 selection-copy-v1 target-identity-v1 focus-restore-v1 window-lookup-v1\n";
const LOOKUP_UNAWARE = "paste-v1 selection-copy-v1 target-identity-v1 focus-restore-v1\n";

// A child_process.spawn stand-in. `respond(command, args)` describes each
// child: its stdout, exit code, a delay before it closes, or `hang` for a
// process that never answers.
function scriptedSpawn(respond, calls = []) {
  return (command, args) => {
    calls.push({ command, args });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.kill = () => {
      child.killed = true;
    };
    const reply = respond(command, args) || {};
    if (reply.hang) return child;
    const close = () => {
      if (reply.stdout) child.stdout.emit("data", Buffer.from(reply.stdout));
      child.emit("close", reply.code ?? 0);
    };
    if (reply.afterMs) setTimeout(close, reply.afterMs);
    else process.nextTick(close);
    return child;
  };
}

function createManager(spawn, { helper = HELPER, warnings = [] } = {}) {
  const modulePath = require.resolve("../../src/helpers/clipboard");
  delete require.cache[modulePath];
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return {};
    if (request === "child_process") return { ...childProcess, spawn };
    if (request === "./debugLogger") {
      const quiet = () => {};
      return {
        debug: quiet,
        info: quiet,
        error: quiet,
        log: quiet,
        warn: (message, meta) => warnings.push({ message, meta }),
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let ClipboardManager;
  try {
    ClipboardManager = require(modulePath);
  } finally {
    Module._load = originalLoad;
  }
  const manager = Object.create(ClipboardManager.prototype);
  manager.safeLog = () => {};
  manager.resolveWindowsFastPasteBinary = () => helper;
  return manager;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const isHelper = (call) => call.command === HELPER;
const isPowerShell = (call) => call.command === "powershell.exe";

test("each submit reads both executable and ancestry from one fresh window snapshot", { skip: process.platform !== "win32" }, async (t) => {
  const old = process.env.OPENWHISPR_AUTO_SUBMIT_VSCODE;
  process.env.OPENWHISPR_AUTO_SUBMIT_VSCODE = "true";
  t.after(() => {
    if (old === undefined) delete process.env.OPENWHISPR_AUTO_SUBMIT_VSCODE;
    else process.env.OPENWHISPR_AUTO_SUBMIT_VSCODE = old;
  });
  const calls = [];
  const manager = createManager(scriptedSpawn((_, args) => {
    if (args[0] === "--capabilities") return { stdout: LOOKUP_CAPABLE };
    assert.deepEqual(args, ["--window-info", "a001"]);
    return { stdout: "EXE_NAME Code.exe\nANCESTOR_EXES explorer.exe\n" };
  }, calls));
  for (let count = 1; count <= 2; count++) {
    const info = await manager._shouldAutoSubmitWindowsTarget("A001");
    assert.equal(info.exeName, "Code.exe");
    assert.deepEqual(info.ancestorExes, ["explorer.exe"]);
    assert.equal(calls.filter(c => c.args[0] === "--window-info").length, count);
  }
});

test("the native helper answers a window lookup, foreground first, without PowerShell", async () => {
  const calls = [];
  const manager = createManager(
    scriptedSpawn((command, args) => {
      if (command !== HELPER)
        return assert.fail("a lookup-capable helper must not fall back to PowerShell");
      if (args[0] === "--capabilities") return { stdout: LOOKUP_CAPABLE };
      assert.deepEqual(args, ["--find-windows", "code.exe,code - insiders.exe"]);
      return { stdout: "WINDOW 131C4\r\nWINDOW 20A\r\nnot a window line\r\nWINDOW zz\r\n" };
    }, calls)
  );

  assert.deepEqual(
    await manager._findWindowsTargetWindowsByExe(["code.exe", "code - insiders.exe"]),
    ["131C4", "20A"]
  );
  await manager._findWindowsTargetWindowsByExe(["code.exe", "code - insiders.exe"]);
  assert.equal(
    calls.filter((call) => call.args[0] === "--capabilities").length,
    1,
    "the helper's capabilities are asked for once, not on every paste"
  );
});

test("a helper without window lookup falls back to PowerShell and is not asked again", async () => {
  const calls = [];
  const manager = createManager(
    scriptedSpawn((command, args) => {
      if (command === HELPER) {
        assert.deepEqual(args, ["--capabilities"], "an unaware helper must never be sent a lookup");
        return { stdout: LOOKUP_UNAWARE };
      }
      return { stdout: "A001\r\nB002\r\n" };
    }, calls)
  );

  assert.deepEqual(await manager._findWindowsTargetWindowsByExe(["code.exe"]), ["A001", "B002"]);
  assert.deepEqual(await manager._findWindowsTargetWindowsByExe(["code.exe"]), ["A001", "B002"]);
  assert.equal(calls.filter(isHelper).length, 1);
  assert.equal(calls.filter(isPowerShell).length, 2);
});

test("a helper that fails mid-lookup falls back to PowerShell for that lookup", async () => {
  const calls = [];
  const warnings = [];
  const manager = createManager(
    scriptedSpawn((command, args) => {
      if (command !== HELPER) return { stdout: "C003\r\n" };
      return args[0] === "--capabilities" ? { stdout: LOOKUP_CAPABLE } : { code: 1 };
    }, calls),
    { warnings }
  );

  assert.deepEqual(await manager._findWindowsTargetWindowsByExe(["code.exe"]), ["C003"]);
  assert.equal(calls.filter(isPowerShell).length, 1);
  assert.equal(warnings.length, 1, "the failed helper lookup is written to the log");
});

test("no helper at all goes straight to PowerShell", async () => {
  const calls = [];
  const manager = createManager(
    scriptedSpawn(() => ({ stdout: "A001\r\n" }), calls),
    { helper: null }
  );

  assert.deepEqual(await manager._findWindowsTargetWindowsByExe(["notepad.exe"]), ["A001"]);
  assert.deepEqual(
    calls.map((call) => call.command),
    ["powershell.exe"]
  );
  assert.deepEqual(
    await manager._findWindowsTargetWindowsByExe([]),
    [],
    "no targets, nothing to run"
  );
  assert.equal(calls.length, 1);
});

test("the PowerShell lookup asks for the target processes by name instead of walking every process", async () => {
  const calls = [];
  const manager = createManager(
    scriptedSpawn(() => ({ stdout: "" }), calls),
    { helper: null }
  );
  await manager._findWindowsTargetWindowsByExe(["code.exe", "code - insiders.exe"]);
  const script = calls[0].args.at(-1);

  assert.match(script, /Get-Process -Name \$targetNames/);
  assert.doesNotMatch(
    script,
    /foreach \(\$proc in Get-Process\)/,
    "reading the path of every running process is what took over a second"
  );
  assert.match(script, /'code\.exe,code - insiders\.exe'/);
});

test("a PowerShell lookup slower than a second still counts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const manager = createManager(
    scriptedSpawn(() => ({ stdout: "131C4\r\n", afterMs: 1500 })),
    { helper: null }
  );

  const lookup = manager._findWindowsTargetWindowsByExe(["code.exe"]);
  await settle();
  t.mock.timers.tick(1500);
  assert.deepEqual(
    await lookup,
    ["131C4"],
    "1.2 s was normal on a busy desktop and used to be discarded"
  );
});

test("a PowerShell lookup that never answers ends empty and is written to the log", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const warnings = [];
  const manager = createManager(
    scriptedSpawn(() => ({ hang: true })),
    { helper: null, warnings }
  );

  const lookup = manager._findWindowsTargetWindowsByExe(["code.exe"]);
  await settle();
  t.mock.timers.tick(60000);
  assert.deepEqual(await lookup, []);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].meta.outcome, "timeout");
  assert.equal(warnings[0].meta.lookup, "find-windows");
});

test("window identity comes from the native helper in one call each, and is validated first", async () => {
  const calls = [];
  const manager = createManager(
    scriptedSpawn((command, args) => {
      if (command !== HELPER)
        return assert.fail("a lookup-capable helper must not fall back to PowerShell");
      if (args[0] === "--capabilities") return { stdout: LOOKUP_CAPABLE };
      assert.deepEqual(args, ["--window-info", "131c4"]);
      return { stdout: "EXE_NAME Code.exe\r\nANCESTOR_EXES Code.exe,explorer.exe\r\n" };
    }, calls)
  );

  assert.equal(await manager._getWindowsTargetExeName("0x000131C4"), "Code.exe");
  assert.deepEqual(await manager._getWindowsTargetAncestorExeNames("0x000131C4"), [
    "Code.exe",
    "explorer.exe",
  ]);
});

test("a window the helper cannot identify reads as unknown, like the PowerShell probe", async () => {
  const manager = createManager(
    scriptedSpawn((_command, args) =>
      args[0] === "--capabilities" ? { stdout: LOOKUP_CAPABLE } : { stdout: "ANCESTOR_EXES \r\n" }
    )
  );

  assert.equal(await manager._getWindowsTargetExeName("131C4"), "");
  assert.deepEqual(await manager._getWindowsTargetAncestorExeNames("131C4"), []);
});

test("window identity falls back to PowerShell with room to finish", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const manager = createManager(
    scriptedSpawn((_command, args) => {
      const script = args.at(-1);
      return /ParentProcessId/.test(script)
        ? { stdout: "Code.exe,explorer.exe\r\n", afterMs: 1200 }
        : { stdout: "Code.exe\r\n", afterMs: 900 };
    }, calls),
    { helper: null }
  );

  const exeName = manager._getWindowsTargetExeName("131C4");
  await settle();
  t.mock.timers.tick(900);
  assert.equal(await exeName, "Code.exe", "the old 750 ms limit dropped this");

  const ancestors = manager._getWindowsTargetAncestorExeNames("131C4");
  await settle();
  t.mock.timers.tick(1200);
  assert.deepEqual(await ancestors, ["Code.exe", "explorer.exe"], "the old 1 s limit dropped this");
  assert.deepEqual(
    calls.map((call) => call.command),
    ["powershell.exe", "powershell.exe"]
  );
});

// The real helper and the real PowerShell fallback, against this desktop. They
// must agree, because either may be the one that routes a paste.
const builtHelper = path.join(__dirname, "..", "..", "resources", "bin", "windows-fast-paste.exe");
const runHelper = (...args) =>
  childProcess.spawnSync(builtHelper, args, { encoding: "utf8", windowsHide: true });
const helperHasLookup =
  process.platform === "win32" &&
  fs.existsSync(builtHelper) &&
  runHelper("--capabilities").stdout.split(/\s+/).includes("window-lookup-v1");

test(
  "the built helper lists windows and identifies them like its own --detect-only",
  {
    skip: !helperHasLookup && "needs a locally built windows-fast-paste.exe with window-lookup-v1",
  },
  () => {
    const none = runHelper("--find-windows", "no-such-openwhispr-target.exe");
    assert.equal(none.status, 0);
    assert.equal(none.stdout.trim(), "", "an app that is not running has no windows");

    const detected = runHelper("--detect-only");
    const target = detected.stdout.match(/^TARGET (\S+)$/m)?.[1];
    const exeName = detected.stdout.match(/^EXE_NAME (.+)$/m)?.[1]?.trim();
    if (detected.status !== 0 || !target || !exeName) return; // no foreground window on this desktop

    const info = runHelper("--window-info", target.replace(/^0x/i, ""));
    assert.equal(info.status, 0);
    assert.equal(
      info.stdout
        .match(/^EXE_NAME (.+)$/m)?.[1]
        ?.trim()
        .toLowerCase(),
      exeName.toLowerCase()
    );
    const ancestors =
      info.stdout
        .match(/^ANCESTOR_EXES (.*)$/m)?.[1]
        ?.trim()
        .split(",") ?? [];
    assert.equal(
      ancestors[0]?.toLowerCase(),
      exeName.toLowerCase(),
      "the window's own process leads its ancestry"
    );

    const listed = runHelper(
      "--find-windows",
      `no-such-openwhispr-target.exe, ${exeName.toUpperCase()}`
    );
    assert.equal(listed.status, 0);
    const lines = listed.stdout.trim().split(/\r?\n/).filter(Boolean);
    for (const line of lines) assert.match(line, /^WINDOW [0-9A-F]{1,16}$/);
    const handles = lines.map((line) => BigInt(`0x${line.slice(7)}`));
    const foreground = BigInt(`0x${target.replace(/^0x/i, "")}`);
    if (handles.includes(foreground))
      assert.equal(handles[0], foreground, "the foreground window is listed first");
  }
);

test(
  "the PowerShell fallback finds the same windows as the built helper",
  {
    skip: !helperHasLookup && "needs a locally built windows-fast-paste.exe with window-lookup-v1",
  },
  async () => {
    const detected = runHelper("--detect-only");
    const exeName = detected.stdout.match(/^EXE_NAME (.+)$/m)?.[1]?.trim();
    if (detected.status !== 0 || !exeName) return; // no foreground window on this desktop

    const calls = [];
    const manager = createManager(
      scriptedSpawn(() => ({ stdout: "" }), calls),
      { helper: null }
    );
    await manager._findWindowsTargetWindowsByExe([exeName.toLowerCase()]);
    const fallback = childProcess.spawnSync("powershell.exe", calls[0].args, {
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(fallback.status, 0, fallback.stderr);

    const asHandles = (text, prefix = "") =>
      text
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => BigInt(`0x${line.slice(prefix.length)}`).toString(16));
    const native = runHelper("--find-windows", exeName);
    // Windows can open or close between the two snapshots; otherwise the same
    // app's set should match.
    assert.deepEqual(asHandles(fallback.stdout).sort(), asHandles(native.stdout, "WINDOW ").sort());
  }
);
