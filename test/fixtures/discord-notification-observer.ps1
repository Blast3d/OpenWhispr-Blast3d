param()
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile(
  $env:NOTIFICATION_HELPER_TEST, [ref]$tokens, [ref]$errors
)
if ($errors.Count) { throw 'Helper parse failed' }
foreach ($name in @(
  'ResetObservation', 'ObserverOptions', 'ObserverFailure',
  'ObserveRequest', 'ReadObserverLine', 'ObserverJson', 'ObserveLoop'
)) {
  $fn=$ast.Find({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
      $node.Name -eq $name
  }, $true)
  if (-not $fn) { throw "Missing production function $name" }
  . ([scriptblock]::Create($fn.Extent.Text))
}

# Only I/O, window lookup, warming and desktop observation are faked.
# ReadObserverLine, ObserveRequest and ObserveLoop are production functions.
function StartObserverRead {
  $script:readStarts++
  if ($script:activeRead) { throw 'Concurrent stdin reads' }
  $script:activeRead=$true
  $entry = if ($script:inputs.Count -gt 0) {
    $script:inputs.Dequeue()
  } else {
    [pscustomobject]@{timeout=$false; line=$null}
  }
  $task=[pscustomobject]@{Result=$entry.line; Timeout=[bool]$entry.timeout}
  $task | Add-Member -MemberType ScriptMethod -Name Wait -Value {
    param($milliseconds)
    $script:waits.Add([int]$milliseconds)
    if ($this.Timeout) { return $false }
    $script:activeRead=$false
    return $true
  }
  return $task
}
function DiscordWindows {
  $script:lookups++
  $script:lookupResets.Add(
    (@($script:all).Count -eq 0) -and
    (@($script:messageIds).Count -eq 0) -and
    ($null -eq $script:callIndex) -and
    ($script:stage -ceq 'verify_window')
  )
  switch ($script:windowMode) {
    'missing' { return }
    'multiple' {
      [pscustomobject]@{Id=41; MainWindowHandle=99}
      [pscustomobject]@{Id=42; MainWindowHandle=100}
      return
    }
    'process' { return [pscustomobject]@{Id=42; MainWindowHandle=99} }
    'handle' { return [pscustomobject]@{Id=41; MainWindowHandle=100} }
  }
  return [pscustomobject]@{Id=41; MainWindowHandle=99}
}
function WarmObserverWindow($handle) {
  if ($handle -ne 99) { throw 'Unexpected warm handle' }
  $script:warms++
}
function ObserveCallState {
  $script:observations++
  $script:observationResets.Add(
    (@($script:all).Count -eq 0) -and
    (@($script:messageIds).Count -eq 0) -and
    ($null -eq $script:callIndex) -and
    ($script:stage -ceq 'verify_channel')
  )
  # Leave stale state even on an exception, so the next request must clear it.
  $script:all=@('stale snapshot')
  $script:messageIds=@('stale message')
  $script:callIndex=@{stale=$true}
  $script:stage='fixture_observation'
  if ($script:observations -eq $script:throwAt) { throw 'Fake UIA failure' }
  return @{status='answered'; token=('fixture.' + $script:observations)}
}
function WriteObserverLine($value) {
  # Exercise the production serializer and byte bound, replacing only stdout.
  $script:outputLines.Add((ObserverJson $value))
}
function Line([string]$value) {
  return [pscustomobject]@{timeout=$false; line=$value}
}
function RunCase(
  [string]$name, [object[]]$entries, [int]$maximum=2000,
  [int]$exceptionAt=0, [string]$window='same'
) {
  $script:inputs=[System.Collections.Generic.Queue[object]]::new()
  foreach ($entry in $entries) { $script:inputs.Enqueue($entry) }
  $script:outputLines=[System.Collections.Generic.List[string]]::new()
  $script:waits=[System.Collections.Generic.List[int]]::new()
  $script:lookupResets=[System.Collections.Generic.List[bool]]::new()
  $script:observationResets=[System.Collections.Generic.List[bool]]::new()
  $script:readStarts=0; $script:activeRead=$false
  $script:lookups=0; $script:warms=0; $script:observations=0
  $script:throwAt=$exceptionAt; $script:windowMode=$window
  $script:all=@('initial stale snapshot')
  $script:messageIds=@('initial stale message')
  $script:callIndex=@{stale=$true}
  $script:stage='initial_stale_stage'
  $startup=[pscustomobject]@{processId=41; handle=99}
  $code=ObserveLoop $startup 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' 1234 $maximum
  return [pscustomobject]@{
    name=$name; exitCode=$code
    lines=$script:outputLines.ToArray()
    readStarts=$script:readStarts; waits=$script:waits.ToArray()
    lookups=$script:lookups; warms=$script:warms
    observations=$script:observations
    lookupResets=$script:lookupResets.ToArray()
    observationResets=$script:observationResets.ToArray()
    remaining=$script:inputs.Count
  }
}

$status1=Line '{"kind":"status","requestId":"001"}'
$status2=Line '{"kind":"status","requestId":"2"}'
$status3=Line '{"kind":"status","requestId":"999999999"}'
$exitLine=Line '{"kind":"exit"}'
$eof=[pscustomobject]@{timeout=$false; line=$null}
$timeout=[pscustomobject]@{timeout=$true; line=$null}

$cases=@(
  RunCase 'fresh' @($status1, $status2, $exitLine, $status3)
  RunCase 'exception' @($status1, $status2, $status3, $exitLine) -exceptionAt 2
  RunCase 'exit' @($exitLine, $status1)
  RunCase 'eof' @($eof, $status1)
  RunCase 'idle' @($timeout, $status1)
  RunCase 'maxRequests' @($status1, $status2, $status3) -maximum 2
  RunCase 'windowMissing' @($status1, $status2) -window 'missing'
  RunCase 'windowMultiple' @($status1, $status2) -window 'multiple'
  RunCase 'windowProcess' @($status1, $status2) -window 'process'
  RunCase 'windowHandle' @($status1, $status2) -window 'handle'
)
$badRequests=@(
  '{',
  '',
  'null',
  '[]',
  '"status"',
  '{"kind":"other"}',
  '{"kind":"STATUS","requestId":"1"}',
  '{"kind":"status"}',
  '{"kind":"status","requestId":1}',
  '{"kind":"status","requestId":"1234567890"}',
  '{"kind":"status","requestId":"-1"}',
  '{"kind":"status","requestId":"1x"}'
)
for ($i=0; $i -lt $badRequests.Count; $i++) {
  $cases += RunCase ('malformed' + $i) @((Line $badRequests[$i]), $status1)
}

# Exercise retaining a pending task when a read times out.
$script:inputs=[System.Collections.Generic.Queue[object]]::new()
$script:inputs.Enqueue($timeout)
$script:readStarts=0; $script:activeRead=$false
$script:waits=[System.Collections.Generic.List[int]]::new()
$reader=[pscustomobject]@{pending=$null}
$first=ReadObserverLine $reader 1234
$pending=$reader.pending
$second=ReadObserverLine $reader 1234
$pendingProbe=[pscustomobject]@{
  readStarts=$script:readStarts
  first=$first.kind; second=$second.kind
  sameTask=[object]::ReferenceEquals($pending, $reader.pending)
}

$operation='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
$defaults=ObserverOptions ([pscustomobject]@{operationId=$operation})
$bounds=ObserverOptions ([pscustomobject]@{
  operationId=$operation; idleTimeoutMs=600000; maxRequests=10000
})
$invalidOptions=@(
  [pscustomobject]@{operationId=$operation; idleTimeoutMs=999},
  [pscustomobject]@{operationId=$operation; idleTimeoutMs=600001},
  [pscustomobject]@{operationId=$operation; idleTimeoutMs='1000'},
  [pscustomobject]@{operationId=$operation; idleTimeoutMs=$null},
  [pscustomobject]@{operationId=$operation; idleTimeoutMs=1000.5},
  [pscustomobject]@{operationId=$operation; maxRequests=0},
  [pscustomobject]@{operationId=$operation; maxRequests=10001},
  [pscustomobject]@{operationId=$operation; maxRequests=$true},
  [pscustomobject]@{operationId='AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE'}
)
$rejected=@(
  foreach ($option in $invalidOptions) {
    try { $null=ObserverOptions $option; $false } catch { $true }
  }
)
$oversizeRejected=$false
try { $null=ObserverJson @{value=('x' * 4096)} } catch { $oversizeRejected=$true }

$summary=[pscustomobject]@{
  cases=$cases; pendingProbe=$pendingProbe
  defaults=$defaults; bounds=$bounds
  invalidOptionsRejected=$rejected
  oversizeRejected=$oversizeRejected
}
ConvertTo-Json -InputObject $summary -Compress -Depth 8
