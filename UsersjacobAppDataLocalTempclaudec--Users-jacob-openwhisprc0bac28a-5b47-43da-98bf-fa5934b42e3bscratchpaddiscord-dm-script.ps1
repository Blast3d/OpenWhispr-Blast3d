
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class User32DiscordDm {
  [DllImport("user32.dll")]
  public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
}
"@
$hwnd = [IntPtr]([Convert]::ToInt64('${hwndHex}', 16))
[void][User32DiscordDm]::ShowWindowAsync($hwnd, 9)
[void][User32DiscordDm]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 150
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) { @{ success = $false; error = 'root_not_found' } | ConvertTo-Json -Compress; exit 0 }
$windowRect = $root.Current.BoundingRectangle
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$candidates = @()
for ($i = 0; $i -lt $all.Count; $i++) {
  $el = $all.Item($i)
  $type = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\\.', ''
  if ($type -notin @('ListItem', 'TreeItem', 'Button')) { continue }
  $rect = $el.Current.BoundingRectangle
  if ($rect.Width -le 0 -or $rect.Height -le 0) { continue }
  $relativeX = $rect.X - $windowRect.X
  if ($relativeX -lt 50 -or $relativeX -gt 420) { continue }
  $name = ([string]$el.Current.Name -replace '\\s+', ' ').Trim()
  if ($name.Length -lt 1) { continue }
  $candidates += [pscustomobject]@{ Name = $name; Class = [string]$el.Current.ClassName; Type = $type; X = [double]$rect.X; Y = [double]$rect.Y; Width = [double]$rect.Width; Height = [double]$rect.Height }
}
$statusWords = @('Online','Idle','Do Not Disturb','Invisible','Offline')
function Strip-Status([string]$text) {
  foreach ($w in $statusWords) { $text = $text -replace (",?\\s*" + $w + "\\s*\$"), '' }
  return $text.Trim()
}
$searchName = '${escapedContactName}'
$exactMatches = @($candidates | Where-Object { (Strip-Status $_.Name) -ieq $searchName })
$resultObj = [pscustomobject]@{
  success = $false
  candidateCount = $candidates.Count
  candidates = @($candidates | Select-Object Name, Class, Type, X, Y | Select-Object -First 60)
  matchCount = $exactMatches.Count
}
if ($exactMatches.Count -eq 1) {
  $match = $exactMatches[0]
  $clickX = [int]($match.X + $match.Width / 2)
  $clickY = [int]($match.Y + $match.Height / 2)
  [void][User32DiscordDm]::SetCursorPos($clickX, $clickY)
  [User32DiscordDm]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 50
  [User32DiscordDm]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 300
  $resultObj.success = $true
}
$resultObj | ConvertTo-Json -Compress -Depth 4
