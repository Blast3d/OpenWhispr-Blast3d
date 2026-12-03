const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { spawnSync } = require("node:child_process");

function manager() {
  const originalLoad = Module._load;
  const modulePath = require.resolve("../../src/helpers/clipboard");
  delete require.cache[modulePath];
  Module._load = function (name, parent, isMain) {
    if (name === "electron") return {};
    return originalLoad.call(this, name, parent, isMain);
  };
  try {
    return Object.create(require(modulePath).prototype);
  } finally {
    Module._load = originalLoad;
  }
}

test("pane recovery validates handles and requires the complete open receipt", async () => {
  const clipboard = manager();
  clipboard._runWindowsLookup = () => assert.fail("invalid handle must not spawn");
  for (const handle of [null, "", "0", "not-a-window", "A001'; bad", "10000000000000000"]) {
    assert.equal(await clipboard._openWindowsVsCodeChatPane(handle, "vscode-codex-chat"), false);
  }
  for (const [output, expected] of [["OPENED\r\n", true], ["", false], [null, false], ["OPENED\nextra", false]]) {
    clipboard._runWindowsLookup = async (_command, _args, timeout, operation) => {
      assert.equal(timeout, 5000);
      assert.equal(operation, "vscode-codex-chat");
      return output;
    };
    assert.equal(await clipboard._openWindowsVsCodeChatPane("0x0000A001", "vscode-codex-chat"), expected);
  }
});

for (const [mode, commandTitle] of [
  ["vscode-codex-chat", "Codex: Open Codex Sidebar"],
  ["vscode-antigravity", "Antigravity: Focus on Antigravity View"],
]) {
  test(
    `${mode} pane recovery rejects wrong windows, palettes, commands and input drift`,
    { skip: process.platform !== "win32" },
    () => checkPaneRecovery(mode, commandTitle)
  );
}

async function checkPaneRecovery(mode, commandTitle) {
  const clipboard = manager();
  let script;
  clipboard._runWindowsLookup = async (_command, args) => {
    script = args.at(-1);
    return "";
  };
  await clipboard._openWindowsVsCodeChatPane("A001", mode);
  // Execute the production decisions with only native/UI boundaries replaced.
  // These fixtures have no native keyboard or window-access capability.
  const execution = script
    .replace(/^Add-Type -AssemblyName System.Windows.Forms\r?\n/m, "")
    .replace(/Add-Type @"[\s\S]*?"@/, "")
    .replaceAll("[System.Windows.Automation.AutomationElement]::FromHandle($hwnd)", "$script:Root")
    .replaceAll("[System.Windows.Automation.AutomationElement]::FocusedElement", "$script:Focused")
    .replaceAll("[System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($element)", "$element.Parent")
    .replace("$element.Equals($root)", "($element.Id -eq $root.Id)")
    .replace("(Get-Process -Id $root.Current.ProcessId).ProcessName", "$script:ProcessName")
    .replace("[System.Windows.Forms.SendKeys]::SendWait('{F1}')", "Send-FixtureKey 'F1'")
    .replace("[System.Windows.Forms.SendKeys]::SendWait('{ESC}')", "Send-FixtureKey 'ESC'")
    .replaceAll("[DateTime]::UtcNow", "[FixtureClock]::Now")
    .replaceAll("exit 0", "return");
  assert.doesNotMatch(execution, /DllImport|System\.Windows\.Forms|::FromHandle|::FocusedElement|ControlViewWalker/);
  const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
public static class FixtureClock {
  public static int Tick;
  public static DateTime Now { get { Tick += 400; return new DateTime(2026,1,1).AddMilliseconds(Tick); } }
}
public static class CodexPaneFocus {
  public static IntPtr Foreground;
  public static int HeldKey;
  public static IntPtr GetForegroundWindow() { return Foreground; }
  public static short GetAsyncKeyState(int key) { return key == HeldKey ? unchecked((short)0x8000) : (short)0; }
}
"@
function Start-Sleep { param($Milliseconds) }
function New-Element($class, $parent, $id) {
  $element = [pscustomobject]@{ Current = [pscustomobject]@{ ClassName=$class; IsOffscreen=$false; IsEnabled=$true; IsKeyboardFocusable=$true; ProcessId=123; Name='' }; Parent=$parent; Id=$id }
  $element | Add-Member ScriptMethod GetRuntimeId { return @(42,$this.Id) }
  return $element
}
function Send-FixtureKey($key) {
  $script:Keys += $key
  switch ($key) {
    'F1' {
      if ($script:Scenario -ne 'no-palette') { $script:Focused = $script:Input }
    }
    'ESC' { $script:Focused = $script:Composer }
    default { throw 'Unexpected global input' }
  }
}
foreach ($scenario in @('match','recent','wrong-window','shift','ctrl','alt','left-win','right-win','wrong-process','existing-palette','no-palette','foreign-palette','dirty-input','duplicate-input','no-command','similar-command','duplicate-command','stale-palette','changed-query','window-drift','modifier-drift','missing-invoke','no-dismiss')) {
  $script:Scenario = $scenario
  [FixtureClock]::Tick = 0
  [CodexPaneFocus]::Foreground = [IntPtr]0xA001
  [CodexPaneFocus]::HeldKey = 0
  $script:ProcessName = 'Code'
  $script:Keys = @()
  $script:Queries = 0
  $script:Invokes = 0
  $script:Root = New-Element 'workbench' $null 1
  $script:Palette = New-Element 'quick-input-widget' $script:Root 2
  $script:Input = New-Element 'input' $script:Palette 3
  $script:Composer = New-Element 'composer' $script:Root 4
  $script:Focused = $script:Composer
  $script:Row = New-Element 'monaco-list-row' $script:Palette 5
  $script:Row.Current.Name = '${commandTitle}'
  $script:InputValue = [pscustomobject]@{ Current = [pscustomobject]@{ Value='>' } }
  $script:InputValue | Add-Member ScriptMethod SetValue {
    param($value)
    $script:Queries++
    $this.Current.Value = $value
    if ($script:Scenario -eq 'changed-query') { $this.Current.Value = '>something else' }
    if ($script:Scenario -eq 'window-drift') { [CodexPaneFocus]::Foreground = [IntPtr]0xB002 }
    if ($script:Scenario -eq 'modifier-drift') { [CodexPaneFocus]::HeldKey = 0x11 }
    if ($script:Scenario -eq 'stale-palette') {
      $script:Focused = New-Element 'quick-input-widget' $script:Root 99
    }
  }
  $script:Input | Add-Member ScriptMethod GetCurrentPattern { param($pattern) return $script:InputValue }
  $script:Invocation = [pscustomobject]@{}
  $script:Invocation | Add-Member ScriptMethod Invoke {
    $script:Invokes++
    if ($script:Scenario -ne 'no-dismiss') { $script:Focused = $script:Composer }
  }
  $script:Row | Add-Member ScriptMethod GetCurrentPattern {
    param($pattern)
    if ($script:Scenario -eq 'missing-invoke') { throw 'Pattern unavailable' }
    return $script:Invocation
  }
  $script:Palette | Add-Member ScriptMethod FindAll {
    param($scope,$condition)
    if ($condition.Value -eq [System.Windows.Automation.ControlType]::Edit.Id) {
      if ($script:Scenario -eq 'duplicate-input') { return @($script:Input,$script:Input) }
      return @($script:Input)
    }
    if ($script:Scenario -eq 'no-command') { return @() }
    if ($script:Scenario -eq 'duplicate-command') { return @($script:Row,$script:Row) }
    return @($script:Row)
  }
  switch ($scenario) {
    'recent' { $script:Row.Current.Name += ', recently used' }
    'wrong-window' { [CodexPaneFocus]::Foreground = [IntPtr]0xB002 }
    'shift' { [CodexPaneFocus]::HeldKey = 0x10 }
    'ctrl' { [CodexPaneFocus]::HeldKey = 0x11 }
    'alt' { [CodexPaneFocus]::HeldKey = 0x12 }
    'left-win' { [CodexPaneFocus]::HeldKey = 0x5B }
    'right-win' { [CodexPaneFocus]::HeldKey = 0x5C }
    'wrong-process' { $script:ProcessName = 'OtherApp' }
    'existing-palette' { $script:Focused = $script:Input }
    'foreign-palette' { $script:Palette.Parent = New-Element 'other-window' $null 11 }
    'dirty-input' { $script:InputValue.Current.Value = '>unrelated search' }
    'similar-command' { $script:Row.Current.Name += ' and New Chat' }
  }
  $receipt = (& { ${execution} }) -join ','
  '{0}:{1}:{2}:{3}:{4}' -f $scenario,$script:Queries,$script:Invokes,($script:Keys -join '+'),$receipt
}
`], { encoding: "utf8", windowsHide: true, timeout: 10000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  const outcomes = result.stdout.trim().split(/\r?\n/);
  assert.deepEqual(outcomes, [
    "match:1:1:F1:OPENED",
    "recent:1:1:F1:OPENED",
    ...["wrong-window", "shift", "ctrl", "alt", "left-win", "right-win", "wrong-process", "existing-palette"].map(reason => `${reason}:0:0::`),
    "no-palette:0:0:F1:",
    "foreign-palette:0:0:F1:",
    "dirty-input:0:0:F1+ESC:",
    "duplicate-input:0:0:F1+ESC:",
    "no-command:1:0:F1+ESC:",
    "similar-command:1:0:F1+ESC:",
    "duplicate-command:1:0:F1+ESC:",
    "stale-palette:1:0:F1:",
    "changed-query:1:0:F1+ESC:",
    "window-drift:1:0:F1:",
    "modifier-drift:1:0:F1:",
    "missing-invoke:1:0:F1+ESC:",
    "no-dismiss:1:1:F1+ESC:",
  ]);
}
