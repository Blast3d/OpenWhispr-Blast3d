param([string]$HelperPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$parsed = [System.Management.Automation.Language.Parser]::ParseFile($HelperPath, [ref]$null, [ref]$null)
foreach ($name in 'Visible','LeaveOwnedConnection') {
  $fn = $parsed.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $_.Name -eq $name }
  if (-not $fn) { throw 'Missing production function' }
  . ([scriptblock]::Create($fn.Extent.Text))
}
function Start-Sleep {}
function FakeButton([string]$name) {
  $current = [pscustomobject]@{ ControlType=[System.Windows.Automation.ControlType]::Button;IsEnabled=$true;IsOffscreen=$false;Name=$name }
  $b = [pscustomobject]@{ Current=$current;Cached=$current }
  $b | Add-Member ScriptMethod GetRuntimeId { return @(56, $script:lastId) }
  $b | Add-Member ScriptMethod GetCurrentPattern { return $this }
  $b | Add-Member ScriptMethod Invoke {
    if ($this.Current.Name -ne 'Disconnect') { throw 'Wrong button' }
    $script:clicks++
  }
  return $b
}
function AccountElements { return $script:panel }
function CallState {
  if ($script:clicks -and $script:leaves) { return @{status='idle';reason='no_local_call'} }
  return $script:state
}
function Authorize($stage) {
  if ($stage -ne 'finish_call') { throw 'Wrong grant' }
  $script:grants++
  $script:authorizationExpiresAt = if ($script:expired) { 0 } else { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()+250 }
  if ($script:change) { $script:lastId++ }
  if ($script:hide) { $script:panel[1].Current.IsOffscreen=$true }
  if ($script:revoke) { throw 'revoked' }
}
function Case($name,$expected,$clicks,$grants,[scriptblock]$setup) {
  $script:clicks=0; $script:grants=0; $script:change=$false; $script:revoke=$false
  $script:leaves=$true; $script:hide=$false; $script:expired=$false
  $script:lastId=78
  $script:startup=@{processId=12;handle=34}
  $script:payload=@{senderDisplayName='local';token='12.34.56.78'}
  $script:state=@{status='present';token='12.34.56.78';canLeave=$true}
  $script:panel=@((FakeButton 'Voice Details Voice Connected'),(FakeButton 'Disconnect'))
  & $setup
  try { $got=(LeaveOwnedConnection).status } catch {
    if ($_.Exception.Message -ne 'revoked') { throw }
    $got='revoked'
  }
  if ($got -ne $expected -or $clicks -ne $script:clicks -or $grants -ne $script:grants) {
    throw "$name got $got with $script:clicks clicks and $script:grants grants"
  }
}
Case 'same session' 'disconnected' 1 1 {}
Case 'remote left' 'disconnected' 1 1 { $script:state.status='unknown' }
Case 'no remaining connection' 'already_ended' 0 0 { $script:state.status='idle' }
Case 'wrong account' 'blocked' 0 0 { $script:payload.senderDisplayName='' }
Case 'new session' 'blocked' 0 0 { $script:state.token='12.34.33.1' }
Case 'ambiguous region' 'blocked' 0 0 { $script:state.canLeave=$false }
Case 'two panel buttons' 'blocked' 0 0 { $script:panel+=FakeButton 'Disconnect' }
Case 'changed during grant' 'blocked' 0 1 { $script:change=$true }
Case 'hidden during grant' 'blocked' 0 1 { $script:hide=$true }
Case 'revoked' 'revoked' 0 1 { $script:revoke=$true }
Case 'expired' 'blocked' 0 1 { $script:expired=$true }
Case 'no confirmation' 'unverified' 1 1 { $script:leaves=$false }
'finish checks passed'
