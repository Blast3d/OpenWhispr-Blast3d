param(
  [Parameter(Mandatory = $true)][ValidatePattern('^[0-9a-fA-F]+$')][string]$TargetWindow,
  [ValidateSet('focus', 'paste')][string]$Action = 'focus',
  [ValidatePattern('^[0-9a-f]{64}$|^$')][string]$ExpectedIdentity = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class QuestionWindow {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int mode);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
}
"@

# Question matching is deliberately limited to the visible Codex async question
# card observed in extension 26.901.22334. An unknown UI must fail closed.
function Get-QuestionParent($element) {
  return [System.Windows.Automation.TreeWalker]::RawViewWalker.GetParent($element)
}

function Get-QuestionAncestors($element, $root) {
  $ancestors = @()
  $current = $element
  for ($depth = 0; $depth -lt 20 -and $null -ne $current; $depth++) {
    if ($current.Equals($root) -or $current.Current.ClassName -match 'monaco-workbench') { break }
    $ancestors += $current
    $current = Get-QuestionParent $current
  }
  return $ancestors
}

function Get-QuestionCandidates($root) {
  $editCondition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Edit
  )
  $textCondition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Text
  )
  $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCondition)
  $candidates = @()
  for ($i = 0; $i -lt $edits.Count; $i++) {
    $edit = $edits.Item($i)
    $state = $edit.Current
    if (-not $state.IsEnabled -or -not $state.IsKeyboardFocusable -or $state.IsOffscreen) { continue }
    if ($state.ClassName -notmatch '\bProseMirror\b') { continue }
    $ancestors = @(Get-QuestionAncestors $edit $root)
    $panel = $ancestors | Where-Object { $_.Current.ClassName -match '(?:^|\s)@container/request-card(?:\s|$)' } | Select-Object -First 1
    if ($null -eq $panel) { continue }
    # Window captions are not provider evidence: a workspace can be named Codex.
    $provider = $ancestors | Where-Object {
      $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Document -and
      ($_.Current.Name -match '\bCodex\b' -or $_.Current.AutomationId -match 'codex')
    } | Select-Object -First 1
    if ($null -eq $provider) { continue }
    $texts = $panel.FindAll([System.Windows.Automation.TreeScope]::Descendants, $textCondition)
    $hasQuestionHeader = $false
    $headings = @()
    for ($j = 0; $j -lt $texts.Count; $j++) {
      $node = $texts.Item($j)
      if ($node.Current.IsOffscreen) { continue }
      if ($node.Current.Name -ceq 'Question') { $hasQuestionHeader = $true }
      # Codex nests its question text span inside a font-medium heading div.
      # UIA can expose the span as Text and its styled div as a separate Group.
      # Inspect the nearest styled ancestor, stopping at this exact card, and
      # exclude editable drafts and buttons from the question fingerprint.
      if ($node.Current.Name.Trim()) {
        $parents = @(Get-QuestionAncestors $node $panel)
        if ($parents | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -or $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button }) { continue }
        $heading = $parents | Where-Object { $_.Current.ClassName -match '\bfont-medium\b' } | Select-Object -First 1
        # Newer Codex builds expose the question prompt as a direct Text child
        # of the request card, without the older styled heading wrapper.
        $directPrompt = (Get-QuestionParent $node).Equals($panel) -and
          $node.Current.Name.Trim().Length -ge 10 -and
          $node.Current.Name -cne 'Question' -and
          $node.Current.Name -cne 'Reply…'
        if ($null -ne $heading -or $directPrompt) { $headings += $node.Current.Name }
      }
    }
    if (-not $hasQuestionHeader -or $headings.Count -eq 0) { continue }
    $identityParts = @(
      ($edit.GetRuntimeId() -join ','),
      ($panel.GetRuntimeId() -join ','),
      ($provider.GetRuntimeId() -join ','),
      ($headings -join "`n")
    )
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
      $identity = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($identityParts -join '|')))).Replace('-', '').ToLowerInvariant()
    } finally { $sha.Dispose() }
    $candidates += [pscustomobject]@{ Element = $edit; Identity = $identity }
  }
  return $candidates
}

function Confirm-QuestionFocus($element, $hwnd) {
  # Windows can bring VS Code forward after SetFocus returns. Keep the check
  # bounded, and never paste unless both foreground and field focus agree.
  for ($attempt = 0; $attempt -lt 6; $attempt++) {
    if ([QuestionWindow]::GetForegroundWindow() -eq $hwnd -and $element.Current.HasKeyboardFocus) {
      return $true
    }
    if ($attempt -lt 5) { Start-Sleep -Milliseconds 100 }
  }
  return $false
}

# Execute only after a unique, supported answer field has been identified.
try {
  $hwnd = [IntPtr]([Convert]::ToInt64($TargetWindow, 16))
  [uint32]$ownerId = 0
  [void][QuestionWindow]::GetWindowThreadProcessId($hwnd, [ref]$ownerId)
  $owner = Get-Process -Id $ownerId -ErrorAction Stop
  if ($owner.ProcessName -notin @('Code', 'Code - Insiders', 'Codium', 'VSCodium')) { throw 'question_window_not_code' }
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if ($null -eq $root) { throw 'question_window_missing' }
  $candidates = @(Get-QuestionCandidates $root)
  if ($candidates.Count -ne 1) { throw 'question_missing_or_ambiguous' }
  $match = $candidates[0]
  if ($ExpectedIdentity -and $match.Identity -cne $ExpectedIdentity) { throw 'question_changed' }
  if ($Action -eq 'paste' -and -not $ExpectedIdentity) { throw 'question_identity_required' }
  if ([QuestionWindow]::IsIconic($hwnd)) { [void][QuestionWindow]::ShowWindowAsync($hwnd, 9) }
  [void][QuestionWindow]::SetForegroundWindow($hwnd)
  Start-Sleep -Milliseconds 100
  $match.Element.SetFocus()
  if (-not (Confirm-QuestionFocus $match.Element $hwnd)) { throw 'question_focus_unconfirmed' }
  # Focusing an Other response can rerender the card. Verify again before paste.
  $confirmed = @(Get-QuestionCandidates $root)
  if ($confirmed.Count -ne 1 -or $confirmed[0].Identity -cne $match.Identity) { throw 'question_changed' }
  if ($Action -eq 'paste') {
    if ([QuestionWindow]::GetForegroundWindow() -ne $hwnd -or -not $confirmed[0].Element.Current.HasKeyboardFocus) { throw 'question_focus_lost' }
    [System.Windows.Forms.SendKeys]::SendWait('^v')
    # Never send Enter: Codex submits a question response on Enter.
  }
  [pscustomobject]@{ success = $true; identity = $match.Identity } | ConvertTo-Json -Compress
} catch {
  # Do not print question contents, drafts, window titles, or native diagnostics.
  $safeFailureCodes = @(
    'question_window_not_code', 'question_window_missing',
    'question_missing_or_ambiguous', 'question_changed',
    'question_identity_required', 'question_focus_unconfirmed', 'question_focus_lost'
  )
  $reason = $_.Exception.Message
  if ($safeFailureCodes -cnotcontains $reason) { $reason = 'question_not_verified' }
  [pscustomobject]@{ success = $false; error = $reason } | ConvertTo-Json -Compress
}
