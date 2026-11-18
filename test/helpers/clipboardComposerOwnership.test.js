const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");

// Run the production candidate selector against synthetic UIA elements. No
// foreground, keyboard, clipboard or mouse API is available in this harness.
test(
  "composer ownership survives conversation titles and rejects foreign fields",
  {
    skip: process.platform !== "win32",
  },
  async () => {
    let script;
    const modulePath = require.resolve("../../src/helpers/clipboard");
    delete require.cache[modulePath];
    const load = Module._load;
    Module._load = function (request, parent, main) {
      if (request === "electron") return {};
      if (request === "child_process")
        return {
          ...childProcess,
          spawn: (_cmd, args) => {
            script = args.at(-1);
            const child = new EventEmitter();
            process.nextTick(() => child.emit("close", 0));
            return child;
          },
        };
      return load.call(this, request, parent, main);
    };
    let Manager;
    try {
      Manager = require(modulePath);
    } finally {
      Module._load = load;
    }
    const manager = Object.create(Manager.prototype);
    manager.safeLog = () => {};
    await manager._focusWindowsVsCodeChatComposer("A001");
    const context = script
      .slice(
        script.indexOf("function Get-ElementContext"),
        script.indexOf("function Select-TargetTab")
      )
      .replace("$walker.GetParent($current)", "$current.Parent");
    const selectionStart = script.indexOf(
      "switch ($targetMode)",
      script.indexOf("$tabDetail = Select-TargetTab")
    );
    const selection = script.slice(
      selectionStart,
      script.indexOf("if ($null -eq $match)", selectionStart)
    );
    const result = childProcess.spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
function New-Element($name, $class, $id, $kind, $parent, $url = '') {
  $el = [pscustomobject]@{ Parent=$parent; Url=$url; Current=[pscustomobject]@{
    Name=$name; ClassName=$class; AutomationId=$id; ControlType=$kind;
    IsEnabled=$true; IsKeyboardFocusable=$true; IsOffscreen=$false
  }}
  $el | Add-Member ScriptMethod TryGetCurrentPattern {
    param($pattern, $value)
    if (-not $this.Url) { return $false }
    $value.Value = [pscustomobject]@{ Current=[pscustomobject]@{ Value=$this.Url }}
    return $true
  }
  return $el
}
$doc = [System.Windows.Automation.ControlType]::Document
$edit = [System.Windows.Automation.ControlType]::Edit
$group = [System.Windows.Automation.ControlType]::Group
${context}
$cases = @(
  @('codex-title', 'vscode-codex-chat', 'Codex', 'Take over Claude Copilot Cursor orchestration', 'Ask for follow-up changes', 'ProseMirror', '', '', $true),
  @('claude-title', 'vscode-claude-code', 'Claude Code', 'Review Codex and Cursor', 'Message input', 'messageInput', '', '', $true),
  @('foreign-frame', 'vscode-codex-chat', 'Claude Code', 'Codex', 'Ask for follow-up changes', 'ProseMirror', '', '', $false),
  @('unknown-frame', 'vscode-codex-chat', 'Other app', 'Codex', 'Ask for follow-up changes', 'ProseMirror', '', '', $false),
  @('no-owner', 'vscode-codex-chat', '', 'Codex', 'Ask for follow-up changes', 'ProseMirror', '', '', $false),
  @('draft-as-name', 'vscode-codex-chat', 'Codex', 'Claude', 'Discuss Claude', 'ProseMirror', '', '', $true),
  @('settings-field', 'vscode-codex-chat', 'Codex', 'Claude', 'Branch name', 'text-input', '', '', $false),
  @('title-is-not-owner', 'vscode-codex-chat', '', 'Codex', 'Message', 'ProseMirror', '', '', $false),
  @('search', 'vscode-codex-chat', 'Codex', 'Claude', 'Search Codex', 'ProseMirror', '', '', $false),
  @('terminal', 'vscode-codex-chat', 'Codex', 'Claude', 'Ask Codex', 'xterm-helper-textarea', '', '', $false),
  @('editor', 'vscode-codex-chat', 'Codex', 'Claude', 'Ask Codex', 'native-edit-context', '', '', $false),
  @('question', 'vscode-codex-chat', 'Codex', 'Claude', 'Ask Codex', 'ProseMirror', '@container/request-card', '', $false),
  @('foreign-url', 'vscode-codex-chat', 'Codex', 'Codex', 'Ask Codex', 'ProseMirror', '', 'vscode-webview://id/index.html?extensionId=anthropic.claude-code', $false),
  @('owned-url', 'vscode-codex-chat', '', 'Claude', 'Ask for follow-up changes', 'ProseMirror', '', 'vscode-webview://id/index.html?extensionId=openai.chatgpt', $true),
  @('unknown-url', 'vscode-codex-chat', 'Codex', 'Codex', 'Ask Codex', 'ProseMirror', '', 'vscode-webview://id/index.html?extensionId=other.chat', $false)
)
foreach ($case in $cases) {
  $targetMode = $case[1]
  $root = New-Element 'Codex Claude workspace' 'monaco-workbench' '' $group $null
  $parent = $root
  if ($case[2]) { $parent = New-Element $case[2] '' 'active-frame' $doc $parent }
  $parent = New-Element $case[3] '' 'RootWebArea' $doc $parent $case[7]
  $parent = New-Element '' $case[6] '' $group $parent
  $field = New-Element $case[4] $case[5] '' $edit $parent
  $fields = [pscustomobject]@{ Count=1; Field=$field }
  $fields | Add-Member ScriptMethod Item { param($i) $this.Field }
  $root | Add-Member NoteProperty Fields $fields
  $root | Add-Member ScriptMethod FindAll { param($scope, $condition) $this.Fields }
  ${selection}
  [pscustomobject]@{ name=$case[0]; expected=$case[8]; accepted=($null -ne $match) } | ConvertTo-Json -Compress
}
`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 10000 }
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    const cases = result.stdout.trim().split(/\r?\n/).map(JSON.parse);
    assert.equal(cases.length, 15);
    for (const scenario of cases) assert.equal(scenario.accepted, scenario.expected, scenario.name);
  }
);
