const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");

function createManager(spawn = childProcess.spawn) {
  const modulePath = require.resolve("../../src/helpers/clipboard");
  delete require.cache[modulePath];
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return {};
    if (request === "child_process") return { ...childProcess, spawn };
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
  manager._getConfiguredWindowsAutoSubmitTargetExes = () => ["code.exe"];
  return manager;
}

test("routing retains the captured editor even when another Code window is first", async () => {
  const manager = createManager();
  manager._findWindowsTargetWindowsByExe = async () => ["A001", "B002", "C003"];
  assert.equal(await manager.resolveWindowsConfiguredAutoSubmitTargetWindow("0xc003"), "C003");
});

test("startup observes the foreground and probes editor ownership without restoring a window", async () => {
  const manager = createManager();
  manager.resolveWindowsFastPasteBinary = () => "helper.exe";
  const lookups = [];
  manager._runWindowsLookup = async (command, args) => {
    lookups.push({ command, args });
    return command === "helper.exe"
      ? "TARGET 000A001\r\nEXE_NAME Code.exe\r\n"
      : '{"extension":"openai.chatgpt","model":"GPT-6.2 Sol Ultra"}\r\n';
  };
  assert.deepEqual(await manager.detectStartupForeground(), {
    exeName: "code.exe",
    extension: "openai.chatgpt",
    model: "GPT-6.2 Sol Ultra",
  });
  assert.deepEqual(lookups[0].args, ["--detect-only"]);
  assert.equal(lookups[1].command, "powershell.exe");
  assert.deepEqual(lookups[2].args, ["--detect-only"]);
  const script = lookups[1].args.at(-1);
  assert.match(script, /ToInt64\('a001'/);
  assert.match(script, /\$node\.Equals\(\$root\)/);
  assert.doesNotMatch(script, /SetFocus|SetForegroundWindow|SendKeys/);
});

test("the Windows focus probe emits null for zero or multiple model controls", async (t) => {
  if (process.platform !== "win32") return t.skip("requires Windows PowerShell");
  const manager = createManager();
  manager.resolveWindowsFastPasteBinary = () => "helper.exe";
  let probe;
  manager._runWindowsLookup = async (command, args) => {
    if (command === "helper.exe") return "TARGET A001\r\nEXE_NAME Code.exe\r\n";
    probe = args.at(-1);
    return '{"extension":"openai.chatgpt","model":{}}';
  };
  const result = await manager.detectStartupForeground();
  const encode = probe.slice(probe.lastIndexOf("[pscustomobject]@{"));
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    "$extension = 'openai.chatgpt'",
    "$model = [pscustomobject]@{ label = 'GPT-6.3 Astra Ultra' }",
    "$models = @()", encode,
    "$models = @($model)", encode,
    "$models = @($model,$model)", encode,
  ].join("\n");
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const output = childProcess.execFileSync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded,
  ], { encoding: "utf8", windowsHide: true });
  assert.deepEqual(output.trim().split(/\r?\n/).map((row) => JSON.parse(row).model),
    [null, "GPT-6.3 Astra Ultra", null]);
  assert.equal(result.model, undefined);
  assert.equal(result.extension, "openai.chatgpt");
});

test("startup discards editor details when the foreground switches to Discord during lookup", async () => {
  const manager = createManager();
  manager.resolveWindowsFastPasteBinary = () => "helper.exe";
  const results = [
    "TARGET A001\r\nEXE_NAME Code.exe\r\n",
    '{"extension":"openai.chatgpt","model":"GPT-6.2 Sol Ultra"}',
    "TARGET B002\r\nEXE_NAME Discord.exe\r\n",
  ];
  manager._runWindowsLookup = async () => results.shift();
  assert.deepEqual(await manager.detectStartupForeground(), { exeName: "discord.exe" });
  assert.equal(results.length, 0);
});

test("startup retries focus changes within the same editor window", async () => {
  const manager = createManager();
  manager.resolveWindowsFastPasteBinary = () => "helper.exe";
  const editorResults = [
    '{"focusChanged":true}',
    '{"extension":"anthropic.claude-code","model":"Opus 5.5"}',
  ];
  manager._runWindowsLookup = async (command) =>
    command === "helper.exe"
      ? "TARGET A001\r\nEXE_NAME Code.exe\r\n"
      : editorResults.shift();
  assert.deepEqual(await manager.detectStartupForeground(), {
    exeName: "code.exe",
    extension: "anthropic.claude-code",
    model: "Opus 5.5",
  });
  assert.equal(editorResults.length, 0);
});

test("startup identifies OpenWhispr windows by handle even under Electron development", async () => {
  const manager = createManager();
  manager.resolveWindowsFastPasteBinary = () => "helper.exe";
  manager._runWindowsLookup = async () => "TARGET A001\r\nEXE_NAME Electron.exe\r\n";
  const ownWindow = Buffer.alloc(8);
  ownWindow.writeBigUInt64LE(0xa001n);
  assert.deepEqual(await manager.detectStartupForeground([ownWindow]), { exeName: "openwhispr.exe" });
  assert.deepEqual(await manager.detectStartupForeground([]), { exeName: "electron.exe" });
});

test("Notepad readiness verifies both the foreground window and executable without pasting", async () => {
  const manager = createManager();
  manager.pasteQueue = Promise.resolve();
  manager._getConfiguredWindowsAutoSubmitTargetExes = () => ["notepad.exe"];
  manager.resolveWindowsConfiguredAutoSubmitTargetWindow = async () => "00A001";
  manager.resolveWindowsFastPasteBinary = () => "helper.exe";
  let detected;
  manager._runWindowsLookup = async (_binary, args) => {
    assert.deepEqual(args, ["--detect-only", "--restore-window", "a001"]);
    return detected;
  };
  for (const [output, expected] of [
    ["TARGET 0000A001\nEXE_NAME Notepad.exe\n", true],
    ["TARGET B002\nEXE_NAME Notepad.exe\n", false],
    ["TARGET A001\nEXE_NAME Code.exe\n", false],
    [null, false],
  ]) {
    detected = output;
    assert.equal(await manager.focusWindowsNotepad(), expected);
  }
});

test("Antigravity readiness verifies both the foreground window and executable without pasting", async () => {
  const manager = createManager();
  manager.pasteQueue = Promise.resolve();
  manager._getConfiguredWindowsAutoSubmitTargetExes = () => ["antigravity.exe"];
  manager.resolveWindowsConfiguredAutoSubmitTargetWindow = async () => "00A001";
  manager.resolveWindowsFastPasteBinary = () => "helper.exe";
  let detected;
  manager._runWindowsLookup = async (_binary, args) => {
    assert.deepEqual(args, ["--detect-only", "--restore-window", "a001"]);
    return detected;
  };
  for (const [output, expected] of [
    ["TARGET 0000A001\nEXE_NAME Antigravity.exe\n", true],
    ["TARGET B002\nEXE_NAME Antigravity.exe\n", false],
    ["TARGET A001\nEXE_NAME Code.exe\n", false],
    [null, false],
  ]) {
    detected = output;
    assert.equal(await manager.focusWindowsAntigravity(), expected);
  }
});

test("routing matches padded, prefixed and full-width captured handles without losing precision", async () => {
  const manager = createManager();
  manager._findWindowsTargetWindowsByExe = async () => [
    "A001",
    "C003",
    "FFFFFFFFFFFFFFFD",
    "FFFFFFFFFFFFFFFE",
  ];
  for (const captured of ["C003", "0xc003", "000000000000C003", "0X000000000000c003"]) {
    assert.equal(await manager.resolveWindowsConfiguredAutoSubmitTargetWindow(captured), "C003");
  }
  assert.equal(
    await manager.resolveWindowsConfiguredAutoSubmitTargetWindow("0xffffffffffffffffe"),
    "A001",
    "more than 64 bits is not a captured identity"
  );
  for (const captured of ["0xFFFFFFFFFFFFFFFD", "fffffffffffffffd"]) {
    assert.equal(
      await manager.resolveWindowsConfiguredAutoSubmitTargetWindow(captured),
      "FFFFFFFFFFFFFFFD"
    );
  }
  assert.equal(
    await manager.resolveWindowsConfiguredAutoSubmitTargetWindow("0xFFFFFFFFFFFFFFFE"),
    "FFFFFFFFFFFFFFFE"
  );
});

test("a selected Notepad cannot fall back to pasting into the captured editor", async () => {
  const manager = createManager(() => assert.fail("a missing Notepad must not send input"));
  manager._getConfiguredWindowsAutoSubmitTargetExes = () => ["notepad.exe"];
  manager.resolveWindowsFastPasteBinary = () => null;
  manager._shouldAutoSubmitWindowsTarget = async () => ({ enabled: false, exeName: "Code.exe" });
  await assert.rejects(
    manager.pasteWindows(null, { targetWindow: "A001" }),
    /Notepad is unavailable/
  );
});

test("a selected Antigravity target cannot fall back to pasting into another window", async () => {
  const manager = createManager(() => assert.fail("a missing Antigravity must not send input"));
  manager._getConfiguredWindowsAutoSubmitTargetExes = () => ["antigravity.exe"];
  manager.resolveWindowsFastPasteBinary = () => null;
  manager._shouldAutoSubmitWindowsTarget = async () => ({ enabled: false, exeName: "Code.exe" });
  await assert.rejects(
    manager.pasteWindows(null, { targetWindow: "A001" }),
    /Antigravity is unavailable/
  );
});

test("invalid and zero handles cannot be selected from enumeration or match a preferred window", async () => {
  const invalid = [
    null,
    "",
    "0",
    "0x0000000000000000",
    " A001",
    "A001 ",
    "-1",
    "0x",
    "G001",
    "A001'; bad",
    "10000000000000000",
    123,
  ];
  const manager = createManager();
  manager._findWindowsTargetWindowsByExe = async () => [...invalid, "A001", "C003"];
  for (const captured of invalid) {
    assert.equal(await manager._findWindowsMainWindowByExe(["code.exe"], captured), "A001");
  }
  manager._findWindowsTargetWindowsByExe = async () => invalid;
  assert.equal(await manager._findWindowsMainWindowByExe(["code.exe"], "A001"), null);
});

test("padded captured window wins even when the first unrelated Code window has a valid composer", async () => {
  const { manager, calls } = chatHarness();
  manager._findWindowsTargetWindowsByExe = async () => ["A001", "B002", "C003"];
  manager._shouldAutoSubmitWindowsTarget = async (targetWindow) => ({
    enabled: true,
    targetWindow,
    exeName: "code.exe",
    allowedExes: ["code.exe"],
    targetMode: "vscode-codex-chat",
    pressEnterAfterTargetPaste: true,
  });
  manager._focusWindowsVsCodeChatComposer = async (hwnd, mode) => {
    calls.push(["focus", hwnd, mode]);
    return { success: true, runtimeId: "42,17,6" };
  };
  const targetWindow =
    await manager.resolveWindowsConfiguredAutoSubmitTargetWindow("000000000000c003");
  await manager.pasteWindows(null, { targetWindow });
  assert.deepEqual(calls, [
    ["focus", "C003", "vscode-codex-chat"],
    ["paste", "C003"],
    ["enter", "C003"],
  ]);
});

test("composer focus, paste and Enter reject invalid or zero handles before spawning", async () => {
  const manager = createManager(() => assert.fail("invalid handle must not spawn"));
  for (const hwnd of [
    null,
    "",
    "0",
    "0x0000000000000000",
    " A001",
    "G001",
    "10000000000000000",
    123,
  ]) {
    assert.equal((await manager._focusWindowsVsCodeChatComposer(hwnd)).success, false);
    const target = {
      targetWindow: hwnd,
      targetMode: "vscode-codex-chat",
      composerRuntimeId: "42,17,6",
    };
    await assert.rejects(manager._sendWindowsEnter(target), /could not be confirmed/);
    await assert.rejects(
      manager.pasteWithNircmdOrPowerShell(null, { verifiedChatTarget: target }),
      /composer could not be verified/
    );
  }
});

test("native composer scripts receive canonical handles without truncating full 64-bit values", async () => {
  let script;
  const manager = createManager((_command, args) => {
    script = args.at(-1);
    const child = new EventEmitter();
    process.nextTick(() => child.emit("close", 0));
    return child;
  });
  for (const [captured, canonical] of [
    ["0X000000000000A001", "a001"],
    ["0xFFFFFFFFFFFFFFFD", "fffffffffffffffd"],
    ["FFFFFFFFFFFFFFFE", "fffffffffffffffe"],
  ]) {
    await manager._focusWindowsVsCodeChatComposer(captured);
    assert.ok(script.includes(`[Convert]::ToInt64('${canonical}', 16)`));
  }
});

test("closed or unrelated captured windows do not override eligible editor windows", async () => {
  const manager = createManager();
  manager._findWindowsTargetWindowsByExe = async () => ["A001", "B002"];
  assert.equal(await manager.resolveWindowsConfiguredAutoSubmitTargetWindow("DEAD"), "A001");
  manager._findWindowsTargetWindowsByExe = async () => [];
  manager._launchWindowsAutoSubmitTarget = async () => "C003";
  assert.equal(await manager.resolveWindowsConfiguredAutoSubmitTargetWindow("DEAD"), "C003");
});

test("disabled target routing preserves ordinary dictation behavior", async () => {
  const manager = createManager();
  manager._getConfiguredWindowsAutoSubmitTargetExes = () => [];
  manager._findWindowsTargetWindowsByExe = () => assert.fail("must not search");
  assert.equal(await manager.resolveWindowsConfiguredAutoSubmitTargetWindow("A001"), null);
});

test("window enumeration returns all handles and rejects output from a failed probe", async () => {
  for (const [exitCode, expected] of [
    [0, ["A001", "B002"]],
    [1, []],
  ]) {
    const manager = createManager(() => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      process.nextTick(() => {
        child.stdout.emit("data", "A001\r\nB002\r\n");
        child.emit("close", exitCode);
      });
      return child;
    });
    assert.deepEqual(await manager._findWindowsTargetWindowsByExe(["code.exe"]), expected);
  }
});

test("window enumeration discards invalid, zero and over-width native receipts", async () => {
  const manager = createManager(() => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    process.nextTick(() => {
      child.stdout.emit(
        "data",
        "0\n0000000000000000\nG001\n10000000000000000\nA001\nFFFFFFFFFFFFFFFE\n"
      );
      child.emit("close", 0);
    });
    return child;
  });
  assert.deepEqual(await manager._findWindowsTargetWindowsByExe(["code.exe"]), [
    "A001",
    "FFFFFFFFFFFFFFFE",
  ]);
});

test(
  "active provider tabs stay open instead of receiving a toggle click",
  {
    skip: process.platform !== "win32",
  },
  async () => {
    let focusScript;
    const manager = createManager((_command, args) => {
      focusScript = args.at(-1);
      const child = new EventEmitter();
      process.nextTick(() => child.emit("close", 0));
      return child;
    });
    await manager._focusWindowsVsCodeChatComposer("A001");
    const selectTab = focusScript.match(/function Select-TargetTab[\s\S]*?\n}\n/)[0];
    // Exercise the actual PowerShell function with synthetic tabs. No native
    // mouse API is defined: any attempted click fails instead of touching the UI.
    const result = childProcess.spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
${selectTab}
foreach ($state in @('active', 'selected', 'checked')) {
  $tab = [pscustomobject]@{ Current = [pscustomobject]@{
    Name = 'Codex'; ClassName = "action-item $state";
    BoundingRectangle = [pscustomobject]@{ X=300; Y=20; Width=50; Height=20 }
  }}
  $tabs = [pscustomobject]@{ Count=1; Tab=$tab }
  $tabs | Add-Member ScriptMethod Item { param($index) $this.Tab }
  $root = [pscustomobject]@{ Tabs=$tabs }
  $root | Add-Member ScriptMethod FindAll { param($scope, $condition) $this.Tabs }
  Select-TargetTab $root 'Codex'
}
`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 5000 }
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.deepEqual(
      result.stdout.trim().split(/\r?\n/),
      Array(3).fill("tab_already_selected name=Codex")
    );
  }
);

test(
  "chat activation recovers background focus, preserves layout, detaches threads, and fails closed",
  { skip: process.platform !== "win32" },
  async () => {
    let focusScript;
    const manager = createManager((_command, args) => {
      focusScript = args.at(-1);
      const child = new EventEmitter();
      process.nextTick(() => child.emit("close", 0));
      return child;
    });
    await manager._focusWindowsVsCodeChatComposer("A001");
    const activation = focusScript.slice(
      focusScript.indexOf("$hwnd = [IntPtr]"),
      focusScript.indexOf('if ([User32VsCodeChatComposerFocus]::GetForegroundWindow() -ne $hwnd) { Write-Output "ERROR target_not_foreground"')
    );
    const restoreMethod = focusScript.match(
      / {2}public static bool RestoreForegroundWindow\(IntPtr target\) \{[\s\S]*?\n {2}}/
    )[0];
    // Run the actual activation code with synthetic Win32 state. No desktop
    // window is moved, focused, clicked, or sent any text by this regression.
    const result = childProcess.spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
public static class User32VsCodeChatComposerFocus {
  public static string State;
  public static string Scenario;
  public static int Restores;
  public static IntPtr Foreground;
  public static System.Collections.Generic.HashSet<uint> Attached = new System.Collections.Generic.HashSet<uint>();
  public static string Trace;
  public static bool IsWindow(IntPtr hwnd) { return Scenario != "closed"; }
  public static short GetAsyncKeyState(int key) { return 0; }
  public static IntPtr GetForegroundWindow() { return Foreground; }
  public static uint GetCurrentThreadId() { return 1; }
  public static uint GetWindowThreadProcessId(IntPtr hwnd, IntPtr pid) { return hwnd == new IntPtr(0xA001) ? 2u : 3u; }
  public static bool AttachThreadInput(uint from, uint to, bool attach) {
    if (from == to) throw new Exception("Cannot self attach");
    Trace += (attach ? "+" : "-") + to;
    if (Scenario == "attach-failed") return false;
    if (attach) Attached.Add(to); else Attached.Remove(to);
    return true;
  }
  public static bool BringWindowToTop(IntPtr hwnd) { return true; }
  public static IntPtr SetFocus(IntPtr hwnd) {
    if (Scenario == "throws") throw new Exception("Synthetic native failure");
    return IntPtr.Zero;
  }
  public static bool IsIconic(IntPtr hwnd) { return State == "minimized"; }
  public static bool ShowWindowAsync(IntPtr hwnd, int show) {
    if (show != 9) throw new Exception("Unexpected show mode");
    Restores++; State = "normal"; return true;
  }
  public static bool SetForegroundWindow(IntPtr hwnd) {
    if (Scenario == "easy" || (Scenario != "denied" && Attached.Contains(2) && Attached.Contains(3))) Foreground = hwnd;
    return Foreground == hwnd;
  }
${restoreMethod}
}
"@
function Start-Sleep { param([int]$Milliseconds) $script:waited += $Milliseconds }
foreach ($case in @('background:normal', 'background:maximized', 'background:snapped', 'background:minimized', 'easy:normal', 'already:normal', 'denied:normal', 'attach-failed:normal', 'throws:normal', 'closed:normal')) {
  $script:waited = 0
  $scenario, $state = $case.Split(':')
  [User32VsCodeChatComposerFocus]::Scenario = $scenario
  [User32VsCodeChatComposerFocus]::State = $state
  [User32VsCodeChatComposerFocus]::Restores = 0
  [User32VsCodeChatComposerFocus]::Foreground = [IntPtr]0xB002
  if ($scenario -eq 'already') { [User32VsCodeChatComposerFocus]::Foreground = [IntPtr]0xA001 }
  [User32VsCodeChatComposerFocus]::Attached.Clear()
  [User32VsCodeChatComposerFocus]::Trace = ''
  $threw = $false
  try { ${activation} } catch { $threw = $true }
  if ($scenario -eq 'already' -and $script:waited -ne 0) { throw 'Unnecessary foreground wait' }
  if ($scenario -eq 'background' -and $script:waited -ne 120) { throw 'Missing activation wait' }
  $focused = [User32VsCodeChatComposerFocus]::GetForegroundWindow() -eq [IntPtr]0xA001
  '{0}:{1}:{2}:{3}:{4}:{5}:{6}' -f $scenario, [User32VsCodeChatComposerFocus]::State, [User32VsCodeChatComposerFocus]::Restores, $focused, [User32VsCodeChatComposerFocus]::Attached.Count, [User32VsCodeChatComposerFocus]::Trace, $threw
}
`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 5000 }
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/), [
      "background:normal:0:True:0:+2+3-3-2:False",
      "background:maximized:0:True:0:+2+3-3-2:False",
      "background:snapped:0:True:0:+2+3-3-2:False",
      "background:normal:1:True:0:+2+3-3-2:False",
      "easy:normal:0:True:0::False",
      "already:normal:0:True:0::False",
      "denied:normal:0:False:0:+2+3-3-2:False",
      "attach-failed:normal:0:False:0:+2+3:False",
      "throws:normal:0:True:0:+2+3-3-2:True",
      "closed:normal:0:False:0::False",
    ]);
  }
);

function chatHarness({ mode = "vscode-codex-chat", enter = true } = {}) {
  const manager = createManager();
  const calls = [];
  manager.resolveWindowsFastPasteBinary = () => "fast-paste.exe";
  manager._shouldAutoSubmitWindowsTarget = async () => ({
    enabled: true,
    targetWindow: "A001",
    exeName: "code.exe",
    allowedExes: ["code.exe", "discord.exe", "cursor.exe"],
    targetMode: mode,
    pressEnterAfterTargetPaste: enter,
  });
  manager._findWindowsTargetWindowsByExe = async (exes) => {
    calls.push(["enumerate", exes]);
    return ["A001", "B002", "C003"];
  };
  manager._focusWindowsVsCodeChatComposer = async (hwnd, targetMode) => {
    calls.push(["focus", hwnd, targetMode]);
    return { success: hwnd === "B002" };
  };
  manager.pasteWithNircmdOrPowerShell = async (_clipboard, options) => {
    assert.equal(options.verifiedChatTarget.targetWindow, options.targetWindow);
    assert.equal(options.verifiedChatTarget.targetMode, mode);
    calls.push(["paste", options.targetWindow]);
    return { success: true };
  };
  manager.pasteWithFastPaste = () => assert.fail("chat must not use an unverified paste target");
  manager._sendWindowsEnter = async (info) => calls.push(["enter", info.targetWindow]);
  return { manager, calls };
}

for (const mode of ["vscode-codex-chat", "vscode-claude-code", "vscode-antigravity"]) {
  test(`${mode}: an Agents window miss retries the editor and sends only there`, async () => {
    const { manager, calls } = chatHarness({ mode });
    await manager.pasteWindows(null, { targetWindow: "A001" });
    assert.deepEqual(calls, [
      ["focus", "A001", mode],
      ["enumerate", ["code.exe"]],
      ["focus", "B002", mode],
      ["paste", "B002"],
      ["enter", "B002"],
    ]);
  });
}

test("a valid captured composer avoids focusing any other window", async () => {
  const { manager, calls } = chatHarness();
  manager._focusWindowsVsCodeChatComposer = async () => ({ success: true });
  await manager.pasteWindows(null, { targetWindow: "A001" });
  assert.deepEqual(calls, [
    ["paste", "A001"],
    ["enter", "A001"],
  ]);
});

test("Antigravity verifies the editor and its composer after a foreground miss", async () => {
  for (const restored of [false, true]) {
    const { manager, calls } = chatHarness({ mode: "vscode-antigravity" });
    manager._findWindowsTargetWindowsByExe = async () => [];
    let attempts = 0;
    manager._focusWindowsVsCodeChatComposer = async () => {
      attempts++;
      return attempts === 1
        ? { success: false, error: "ERROR target_not_foreground" }
        : { success: true, runtimeId: "42,17,6" };
    };
    manager._restoreWindowsTargetWindow = async (hwnd, exes) => {
      assert.equal(hwnd, "A001");
      assert.ok(exes.has("code.exe"));
      assert.ok(!exes.has("antigravity.exe"));
      return restored;
    };
    if (restored) {
      await manager.pasteWindows(null);
      assert.equal(attempts, 2);
      assert.deepEqual(calls, [["paste", "A001"], ["enter", "A001"]]);
    } else {
      await assert.rejects(manager.pasteWindows(null), /Antigravity composer could not be focused/);
      assert.equal(attempts, 1);
      assert.deepEqual(calls, []);
    }
  }
});

test("explicit Codex foreground recovery requires the same Code window and a fresh composer receipt", async (t) => {
  const original = process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE;
  t.after(() => {
    if (original === undefined) delete process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE;
    else process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = original;
  });
  for (const [mode, outcome, native, secondFocus, expected] of [
    ["vscode-codex-chat", "target_not_foreground", "TARGET 0000A001\nEXE_NAME Code.exe", true, "sent"],
    ["vscode-codex-chat", "target_not_foreground", "TARGET B002\nEXE_NAME Code.exe", true, "restore_failed"],
    ["vscode-codex-chat", "target_not_foreground", "TARGET A001\nEXE_NAME notepad.exe", true, "restore_failed"],
    ["vscode-codex-chat", "target_not_foreground", "TARGET A001\nEXE_NAME Code.exe", false, "focus_failed"],
    ["vscode-codex-chat", "modifier_key_down", "", false, "no_restore"],
    ["", "target_not_foreground", "", false, "no_restore"],
  ]) {
    process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = mode;
    const { manager, calls } = chatHarness();
    // A different editor may still be checked normally, without another restore attempt.
    manager._findWindowsTargetWindowsByExe = async () =>
      expected === "focus_failed" ? ["A001", "B002"] : [];
    let restores = 0;
    const focused = [];
    manager._runWindowsLookup = async (_binary, args, _timeout, label) => {
      assert.deepEqual(args, ["--detect-only", "--restore-window", "a001"]);
      assert.equal(label, "focus-codex-editor");
      restores++;
      return native;
    };
    manager._focusWindowsVsCodeChatComposer = async (hwnd, targetMode) => {
      focused.push(hwnd);
      assert.equal(targetMode, "vscode-codex-chat");
      if (focused.length === 2 && secondFocus) return { success: true, runtimeId: "42,17,6" };
      return { success: false, error: "ERROR " + outcome };
    };
    manager._openWindowsVsCodeChatPane = () => assert.fail("a foreground miss must not open the palette");
    manager.pasteWithNircmdOrPowerShell = async (_original, options) => {
      assert.equal(options.verifiedChatTarget.composerRuntimeId, "42,17,6");
      calls.push(["paste", options.targetWindow]);
    };
    if (expected === "sent") {
      await manager.pasteWindows(null);
      assert.deepEqual(calls, [["paste", "A001"], ["enter", "A001"]]);
    } else {
      await assert.rejects(manager.pasteWindows(null), /Codex composer could not be focused/);
      assert.deepEqual(calls, []);
    }
    assert.equal(restores, expected === "no_restore" ? 0 : 1);
    const windows = { sent: ["A001", "A001"], focus_failed: ["A001", "A001", "B002"] };
    assert.deepEqual(focused, windows[expected] || ["A001"]);
  }
});

test("a hidden Codex pane opens in the captured window before paste and Enter", async () => {
  const { manager, calls } = chatHarness();
  let opened = false;
  manager._focusWindowsVsCodeChatComposer = async (hwnd) => {
    calls.push(["focus", hwnd]);
    return opened
      ? { success: true, runtimeId: "42,17,6" }
      : { success: false, error: "ERROR composer_not_found" };
  };
  manager._openWindowsVsCodeChatPane = async (hwnd) => {
    calls.push(["open", hwnd]);
    opened = true;
    return true;
  };
  await manager.pasteWindows(null, { targetWindow: "A001" });
  assert.deepEqual(calls, [
    ["focus", "A001"],
    ["open", "A001"],
    ["focus", "A001"],
    ["paste", "A001"],
    ["enter", "A001"],
  ]);
});

test("opening Codex alone never authorizes paste without a newly verified composer", async () => {
  const { manager, calls } = chatHarness();
  manager._focusWindowsVsCodeChatComposer = async () => ({
    success: false,
    error: "ERROR composer_not_found",
  });
  manager._openWindowsVsCodeChatPane = async () => true;
  await assert.rejects(manager.pasteWindows(null), /composer could not be focused/);
  assert.ok(!calls.some(([action]) => action === "paste" || action === "enter"));
});

test("foreground and modifier failures never invoke the Codex pane command", async () => {
  for (const reason of ["target_not_foreground", "modifier_key_down", "root_not_found"]) {
    const { manager } = chatHarness();
    manager._focusWindowsVsCodeChatComposer = async () => ({
      success: false,
      error: `ERROR ${reason}`,
    });
    manager._openWindowsVsCodeChatPane = () => assert.fail("unsafe recovery must not run");
    await assert.rejects(manager.pasteWindows(null), /composer could not be focused/);
  }
});

test("switch focus resolves the configured Codex window and never pastes or sends", async () => {
  const { manager, calls } = chatHarness();
  manager.runClipboardOperation = (operation) => operation();
  manager.resolveWindowsConfiguredAutoSubmitTargetWindow = async (captured) => {
    assert.equal(captured, "000000A001");
    return "A001";
  };
  manager._focusWindowsVsCodeChatComposer = async (hwnd) => ({
    success: true,
    runtimeId: `42,${hwnd === "A001" ? 17 : 0},6`,
  });
  const focused = await manager.focusWindowsConfiguredCodexComposer("000000A001");
  assert.equal(focused.targetWindow, "A001");
  assert.equal(focused.composerRuntimeId, "42,17,6");
  assert.deepEqual(calls, []);
});

test("fallback preserves the user's Enter-off setting", async () => {
  const { manager, calls } = chatHarness({ enter: false });
  await manager.pasteWindows(null, { targetWindow: "A001" });
  assert.ok(calls.some(([action, hwnd]) => action === "paste" && hwnd === "B002"));
  assert.ok(!calls.some(([action]) => action === "enter"));
});

test("Claude switch focus requires the Claude target and never focuses Codex or sends text", async () => {
  const { manager, calls } = chatHarness({ mode: "vscode-claude-code" });
  manager.runClipboardOperation = (operation) => operation();
  manager.resolveWindowsConfiguredAutoSubmitTargetWindow = async () => "A001";
  manager._focusWindowsVsCodeChatComposer = async (hwnd, mode) => {
    assert.equal(hwnd, "A001");
    assert.equal(mode, "vscode-claude-code");
    return { success: true, runtimeId: "42,17,6" };
  };
  const focused = await manager.focusWindowsConfiguredChatComposer("A001", "vscode-claude-code");
  assert.equal(focused.targetMode, "vscode-claude-code");
  assert.equal(focused.composerRuntimeId, "42,17,6");
  assert.deepEqual(calls, []);
  await assert.rejects(
    manager.focusWindowsConfiguredChatComposer("A001", "vscode-codex-chat"),
    /selected Codex.*unavailable/
  );
});

test("Cursor opens a verified editor pane after an Agents-window miss", async () => {
  const { manager, calls } = chatHarness({ mode: "cursor-agent-chat", enter: false });
  manager._shouldAutoSubmitWindowsTarget = async () => ({
    enabled: true,
    targetWindow: "A001",
    exeName: "cursor.exe",
    allowedExes: ["cursor.exe"],
    targetMode: "cursor-agent-chat",
    pressEnterAfterTargetPaste: false,
  });
  let launched = false;
  manager._findWindowsTargetWindowsByExe = async () => (launched ? ["A001", "B002"] : ["A001"]);
  manager._launchWindowsCursorEditor = () => {
    launched = true;
    return true;
  };
  manager._openWindowsCursorAgentPane = async (hwnd) => hwnd === "B002";
  let editorFocusAttempts = 0;
  manager._focusWindowsVsCodeChatComposer = async (hwnd, mode) => {
    calls.push(["focus", hwnd, mode]);
    if (hwnd === "B002") return { success: ++editorFocusAttempts === 2, runtimeId: "1,2" };
    return { success: false };
  };
  await manager.pasteWindows(null, { targetWindow: "A001" });
  assert.equal(launched, true);
  assert.ok(calls.some(([action, hwnd]) => action === "paste" && hwnd === "B002"));
  assert.ok(!calls.some(([action, hwnd]) => action === "paste" && hwnd === "A001"));
  assert.ok(!calls.some(([action]) => action === "enter"));
});

test("no matching provider composer means no paste or Enter in any window", async () => {
  const { manager, calls } = chatHarness();
  manager._focusWindowsVsCodeChatComposer = async () => ({ success: false });
  await assert.rejects(
    manager.pasteWindows(null, { targetWindow: "A001" }),
    /composer could not be focused/
  );
  assert.ok(!calls.some(([action]) => action === "paste" || action === "enter"));
});

test("a Code child terminal cannot become a plain paste fallback for a selected chat target", async () => {
  const { manager, calls } = chatHarness();
  manager._shouldAutoSubmitWindowsTarget = async () => ({
    enabled: true,
    targetWindow: "D004",
    exeName: "cmd.exe",
    targetMode: "",
  });
  const previous = process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE;
  process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = "vscode-codex-chat";
  try {
    await assert.rejects(
      manager.pasteWindows(null, { targetWindow: "D004" }),
      /chat editor is unavailable/
    );
    assert.deepEqual(calls, []);
  } finally {
    if (previous === undefined) delete process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE;
    else process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = previous;
  }
});
