const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
const {
  QUESTION_ROUTE_TTL_MS,
  isCodexQuestionTarget,
  questionTargetSignature,
} = require("../../src/helpers/windowsCodexQuestion");

const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
function handler(name) {
  const match = source.match(
    new RegExp(`ipcMain\\.handle\\("${name}", ([\\s\\S]*?)\\n    \\}\\);`)
  );
  assert.ok(match, `Missing production ${name} handler`);
  return `${match[1]}\n}`
    .replace(/^async \(([^)]*)\) =>/, "async function ($1)")
    .replace(/^\(([^)]*)\) =>/, "function ($1)");
}

function harness() {
  const session = new HandsFreeSession();
  const env = {
    OPENWHISPR_AUTO_SUBMIT_VSCODE: "true",
    OPENWHISPR_AUTO_SUBMIT_TARGET_MODE: "vscode-codex-chat",
    OPENWHISPR_AUTO_SUBMIT_TARGET_EXES: "code.exe",
  };
  const calls = [];
  const preparations = [];
  const logs = [];
  const frame = {};
  const contents = { mainFrame: frame };
  const event = { sender: contents, senderFrame: frame };
  const captured = { kind: "win-hwnd", id: "000000000000a001" };
  const context = {
    windowManager: { mainWindow: { webContents: contents, isDestroyed: () => false } },
    selectionManager: { getWinTarget: async () => captured },
    clipboardManager: {
      prepareWindowsCodexQuestion: async (hwnd, options) => {
        assert.equal(await options.validate(), true);
        preparations.push(hwnd);
        return {
          success: true,
          identity: "a".repeat(64),
          foregroundWindow: "a001",
          targetWindow: hwnd,
        };
      },
      focusWindowsCodexQuestion: async (hwnd, options) => {
        assert.equal(await options.validate(), true);
        assert.equal(options.identity, "a".repeat(64));
        assert.equal(options.expectedForegroundWindow, "a001");
        calls.push({ hwnd, text: options.expectedQuestionText });
        return { success: true, questionFocused: true };
      },
      clearWindowsCodexQuestionRoute() {
        this.codexQuestionRoute = null;
      },
    },
    autoFocusQuestionsEnabled: true,
    _questionFocusGeneration: 0,
  };
  const globals = {
    handsFreeSession: session,
    QUESTION_ROUTE_TTL_MS,
    isCodexQuestionTarget: () => isCodexQuestionTarget(env),
    questionTargetSignature: () => questionTargetSignature(env),
    Set,
    Map,
    Date,
    debugLogger: { info: (...args) => logs.push(args) },
  };
  const focus = vm.runInNewContext(`(${handler("focus-readback-question")})`, globals);
  const prepare = vm.runInNewContext(`(${handler("prepare-readback-question")})`, globals);
  const setting = vm.runInNewContext(`(${handler("set-auto-focus-questions")})`, globals);
  const create = (id = "call-1", type = "question") => {
    const received = session.receive("codex", {
      text: "Which fixture should be used? One or two.",
      sessionId: "conversation-1",
      sourceEventId: `codex-question:conversation-1:${id}`,
      responseType: type,
    });
    const item = session.find(received);
    Object.assign(item, { questionPrompt: "Which fixture should be used?", questionCount: 1 });
    return item;
  };
  const item = create();
  session.ack(item, "reading");
  return {
    session,
    env,
    calls,
    preparations,
    logs,
    context,
    event,
    item,
    create,
    prepare: (id = item.id, sender = event) => prepare.call(context, sender, id),
    focusPrepared: (id = item.id, sender = event) => focus.call(context, sender, id),
    focus: async (id = item.id, sender = event) => {
      const prepared = await prepare.call(context, sender, id);
      return prepared.success ? focus.call(context, sender, id) : prepared;
    },
    setting: (enabled, sender = event) => setting.call(context, sender, enabled),
  };
}

test("production automatic focus resolves the actual reading question and permits one focus attempt", async () => {
  const h = harness();
  assert.equal((await h.focus()).success, true);
  assert.deepEqual(h.calls, [{ hwnd: "000000000000a001", text: "Which fixture should be used?" }]);
  assert.equal((await h.focus()).blocked, true);
  assert.equal(h.calls.length, 1);
});

test("main ticket focuses the verified Code window while retaining the captured non-Code target guard", async () => {
  const h = harness();
  h.context.selectionManager.getWinTarget = async () => ({ kind: "win-hwnd", id: "0005066C" });
  h.context.clipboardManager.prepareWindowsCodexQuestion = async (_hwnd, options) => {
    assert.equal(await options.validate(), true);
    return {
      success: true,
      identity: "a".repeat(64),
      foregroundWindow: "a001",
      targetWindow: "B0BF6",
    };
  };
  assert.equal((await h.prepare()).success, true);
  assert.equal((await h.focusPrepared()).success, true);
  assert.equal(h.calls[0].hwnd, "B0BF6");
});

test("a question answered during readback cannot reclaim dictation when playback finishes", async () => {
  const h = harness();
  assert.equal((await h.prepare()).success, true);
  h.item.questionAnswered = true;
  assert.equal((await h.focusPrepared()).blocked, true);
  assert.equal(h.calls.length, 0);
});

test("preparation failures log bounded reason codes without prompt or native diagnostics", async () => {
  for (const [error, expected] of [
    ["question_prompt_mismatch", "question_prompt_mismatch"],
    ["Private native detail: Which fixture should be used?", "question_probe_not_verified"],
  ]) {
    const h = harness();
    h.context.clipboardManager.prepareWindowsCodexQuestion = async () => ({
      success: false,
      error,
    });
    const result = await h.prepare();
    assert.equal(result.error, expected);
    assert.equal(h.logs.length, 1);
    assert.equal(h.logs[0][1].reason, expected);
    assert.equal(JSON.stringify(h.logs).includes(h.item.questionPrompt), false);
    assert.equal(JSON.stringify(h.logs).includes("Private native detail"), false);
  }
});

test("automatic focus rejects untrusted senders and malformed or unknown inbox IDs", async () => {
  const h = harness();
  for (const sender of [
    { sender: {} },
    { ...h.event, senderFrame: {} },
    { sender: h.event.sender },
  ])
    assert.equal((await h.focus(h.item.id, sender)).blocked, true);
  for (const id of [null, {}, "", "x".repeat(129), "unknown"])
    assert.equal((await h.focus(id)).blocked, true);
  assert.equal(h.calls.length, 0);
});

test("automatic focus rejects stale, historical, unbound, wrong-kind, and nonreading questions", async () => {
  for (const update of [
    { receivedAt: Date.now() - QUESTION_ROUTE_TTL_MS - 1000 },
    { receivedAt: Date.now() + 60000 },
    { recovered: true },
    { remoteDelivery: true },
    { attempt: 2 },
    { questionCount: 2 },
    { questionCount: undefined },
    { questionPrompt: "" },
    { questionPrompt: {} },
    { kind: "claude-code" },
    { responseType: "final" },
    { sourceEventId: "unbound" },
    { status: "read" },
    { status: "skipped" },
  ]) {
    const h = harness();
    Object.assign(h.item, update);
    assert.equal((await h.focus()).blocked, true, JSON.stringify(update));
    assert.equal(h.calls.length, 0);
  }
});

test("a replacement question, newer final, different selected conversation, or changed speaker blocks focus", async () => {
  for (const change of [
    (h) => h.create("call-2"),
    (h) => h.create("turn-final", "final"),
    (h) => {
      h.session.selectedConversation = "another-conversation";
    },
    (h) => {
      h.session.readingRef = { id: "another-item", attempt: 1 };
    },
  ]) {
    const h = harness();
    change(h);
    assert.equal((await h.focus()).blocked, true);
    assert.equal(h.calls.length, 0);
  }
});

test("opt-out and target switches during captured-target resolution prevent native focus", async () => {
  for (const change of [
    (h) => h.setting(false),
    (h) => {
      h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = "vscode-claude-code";
    },
    (h) => h.session.skip(h.item.id),
  ]) {
    const h = harness();
    let release;
    h.context.selectionManager.getWinTarget = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    const pending = h.focus();
    change(h);
    release({ kind: "win-hwnd", id: "A001" });
    assert.equal((await pending).blocked, true);
    assert.equal(h.calls.length, 0);
  }
});

test("an unknown captured window cannot select the sole unrelated Code window", async () => {
  const h = harness();
  h.context.selectionManager.getWinTarget = async () => null;
  assert.equal((await h.focus()).blocked, true);
  assert.equal(h.calls.length, 0);
});

test("post-speech focus requires the prepared identity and rejects target changes during narration", async () => {
  const h = harness();
  assert.equal((await h.focusPrepared()).blocked, true);
  assert.equal((await h.prepare()).success, true);
  assert.equal(h.preparations.length, 1);
  h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = "vscode-claude-code";
  assert.equal((await h.focusPrepared()).blocked, true);
  assert.equal(h.calls.length, 0);
});

test("a question deferred before focus can prepare again after resumed narration and focus only once", async () => {
  const h = harness();
  assert.equal((await h.prepare()).success, true);
  h.session.ack(h.item, "pending");
  assert.equal((await h.focusPrepared()).blocked, true);
  h.session.ack(h.item, "reading");
  assert.equal((await h.prepare()).success, true);
  assert.equal((await h.focusPrepared()).success, true);
  assert.equal(h.preparations.length, 2);
  assert.equal(h.calls.length, 1);
  assert.equal((await h.prepare()).blocked, true);
  assert.equal((await h.focusPrepared()).blocked, true);
});

test("changing the captured window or conversation filter during narration invalidates preparation", async () => {
  for (const change of [
    (h) => {
      h.context.selectionManager.getWinTarget = async () => ({ kind: "win-hwnd", id: "B002" });
    },
    (h) => {
      h.session.selectedConversation = h.item.conversationId;
    },
    (h) => h.setting(false),
  ]) {
    const h = harness();
    assert.equal((await h.prepare()).success, true);
    change(h);
    assert.equal((await h.focusPrepared()).blocked, true);
    assert.equal(h.calls.length, 0);
  }
});

test("main opt-out is strict, frame-bound, cancels automatic routes and preserves manual routes", () => {
  const h = harness();
  assert.equal(h.setting("false").success, false);
  assert.equal(h.setting(false, { sender: {} }).success, false);
  assert.equal(h.context.autoFocusQuestionsEnabled, true);
  h.context.clipboardManager.codexQuestionRoute = { automatic: false };
  assert.equal(h.setting(false).success, true);
  assert.equal(h.context.clipboardManager.codexQuestionRoute.automatic, false);
  h.context.clipboardManager.codexQuestionRoute = { automatic: true };
  assert.equal(h.setting(false).success, true);
  assert.equal(h.context.clipboardManager.codexQuestionRoute, null);
  assert.equal(h.context._questionFocusGeneration, 1);
  assert.equal(h.setting(true).success, true);
  assert.equal(h.context._questionFocusGeneration, 2);
});

test(
  "production native preparation preserves drafts while verifying prompt hashes, identities and exact sidebar reveal",
  { skip: process.platform !== "win32" },
  () => {
    const native = fs.readFileSync(
      require.resolve("../../src/helpers/windows-codex-question.ps1"),
      "utf8"
    );
    const execution = native
      .slice(native.indexOf("function Show-QuestionSidebar"))
      .replace(
        "[System.Windows.Automation.AutomationElement]::FromHandle($hwnd)",
        "$script:FixtureRoot"
      );
    const result = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
public static class QuestionWindow {
  public static int ForegroundCalls;
  public static IntPtr GetForegroundWindow() { return new IntPtr(40961); }
  public static bool SetForegroundWindow(IntPtr hwnd) { ForegroundCalls++; return true; }
  public static bool IsIconic(IntPtr hwnd) { return false; }
  public static bool ShowWindowAsync(IntPtr hwnd, int mode) { throw new Exception("No window layout mutation expected"); }
  public static uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid) { pid=1; return 1; }
}
"@
function Get-Process { return [pscustomobject]@{ProcessName='Code'} }
function New-Collection($items) {
  $collection=[pscustomobject]@{Values=@($items); Count=@($items).Count}
  $collection | Add-Member ScriptMethod Item { param($index) return $this.Values[$index] }
  return $collection
}
$script:Field=[pscustomobject]@{Current=[pscustomobject]@{HasKeyboardFocus=$true}}
$script:Field | Add-Member ScriptMethod SetFocus { $script:FocusCalls++ }
$script:Field | Add-Member ScriptMethod TryGetCurrentPattern {
  param($pattern, [ref]$value)
  if ($script:Scenario -eq 'probe-draft-unknown') { return $false }
  $draft=if ($script:Scenario -eq 'probe-draft') { 'Existing answer' } else { '' }
  $value.Value=[pscustomobject]@{Current=[pscustomobject]@{Value=$draft}}
  return $true
}
$script:SidebarButton=[pscustomobject]@{Current=[pscustomobject]@{Name='Open Codex Sidebar'; IsEnabled=$true; IsOffscreen=$false}}
$script:SidebarButton | Add-Member ScriptMethod TryGetCurrentPattern {
  param($pattern,[ref]$value)
  if ($script:Scenario -eq 'probe-hidden-no-invoke') { return $false }
  $invoke=[pscustomobject]@{}
  $invoke | Add-Member ScriptMethod Invoke { $script:RevealCalls++; $script:Visible=$true }
  $value.Value=$invoke
  return $true
}
$script:FixtureRoot=[pscustomobject]@{}
$script:FixtureRoot | Add-Member ScriptMethod FindAll {
  param($scope,$condition)
  $buttons=if ($script:Scenario -eq 'probe-hidden-ambiguous') { @($script:SidebarButton,$script:SidebarButton) } else { @($script:SidebarButton) }
  return New-Collection $buttons
}
function Get-QuestionCandidates($root) {
  $script:Probes++
  if (-not $script:Visible) { return @() }
  $id=if ($script:Scenario -eq 'focus-changed' -and $script:Probes -gt 1) { '${"c".repeat(64)}' } else { '${"a".repeat(64)}' }
  $hash=if ($script:Scenario -eq 'probe-wrong-prompt' -or ($script:Scenario -eq 'focus-prompt-changed' -and $script:Probes -gt 1)) { '${"c".repeat(64)}' } else { '${"b".repeat(64)}' }
  return [pscustomobject]@{Element=$script:Field; Identity=$id; PromptHash=$hash}
}
foreach ($scenario in @('probe-visible','probe-hidden','probe-hidden-ambiguous','probe-hidden-no-invoke','probe-wrong-prompt','probe-draft','probe-draft-unknown','focus-valid','focus-stale','focus-changed','focus-prompt-changed','focus-foreground-changed')) {
  $script:Scenario=$scenario
  $script:Probes=0
  $script:FocusCalls=0
  $script:RevealCalls=0
  [QuestionWindow]::ForegroundCalls=0
  $script:Visible=($scenario -notlike 'probe-hidden*')
  $TargetWindow='A001'
  $Action=if ($scenario -like 'probe*') { 'probe' } else { 'focus' }
  $ExpectedIdentity=if ($scenario -eq 'focus-stale') { '${"d".repeat(64)}' } elseif ($Action -eq 'focus') { '${"a".repeat(64)}' } else { '' }
  $ExpectedPromptHash='${"b".repeat(64)}'
  $ExpectedForegroundWindow=if ($scenario -eq 'focus-foreground-changed') { 'B002' } else { 'A001' }
  $output=& { ${execution} }
  $json=$output | ConvertFrom-Json
  '{0}:{1}:{2}:{3}:{4}:{5}' -f $scenario,$json.success,$script:FocusCalls,$script:RevealCalls,[QuestionWindow]::ForegroundCalls,$json.error
}
`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 15000 }
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/), [
      "probe-visible:True:0:0:0:",
      "probe-hidden:True:0:1:0:",
      "probe-hidden-ambiguous:False:0:0:0:question_missing_or_ambiguous",
      "probe-hidden-no-invoke:False:0:0:0:question_missing_or_ambiguous",
      "probe-wrong-prompt:False:0:0:0:question_prompt_mismatch",
      "probe-draft:True:0:0:0:",
      "probe-draft-unknown:True:0:0:0:",
      "focus-valid:True:1:0:1:",
      "focus-stale:False:0:0:0:question_changed",
      "focus-changed:False:1:0:1:question_changed",
      "focus-prompt-changed:False:1:0:1:question_prompt_mismatch",
      "focus-foreground-changed:False:0:0:0:question_foreground_changed",
    ]);
  }
);

test(
  "automatic native paste appends at the end without replacing a draft and revalidates after navigation",
  { skip: process.platform !== "win32" },
  () => {
    const native = fs.readFileSync(
      require.resolve("../../src/helpers/windows-codex-question.ps1"),
      "utf8"
    );
    const execution = native
      .slice(native.indexOf("function Confirm-QuestionModifiers"))
      .replace(
        "[System.Windows.Automation.AutomationElement]::FromHandle($hwnd)",
        "$script:FixtureRoot"
      )
      .replaceAll("[System.Windows.Forms.SendKeys]::SendWait(", "Send-FixtureKeys(");
    const result = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
$ErrorActionPreference='Stop'
Add-Type @"
using System;
public static class QuestionWindow {
  public static bool LostForeground;
  public static bool ModifierDown;
  public static IntPtr GetForegroundWindow() { return LostForeground ? IntPtr.Zero : new IntPtr(40961); }
  public static bool SetForegroundWindow(IntPtr hwnd) { return true; }
  public static bool IsIconic(IntPtr hwnd) { return false; }
  public static bool ShowWindowAsync(IntPtr hwnd, int mode) { throw new Exception("No layout changes"); }
  public static uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid) { pid=1; return 1; }
  public static short GetAsyncKeyState(int key) { return ModifierDown ? short.MinValue : (short)0; }
}
"@
function Get-Process { return [pscustomobject]@{ProcessName='Code'} }
function Send-FixtureKeys($keys) {
  $script:Keys.Add($keys)
  if ($keys -ceq '^{END}') {
    $script:CaretAtEnd=$true
    if ($script:Scenario -eq 'modifier-after') { [QuestionWindow]::ModifierDown=$true }
    if ($script:Scenario -eq 'foreground-after') { [QuestionWindow]::LostForeground=$true }
    if ($script:Scenario -eq 'focus-after') { $script:Field.Current.HasKeyboardFocus=$false }
  } elseif ($keys -ceq '^v') {
    if (-not $script:CaretAtEnd) { throw 'Draft selection would have been replaced' }
    $script:Draft+=' Spoken answer.'
  } else { throw 'Unexpected key (including Enter)' }
}
function Get-QuestionCandidates($root) {
  $script:Probes++
  $identity=if ($script:Scenario -eq 'identity-after' -and $script:Probes -ge 3) { '${"b".repeat(64)}' } else { '${"a".repeat(64)}' }
  return [pscustomobject]@{Element=$script:Field; Identity=$identity}
}
$script:FixtureRoot=[pscustomobject]@{}
$script:Field=[pscustomobject]@{Current=[pscustomobject]@{HasKeyboardFocus=$true}}
$script:Field | Add-Member ScriptMethod SetFocus { }
foreach ($scenario in @('append','modifier-before','modifier-after','foreground-after','focus-after','identity-after')) {
  $script:Scenario=$scenario
  $script:Probes=0
  $script:Keys=New-Object 'System.Collections.Generic.List[string]'
  $script:Draft='Existing draft.'
  $script:CaretAtEnd=$false
  $script:Field.Current.HasKeyboardFocus=$true
  [QuestionWindow]::LostForeground=$false
  [QuestionWindow]::ModifierDown=($scenario -eq 'modifier-before')
  $TargetWindow='A001'
  $Action='paste'
  $AppendAtEnd=$true
  $ExpectedIdentity='${"a".repeat(64)}'
  $ExpectedPromptHash=''
  $ExpectedForegroundWindow=''
  $json=(& { ${execution} }) | ConvertFrom-Json
  '{0}:{1}:{2}:{3}:{4}' -f $scenario,$json.success,($script:Keys -join ','),$script:Draft,$json.error
}
`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 15000 }
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/), [
      "append:True:^{END},^v:Existing draft. Spoken answer.:",
      "modifier-before:False::Existing draft.:question_modifier_key_down",
      "modifier-after:False:^{END}:Existing draft.:question_modifier_key_down",
      "foreground-after:False:^{END}:Existing draft.:question_focus_lost",
      "focus-after:False:^{END}:Existing draft.:question_focus_lost",
      "identity-after:False:^{END}:Existing draft.:question_changed",
    ]);
  }
);

test(
  "automatic native submission requires a matching insertion receipt before one Enter and holds uncertain outcomes",
  { skip: process.platform !== "win32" },
  () => {
    const { createHash } = require("node:crypto");
    const native = fs.readFileSync(
      require.resolve("../../src/helpers/windows-codex-question.ps1"),
      "utf8"
    );
    const execution = native
      .slice(native.indexOf("function Confirm-QuestionModifiers"))
      .replace(
        "[System.Windows.Automation.AutomationElement]::FromHandle($hwnd)",
        "$script:FixtureRoot"
      )
      .replaceAll("[System.Windows.Forms.SendKeys]::SendWait(", "Send-FixtureKeys(");
    const hash = createHash("sha256").update("Alpha").digest("hex");
    const result = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
public static class QuestionWindow {
  public static bool LostForeground;
  public static bool ModifierDown;
  public static IntPtr GetForegroundWindow() { return LostForeground ? IntPtr.Zero : new IntPtr(40961); }
  public static bool SetForegroundWindow(IntPtr hwnd) { return true; }
  public static bool IsIconic(IntPtr hwnd) { return false; }
  public static bool ShowWindowAsync(IntPtr hwnd, int mode) { return true; }
  public static uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid) { pid=1; return 1; }
  public static short GetAsyncKeyState(int key) { return ModifierDown ? short.MinValue : (short)0; }
}
"@
function Start-Sleep { param($Milliseconds) }
function Get-Process { return [pscustomobject]@{ProcessName='Code'} }
function Send-FixtureKeys($keys) {
  $script:Keys.Add($keys)
  if ($keys -ceq '^v') {
    $script:Pasted=$true
    switch ($script:Scenario) {
      'no-change' {}
      'wrong-text' { $script:Draft+='Beta ' }
      'placeholder' { $script:Draft='Alpha ' }
      default { $script:Draft+='Alpha ' }
    }
    if ($script:Scenario -eq 'foreground-after-paste') { [QuestionWindow]::LostForeground=$true }
    if ($script:Scenario -eq 'modifier-after-paste') { [QuestionWindow]::ModifierDown=$true }
  } elseif ($keys -ceq '{ENTER}') {
    if (-not $script:Pasted) { throw 'Enter preceded paste' }
    $script:QuestionGone=($script:Scenario -ne 'submit-uncertain')
  } elseif ($keys -cne '^{END}') { throw 'Unexpected key' }
}
function Get-QuestionCandidates($root) {
  if ($script:QuestionGone) { return @() }
  $script:CandidateProbes++
  if ($script:Scenario -eq 'late-edit' -and $script:CandidateProbes -ge 5) { $script:Draft='A different late answer' }
  $identity=if ($script:Pasted -and $script:Scenario -eq 'identity-after-paste') { '${"b".repeat(64)}' } else { '${"a".repeat(64)}' }
  return [pscustomobject]@{Element=$script:Field; Identity=$identity}
}
$script:FixtureRoot=[pscustomobject]@{}
$script:Field=[pscustomobject]@{Current=[pscustomobject]@{HasKeyboardFocus=$true}}
$script:Field | Add-Member ScriptMethod SetFocus { }
$script:Field | Add-Member ScriptMethod TryGetCurrentPattern {
  param($pattern,[ref]$value)
  if ($script:Scenario -eq 'unavailable') { return $false }
  $value.Value=[pscustomobject]@{Current=[pscustomobject]@{Value=$script:Draft}}
  return $true
}
foreach ($scenario in @('append-submit','placeholder','wrong-text','no-change','unavailable','foreground-after-paste','modifier-after-paste','identity-after-paste','late-edit','submit-uncertain')) {
  $script:Scenario=$scenario
  $script:CandidateProbes=0
  $script:Draft=if ($scenario -eq 'placeholder') { 'A UIA placeholder' } elseif ($scenario -eq 'no-change') { 'Existing. Alpha' } else { 'Existing. ' }
  $script:Keys=New-Object 'System.Collections.Generic.List[string]'
  $script:Pasted=$false
  $script:QuestionGone=$false
  [QuestionWindow]::LostForeground=$false
  [QuestionWindow]::ModifierDown=$false
  $TargetWindow='A001'
  $Action='paste'
  $AppendAtEnd=$true
  $SubmitAnswer=$true
  $ExpectedIdentity='${"a".repeat(64)}'
  $ExpectedPromptHash=''
  $ExpectedForegroundWindow=''
  $ExpectedAnswerHash='${hash}'
  $ExpectedAnswerLength=5
  $json=(& { ${execution} }) | ConvertFrom-Json
  '{0}:{1}:{2}:{3}:{4}:{5}:{6}' -f $scenario,$json.success,($script:Keys -join ','),$script:Draft,$json.pasted,$json.submitted,$json.error
}
`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 15000 }
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/), [
      "append-submit:True:^{END},^v,{ENTER}:Existing. Alpha :True:True:",
      "placeholder:True:^{END},^v,{ENTER}:Alpha :True:True:",
      "wrong-text:False:^{END},^v:Existing. Beta :False:False:question_paste_unconfirmed",
      "no-change:False:^{END},^v:Existing. Alpha:False:False:question_paste_unconfirmed",
      "unavailable:False:^{END},^v:Existing. Alpha :False:False:question_receipt_unavailable",
      "foreground-after-paste:False:^{END},^v:Existing. Alpha :False:False:question_focus_lost",
      "modifier-after-paste:False:^{END},^v:Existing. Alpha :False:False:question_modifier_key_down",
      "identity-after-paste:False:^{END},^v:Existing. Alpha :False:False:question_changed",
      "late-edit:False:^{END},^v:A different late answer:True:False:question_paste_unconfirmed",
      "submit-uncertain:False:^{END},^v,{ENTER}:Existing. Alpha :True:False:question_submit_unconfirmed",
    ]);
  }
);
