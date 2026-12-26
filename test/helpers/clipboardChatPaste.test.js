const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");

const CHAT_TARGET = {
  enabled: true,
  targetWindow: "A001",
  targetMode: "vscode-codex-chat",
  exeName: "Code.exe",
  composerRuntimeId: "42,17,6",
};

function createManager(onSpawn) {
  const modulePath = require.resolve("../../src/helpers/clipboard");
  delete require.cache[modulePath];
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return {};
    if (request === "child_process") return { ...childProcess, spawn: onSpawn };
    return originalLoad.call(this, request, parent, isMain);
  };
  let ClipboardManager;
  try { ClipboardManager = require(modulePath); } finally { Module._load = originalLoad; }
  const manager = Object.create(ClipboardManager.prototype);
  manager.safeLog = () => {};
  manager.resolveWindowsChatInputBinary = () => null; // Exercise guarded PowerShell even on built hosts.
  manager.getNircmdPath = () => assert.fail("verified chat paste must bypass nircmd");
  manager.pasteWithNircmd = () => assert.fail("verified chat paste must not fall back");
  return manager;
}

function receiptChild(output = "PASTE_SENT\r\n", code = 0) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  process.nextTick(() => {
    for (const chunk of Array.isArray(output) ? output : [output]) child.stdout.emit("data", chunk);
    child.emit("close", code);
  });
  return child;
}

test("pinned input guards the exact window at focus, paste and Enter and rejects invalidation during the delay", async () => {
  const scripts = [];
  const manager = createManager((command, args) => {
    assert.equal(command, "powershell.exe");
    scripts.push(args.at(-1));
    return receiptChild("", 6);
  });
  manager.resolveWindowsChatInputBinary = () => "compiled.exe";
  let valid = true;
  const target = { ...CHAT_TARGET, missionProof: "a".repeat(64), missionValid: () => valid };
  const paste = () => manager.pasteWithNircmdOrPowerShell(null, {
    verifiedChatTarget: target, expectedClipboardText: "private draft",
  });
  const refused = (err) => err.inputRefused === true;
  const focus = await manager._focusWindowsVsCodeChatComposer(
    target.targetWindow, target.targetMode, target.missionProof
  );
  assert.equal(focus.success, false);
  assert.equal(focus.error, "ERROR pin_changed");
  await assert.rejects(paste(), refused);
  await assert.rejects(manager._sendWindowsEnter(target), refused);
  assert.equal(scripts.length, 3);
  for (const script of scripts) {
    assert.match(script, /Get-MissionWindow \$hwnd\).proof -ne \$expectedMissionProof/);
    assert.ok(script.includes(target.missionProof));
    assert.doesNotMatch(script, /private draft/);
    assert.ok(script.length < 32000);
    if (process.platform === "win32") {
      const parsed = childProcess.spawnSync("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-Command",
        "$ErrorActionPreference = 'Stop'; [void][scriptblock]::Create([Console]::In.ReadToEnd())",
      ], { input: script, encoding: "utf8", windowsHide: true, timeout: 5000 });
      assert.equal(parsed.status, 0, parsed.stderr);
    }
  }
  assert.match(scripts[1], /Get-MissionHash .*Clipboard.*GetText/);
  assert.doesNotMatch(scripts[2], /::SetForegroundWindow/);
  const waiting = [paste(), manager._sendWindowsEnter(target)];
  valid = false;
  await Promise.all(waiting.map((call) => assert.rejects(call, refused)));
  assert.equal(scripts.length, 3);
});

test("compiled chat input sends only one verified action at a time and never replays", async () => {
  for (const [paste, enter, expected, ok] of [
    ["PASTE_SENT", "ENTER_SENT", ["paste", "enter"], true],
    [["PASTE_", "SENT\r\n"], false, ["paste"], true],
    ["PASTE_SENT", ["ENTER_", "SENT\n"], ["paste", "enter"], true],
    ["", true, ["paste"], false],
    ["PASTE_SENT extra", true, ["paste"], false],
    ["PASTE_SENT" + " ".repeat(130) + "extra", true, ["paste"], false],
    ["PASTE_SENT", "", ["paste", "enter"], false],
    ["PASTE_SENT", "ENTER_SENT" + " ".repeat(130) + "extra", ["paste", "enter"], false],
  ]) {
    const calls = [];
    const manager = createManager((command, args, opts) => {
      calls.push({ command, args, hidden: opts.windowsHide });
      return receiptChild(args[0] === "enter" ? enter : paste);
    });
    manager.resolveWindowsChatInputBinary = () => "compiled.exe";
    manager.resolveWindowsFastPasteBinary = () => null;
    manager._getConfiguredWindowsAutoSubmitTargetExes = () => ["code.exe"];
    manager._shouldAutoSubmitWindowsTarget = async () => ({ ...CHAT_TARGET, pressEnterAfterTargetPaste: enter !== false });
    manager._focusWindowsChatTarget = async info => info;
    const result = manager.pasteWindows(null, { expectedClipboardText: "private draft" });
    if (ok) await result;
    else await assert.rejects(result, /could not be confirmed/);
    assert.deepEqual(calls, expected.map(action => ({
      command: "compiled.exe", args: [action, "a001", "42,17,6"], hidden: true,
    })));
  }
});

test("a missing or failed compiled child is never retried after dispatch", async () => {
  for (const mode of ["throw", "error", "partial"]) {
    const calls = [];
    const manager = createManager((command) => {
      calls.push(command);
      if (mode === "throw") throw new Error("spawn failed");
      if (mode === "partial") return receiptChild("PASTE_SENT", 5);
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      process.nextTick(() => {
        child.emit("error", new Error("synthetic error"));
        child.stdout.emit("data", "PASTE_SENT");
        child.emit("close", 0);
      });
      return child;
    });
    manager.resolveWindowsChatInputBinary = () => "compiled.exe";
    await assert.rejects(manager.pasteWithNircmdOrPowerShell(null, { verifiedChatTarget: CHAT_TARGET }));
    assert.deepEqual(calls, ["compiled.exe"]);
  }
});

test("guarded chat paste requires valid window and composer identities before spawning", async () => {
  const manager = createManager(() => assert.fail("invalid identities must not spawn"));
  for (const override of [
    { targetWindow: "" },
    { targetWindow: "A001'; bad" },
    { composerRuntimeId: "" },
    { composerRuntimeId: "42" },
    { composerRuntimeId: "42,17'; bad" },
  ]) {
    await assert.rejects(manager.pasteWithNircmdOrPowerShell(null, {
      verifiedChatTarget: { ...CHAT_TARGET, ...override },
    }), /composer could not be verified/);
  }
});

test("actual chat route requires a complete paste receipt before Enter and never falls back", async () => {
  for (const [output, code, shouldSucceed] of [
    ["PASTE_SENT\r\n", 0, true],
    ["", 0, false],
    ["PASTE_SENT\nextra", 0, false],
    ["PASTE_SENT", 1, false],
    ["", 2, false],
    ["", 3, false],
    ["", 4, false],
  ]) {
    let spawns = 0;
    let enters = 0;
    const manager = createManager((command, args, options) => {
      spawns++;
      assert.equal(command, "powershell.exe");
      assert.equal(options.windowsHide, true);
      assert.match(args.at(-1), /PASTE_SENT/);
      return receiptChild(output, code);
    });
    manager.resolveWindowsFastPasteBinary = () => null;
    manager._getConfiguredWindowsAutoSubmitTargetExes = () => ["code.exe"];
    manager._shouldAutoSubmitWindowsTarget = async () => CHAT_TARGET;
    manager._focusWindowsChatTarget = async () => CHAT_TARGET;
    manager._sendWindowsEnter = async () => { enters++; };
    const operation = manager.pasteWindows(null, { targetWindow: "A001" });
    if (shouldSucceed) await operation;
    else await assert.rejects(operation, /could not be confirmed|lost focus or a modifier key/);
    assert.equal(spawns, 1, "uncertain or refused paste must not be retried");
    assert.equal(enters, shouldSucceed ? 1 : 0);
  }
});

test("production guarded PowerShell rejects stale fields, windows and held modifiers before Ctrl+V", { skip: process.platform !== "win32" }, async () => {
  let pasteScript;
  const manager = createManager((_command, args) => {
    pasteScript = args.at(-1);
    return receiptChild();
  });
  await manager.pasteWithNircmdOrPowerShell(null, { verifiedChatTarget: CHAT_TARGET });

  // Only native/UI boundaries are replaced. Execute the production guards and
  // receipt logic with no native input methods or live UIA objects available.
  assert.equal((pasteScript.match(/Add-Type @"[\s\S]*?"@/g) || []).length, 1);
  assert.equal((pasteScript.match(/\[System\.Windows\.Automation\.AutomationElement\]::FocusedElement/g) || []).length, 1);
  assert.equal((pasteScript.match(/\[System\.Windows\.Forms\.SendKeys\]::SendWait\('\^v'\)/g) || []).length, 1);
  const execution = pasteScript
    .replace(/^Add-Type -AssemblyName [^\r\n]+\r?\n/gm, "")
    .replace(/Add-Type @"[\s\S]*?"@/, "")
    .replace("[System.Windows.Automation.AutomationElement]::FocusedElement", "$script:FixtureFocused")
    .replace("[System.Windows.Forms.SendKeys]::SendWait('^v')", "Send-FixtureKeys '^v'")
    .replace(/exit ([234])/g, "throw 'GUARD_$1'");
  assert.doesNotMatch(execution, /DllImport|AutomationElement|System\.Windows\.Forms/);

  const result = childProcess.spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
public static class ChatPasteWindow {
  public static IntPtr Foreground;
  public static int HeldKey;
  public static IntPtr GetForegroundWindow() { return Foreground; }
  public static short GetAsyncKeyState(int key) { return key == HeldKey ? unchecked((short)0x8000) : (short)0; }
}
"@
function Send-FixtureKeys($keys) {
  if ($keys -cne '^v') { throw 'Unexpected synthetic input' }
  $script:PasteCalls++
}
foreach ($scenario in @('match', 'different-field', 'focus-lost', 'missing-field', 'different-window', 'shift', 'control', 'alt', 'left-win', 'right-win')) {
  [ChatPasteWindow]::Foreground = [IntPtr]0xA001
  [ChatPasteWindow]::HeldKey = 0
  $script:PasteCalls = 0
  $script:FixtureFocused = [pscustomobject]@{ Current = [pscustomobject]@{ HasKeyboardFocus = $true }; RuntimeId = @(42,17,6) }
  $script:FixtureFocused | Add-Member ScriptMethod GetRuntimeId { return $this.RuntimeId }
  switch ($scenario) {
    'different-field' { $script:FixtureFocused.RuntimeId = @(42,17,7) }
    'focus-lost' { $script:FixtureFocused.Current.HasKeyboardFocus = $false }
    'missing-field' { $script:FixtureFocused = $null }
    'different-window' { [ChatPasteWindow]::Foreground = [IntPtr]0xB002 }
    'shift' { [ChatPasteWindow]::HeldKey = 0x10 }
    'control' { [ChatPasteWindow]::HeldKey = 0x11 }
    'alt' { [ChatPasteWindow]::HeldKey = 0x12 }
    'left-win' { [ChatPasteWindow]::HeldKey = 0x5B }
    'right-win' { [ChatPasteWindow]::HeldKey = 0x5C }
  }
  $receipt = ''
  try { $receipt = (& { ${execution} }) } catch { $receipt = $_.Exception.Message }
  '{0}:{1}:{2}' -f $scenario, $script:PasteCalls, $receipt
}
`], { encoding: "utf8", windowsHide: true, timeout: 5000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), [
    "match:1:PASTE_SENT",
    "different-field:0:GUARD_3",
    "focus-lost:0:GUARD_3",
    "missing-field:0:GUARD_3",
    "different-window:0:GUARD_2",
    "shift:0:GUARD_4",
    "control:0:GUARD_4",
    "alt:0:GUARD_4",
    "left-win:0:GUARD_4",
    "right-win:0:GUARD_4",
  ]);
});
