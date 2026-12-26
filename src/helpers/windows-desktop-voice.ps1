# One private stdin/stdout pipe. User speech is data, never PowerShell source.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase,System.Web.Extensions
$references = @('System.dll','System.Core.dll',
  [System.Windows.Automation.AutomationElement].Assembly.Location,
  [System.Windows.Automation.ControlType].Assembly.Location,
  [System.Windows.Rect].Assembly.Location)
Add-Type -Path (Join-Path $PSScriptRoot 'LiveDesktop.cs') -ReferencedAssemblies $references
$json = New-Object System.Web.Script.Serialization.JavaScriptSerializer
[Console]::WriteLine('{"ok":true}')
while ($null -ne ($line = [Console]::ReadLine())) {
  try {
    $request = $json.DeserializeObject($line)
    if ($request.kind -ceq 'inspect') {
      $result = [LiveDesktop]::Inspect()
    } elseif ($request.kind -ceq 'act') {
      $result = [LiveDesktop]::Act($request.window, $request.id, $request.verb, $request.text)
    } else {
      throw 'Invalid operation'
    }
    [Console]::WriteLine($json.Serialize($result))
  } catch {
    [Console]::WriteLine('{"ok":false,"error":"unavailable"}')
  }
}
