param()
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$tokens=$null; $errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($env:NOTIFICATION_HELPER_TEST,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw 'Helper parse failed' }
foreach ($name in @(
  'Visible', 'IndexSnapshot', 'AccountElements', 'Buttons',
  'ClassifyCall', 'CallState'
)) {
  $fn=$ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name},$true)
  if (-not $fn) { throw "Missing production function $name" }
  . ([scriptblock]::Create($fn.Extent.Text))
}
function Node($source) {
  $node=[pscustomobject]@{
    Current=[pscustomobject]@{
      Name=[string]$source.name; ClassName=[string]$source.class
      AutomationId=[string]$source.automationId
      IsEnabled=$source.enabled -ne $false; IsOffscreen=$source.hidden -eq $true
      ControlType=[System.Windows.Automation.ControlType]::($source.type)
    }
    Children=@($source.children | Where-Object { $null -ne $_ } | ForEach-Object { Node $_ })
    RuntimeId=@($source.runtimeId)
  }
  $node | Add-Member -MemberType NoteProperty -Name Cached -Value $node.Current
  $node | Add-Member -MemberType ScriptMethod -Name GetRuntimeId -Value { return $this.RuntimeId }
  return $node
}
function Elements($node) {
  foreach ($child in $node.Children) { $child; Elements $child }
}
function Refresh {
  # Only desktop collection/verification is replaced; indexing and classification
  # remain AST-extracted production code, rebuilt for every observation.
  $script:all=@(Elements $script:root)
  IndexSnapshot
}
$cases=[Console]::In.ReadToEnd() | ConvertFrom-Json
$results=@(foreach ($case in $cases) {
  $payload=[pscustomobject]@{contact=$case.contact}
  $script:root=Node $case.tree
  [pscustomobject]@{name=$case.name; result=(CallState)}
})
ConvertTo-Json -InputObject $results -Depth 5 -Compress
