param()
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

if (-not $env:NOTIFICATION_HELPER_TEST -or -not (Test-Path $env:NOTIFICATION_HELPER_TEST)) {
  throw "NOTIFICATION_HELPER_TEST environment variable is missing or points to a nonexistent file: $env:NOTIFICATION_HELPER_TEST"
}

$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:NOTIFICATION_HELPER_TEST, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'Helper parse failed' }

foreach ($name in @(
  'Visible', 'ResetObservation', 'IndexSnapshot', 'AccountElements', 'Refresh', 'ApprovedComposer'
)) {
  $fn = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)
  if (-not $fn) { throw "Missing production function $name" }
  . ([scriptblock]::Create($fn.Extent.Text))
}

function Node($source) {
  if ($null -eq $source) { return $null }
  $type = if ($source.type) { [System.Windows.Automation.ControlType]::($source.type) } else { [System.Windows.Automation.ControlType]::Custom }
  $current = [pscustomobject]@{
    Name = [string]$source.name
    ClassName = [string]$source.class
    AutomationId = [string]$source.automationId
    IsEnabled = ($source.enabled -ne $false)
    IsOffscreen = ($source.hidden -eq $true)
    ControlType = $type
  }
  $node = [pscustomobject]@{
    AutomationId = [string]$source.automationId
    Current = $current
    Cached = $current
    Children = @($source.children | Where-Object { $null -ne $_ } | ForEach-Object { Node $_ })
    RuntimeId = @($source.runtimeId)
  }
  $node | Add-Member -MemberType ScriptMethod -Name GetRuntimeId -Value { return $this.RuntimeId }
  return $node
}

function Elements($node) {
  if ($null -eq $node -or $null -eq $node.Children) { return }
  foreach ($child in $node.Children) {
    $child
    Elements $child
  }
}

$rawInput = [Console]::In.ReadToEnd()
if ([string]::IsNullOrWhiteSpace($rawInput)) {
  Write-Output '[]'
  exit 0
}

# Windows PowerShell 5.1 emits a JSON array as ONE pipeline object; wrapping the
# pipeline in @() would make a one-element array holding every case.
$cases = $rawInput | ConvertFrom-Json
$results = @(foreach ($case in $cases) {
  if ($case.injectStale -or $case.stale) {
    $script:callIndex = @{ leaked = $true }
    $script:messageIds = @('chat-messages-999999999999999999-999999999999999999')
  }

  $script:root = if ($null -ne $case.tree) { Node $case.tree } else { $null }

  $sender = if ($null -ne $case.payload -and $null -ne $case.payload.senderDisplayName) {
    [string]$case.payload.senderDisplayName
  } elseif ($null -ne $case.senderDisplayName) {
    [string]$case.senderDisplayName
  } else {
    ''
  }

  $channel = if ($null -ne $case.payload -and $null -ne $case.payload.contact -and $null -ne $case.payload.contact.channelId) {
    [string]$case.payload.contact.channelId
  } elseif ($null -ne $case.contact -and $null -ne $case.contact.channelId) {
    [string]$case.contact.channelId
  } elseif ($null -ne $case.channelId) {
    [string]$case.channelId
  } else {
    ''
  }

  $payload = [pscustomobject]@{
    senderDisplayName = $sender
    contact = [pscustomobject]@{
      channelId = $channel
    }
  }
  $script:payload = $payload

  $ok = $false
  $composerResult = $null
  try {
    if ($case.action -eq 'ApprovedComposer' -or $case.call -eq 'ApprovedComposer' -or $case.runComposer -eq $true -or $case.composer -eq $true) {
      $comp = ApprovedComposer
      if ($null -ne $comp) {
        $composerResult = [pscustomobject]@{
          name = [string]$comp.Current.Name
          automationId = [string]$comp.Current.AutomationId
        }
      }
    } else {
      Refresh
    }
    $ok = $true
  } catch {
    $ok = $false
  }

  [pscustomobject]@{
    name = [string]$case.name
    ok = $ok
    stage = [string]$script:stage
    messageIds = @($script:messageIds)
    composer = $composerResult
  }
})

$json = ConvertTo-Json -InputObject $results -Depth 5 -Compress
if (-not $json.Trim().StartsWith('[')) {
  $json = "[$json]"
}
[Console]::Out.Write($json)
