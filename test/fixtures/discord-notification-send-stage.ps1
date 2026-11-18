param()
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
# No production main body, processes, windows, clipboard, or native input runs.
# Only the production authorization and final-submit functions are evaluated.
Add-Type @'
public static class NotificationWindow {
  public static int Foreground = 7;
  public static int Modifier = 0;
  public static int GetForegroundWindow() { return Foreground; }
  public static int GetAsyncKeyState(int key) { return key == Modifier ? 0x8000 : 0; }
}
'@
$tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($env:NOTIFICATION_HELPER_TEST,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw 'Helper parse failed' }
foreach ($name in @('Authorize', 'AssertComposerInput', 'DraftMatches', 'SubmitVerifiedMessage')) {
  $fn=$ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name},$true)
  if (-not $fn) { throw "Missing production function $name" }
  . ([scriptblock]::Create($fn.Extent.Text))
}
# Use the production stdin reader: Authorize waits on it with a timeout.
$reader=$ast.Find({param($node) $node -is [System.Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -eq '$script:stdin'},$true)
if (-not $reader) { throw 'Missing production stdin reader' }
. ([scriptblock]::Create($reader.Extent.Text))
$payload = $script:stdin.ReadLine() | ConvertFrom-Json
$script:entered = $false
$script:sent = $false
$script:stage = 'fixture'
$edit = [pscustomobject]@{ RuntimeId = @(42,7) }
$edit | Add-Member -MemberType ScriptMethod -Name GetRuntimeId -Value { return $this.RuntimeId }
$value = [pscustomobject]@{Current=[pscustomobject]@{Value=[string]$payload.text}}
function FocusedComposer { return $edit }
function Refresh {
  $script:messageIds = @('prior-message')
  switch ($payload.scenario) {
    'foreground_changes_during_refresh' { [NotificationWindow]::Foreground = 8 }
    'composer_changes_during_refresh' { $edit.RuntimeId = @(42,8) }
    'modifier_held' { [NotificationWindow]::Modifier = 0x11 }
    'draft_changes_during_refresh' { $value.Current.Value = 'user draft' }
    'draft_case_changes_during_refresh' { $value.Current.Value = ([string]$payload.text).ToLowerInvariant() }
  }
}
function SendMessageEnter { $script:entered = $true }
try {
  Authorize 'prepare_send'
  Authorize 'set_draft'
  SubmitVerifiedMessage $edit $value ([string]$payload.text) '42.7' 7
  @{success=$true; entered=$entered; sent=$sent} | ConvertTo-Json -Compress
} catch {
  @{success=$false; uncertain=$sent; entered=$entered; errorCode=$stage; reason= $(if ($stage -like 'authorize_*') {$authorizationFailure} else {'operation_not_verified'})} | ConvertTo-Json -Compress
}
