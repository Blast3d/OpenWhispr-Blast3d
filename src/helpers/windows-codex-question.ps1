param(
  [Parameter(Mandatory = $true)][ValidatePattern('^[0-9a-fA-F]+$')][string]$TargetWindow,
  [ValidateSet('focus', 'paste', 'probe')][string]$Action = 'focus',
  [ValidatePattern('^[0-9a-f]{64}$|^$')][string]$ExpectedIdentity = '',
  [ValidatePattern('^[0-9a-f]{64}$|^$')][string]$ExpectedPromptHash = '',
  [ValidatePattern('^[0-9a-fA-F]{1,16}$|^$')][string]$ExpectedForegroundWindow = '',
  [switch]$AppendAtEnd,
  [switch]$SubmitAnswer,
  [ValidatePattern('^[0-9a-f]{64}$|^$')][string]$ExpectedAnswerHash = '',
  [ValidateRange(0,100000)][int]$ExpectedAnswerLength = 0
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
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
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
    $prompt = ([regex]::Replace(($headings -join ' ').Normalize([Text.NormalizationForm]::FormC), '\s+', ' ')).Trim()
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
      $promptHash = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($prompt))).Replace('-', '').ToLowerInvariant()
    } finally { $sha.Dispose() }
    $candidates += [pscustomobject]@{ Element = $edit; Identity = $identity; PromptHash = $promptHash }
  }
  return $candidates
}

function Show-QuestionSidebar($root) {
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button
  )
  $buttons = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
  $matches = @()
  for ($i = 0; $i -lt $buttons.Count; $i++) {
    $button = $buttons.Item($i)
    if ($button.Current.Name -ceq 'Open Codex Sidebar' -and $button.Current.IsEnabled -and -not $button.Current.IsOffscreen) { $matches += $button }
  }
  if ($matches.Count -ne 1) { return $false }
  $pattern = $null
  if (-not $matches[0].TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { return $false }
  $pattern.Invoke()
  return $true
}

function Confirm-QuestionModifiers {
  foreach ($key in @(0x10, 0x11, 0x12, 0x5B, 0x5C)) {
    if (([QuestionWindow]::GetAsyncKeyState($key) -band 0x8000) -ne 0) { return $false }
  }
  return $true
}

function Get-QuestionEditorText($element) {
  try {
    $pattern = $null
    if ($element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) { return [pscustomobject]@{ Text = [string]$pattern.Current.Value } }
    if ($element.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) { return [pscustomobject]@{ Text = [string]$pattern.DocumentRange.GetText(-1) } }
  } catch {}
  return $null
}

function Normalize-QuestionAnswer($text) {
  return ([regex]::Replace(([string]$text).Normalize([Text.NormalizationForm]::FormC), '\s+', ' ')).Trim()
}

function Test-QuestionPasteReceipt($before, $after) {
  if ($null -eq $before -or $null -eq $after) { return $false }
  $original = Normalize-QuestionAnswer $before.Text
  $current = Normalize-QuestionAnswer $after.Text
  if ($current -ceq $original -or $current.Length -lt $ExpectedAnswerLength -or $ExpectedAnswerLength -lt 1) { return $false }
  $suffix = $current.Substring($current.Length - $ExpectedAnswerLength)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $hash = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($suffix))).Replace('-', '').ToLowerInvariant() } finally { $sha.Dispose() }
  if ($hash -cne $ExpectedAnswerHash) { return $false }
  # Exact answer permits a disappearing placeholder; otherwise preserve the
  # original visible prefix. No placeholder wording or empty-value guess.
  return $current.Length -eq $ExpectedAnswerLength -or (Normalize-QuestionAnswer $current.Substring(0, $current.Length - $ExpectedAnswerLength)) -ceq $original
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
$pasteAttempted = $false
$pasteConfirmed = $false
$submitAttempted = $false
$submitted = $false
try {
  if ($SubmitAnswer -and ($Action -ne 'paste' -or -not $AppendAtEnd -or -not $ExpectedAnswerHash -or $ExpectedAnswerLength -lt 1)) { throw 'question_receipt_unavailable' }
  $hwnd = [IntPtr]([Convert]::ToInt64($TargetWindow, 16))
  [uint32]$ownerId = 0
  [void][QuestionWindow]::GetWindowThreadProcessId($hwnd, [ref]$ownerId)
  $owner = Get-Process -Id $ownerId -ErrorAction Stop
  if ($owner.ProcessName -notin @('Code', 'Code - Insiders', 'Codium', 'VSCodium')) { throw 'question_window_not_code' }
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if ($null -eq $root) { throw 'question_window_missing' }
  $candidates = @(Get-QuestionCandidates $root)
  if ($Action -eq 'probe' -and $ExpectedPromptHash -and $candidates.Count -eq 0 -and (Show-QuestionSidebar $root)) {
    for ($attempt = 0; $attempt -lt 5 -and $candidates.Count -eq 0; $attempt++) {
      Start-Sleep -Milliseconds 100
      $candidates = @(Get-QuestionCandidates $root)
    }
  }
  if ($candidates.Count -ne 1) { throw 'question_missing_or_ambiguous' }
  $match = $candidates[0]
  if ($ExpectedIdentity -and $match.Identity -cne $ExpectedIdentity) { throw 'question_changed' }
  if ($ExpectedPromptHash) {
    if ($match.PromptHash -cne $ExpectedPromptHash) { throw 'question_prompt_mismatch' }
  }
  if ($Action -eq 'paste' -and -not $ExpectedIdentity) { throw 'question_identity_required' }
  $foregroundWindow = (([QuestionWindow]::GetForegroundWindow()).ToInt64().ToString('X')).TrimStart('0').ToLowerInvariant()
  if ($Action -eq 'probe' -and -not $foregroundWindow) { throw 'question_foreground_changed' }
  if ($ExpectedForegroundWindow -and $foregroundWindow -cne $ExpectedForegroundWindow.TrimStart('0').ToLowerInvariant()) { throw 'question_foreground_changed' }
  if ($Action -ne 'probe') {
    if ([QuestionWindow]::IsIconic($hwnd)) { [void][QuestionWindow]::ShowWindowAsync($hwnd, 9) }
    [void][QuestionWindow]::SetForegroundWindow($hwnd)
    Start-Sleep -Milliseconds 100
    $match.Element.SetFocus()
    if (-not (Confirm-QuestionFocus $match.Element $hwnd)) { throw 'question_focus_unconfirmed' }
    # Focusing an Other response can rerender the card. Verify again before paste.
    $confirmed = @(Get-QuestionCandidates $root)
    if ($confirmed.Count -ne 1 -or $confirmed[0].Identity -cne $match.Identity) { throw 'question_changed' }
    if ($ExpectedPromptHash -and $confirmed[0].PromptHash -cne $ExpectedPromptHash) { throw 'question_prompt_mismatch' }
    if ($Action -eq 'paste') {
      if ([QuestionWindow]::GetForegroundWindow() -ne $hwnd -or -not $confirmed[0].Element.Current.HasKeyboardFocus) { throw 'question_focus_lost' }
      if ($AppendAtEnd) {
        if (-not (Confirm-QuestionModifiers)) { throw 'question_modifier_key_down' }
        [System.Windows.Forms.SendKeys]::SendWait('^{END}')
        $afterNavigation = @(Get-QuestionCandidates $root)
        if ($afterNavigation.Count -ne 1 -or $afterNavigation[0].Identity -cne $match.Identity) { throw 'question_changed' }
        if ([QuestionWindow]::GetForegroundWindow() -ne $hwnd -or -not $afterNavigation[0].Element.Current.HasKeyboardFocus) { throw 'question_focus_lost' }
        if (-not (Confirm-QuestionModifiers)) { throw 'question_modifier_key_down' }
      }
      $beforePaste = if ($SubmitAnswer) { Get-QuestionEditorText $confirmed[0].Element } else { $null }
      [System.Windows.Forms.SendKeys]::SendWait('^v')
      $pasteAttempted = $true
      if ($SubmitAnswer) {
        if ($null -eq $beforePaste) { throw 'question_receipt_unavailable' }
        for ($attempt = 0; $attempt -lt 8 -and -not $pasteConfirmed; $attempt++) {
          Start-Sleep -Milliseconds 60
          $receipt = @(Get-QuestionCandidates $root)
          if ($receipt.Count -ne 1 -or $receipt[0].Identity -cne $match.Identity) { throw 'question_changed' }
          if ([QuestionWindow]::GetForegroundWindow() -ne $hwnd -or -not $receipt[0].Element.Current.HasKeyboardFocus) { throw 'question_focus_lost' }
          if (-not (Confirm-QuestionModifiers)) { throw 'question_modifier_key_down' }
          $afterPaste = Get-QuestionEditorText $receipt[0].Element
          if ($null -eq $afterPaste) { throw 'question_receipt_unavailable' }
          $pasteConfirmed = Test-QuestionPasteReceipt $beforePaste $afterPaste
        }
        if (-not $pasteConfirmed) { throw 'question_paste_unconfirmed' }
        $ready = @(Get-QuestionCandidates $root)
        if ($ready.Count -ne 1 -or $ready[0].Identity -cne $match.Identity) { throw 'question_changed' }
        if ([QuestionWindow]::GetForegroundWindow() -ne $hwnd -or -not $ready[0].Element.Current.HasKeyboardFocus) { throw 'question_focus_lost' }
        if (-not (Confirm-QuestionModifiers)) { throw 'question_modifier_key_down' }
        if (-not (Test-QuestionPasteReceipt $beforePaste (Get-QuestionEditorText $ready[0].Element))) { throw 'question_paste_unconfirmed' }
        $submitAttempted = $true
        [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
        for ($attempt = 0; $attempt -lt 8 -and -not $submitted; $attempt++) {
          Start-Sleep -Milliseconds 75
          $remaining = @(Get-QuestionCandidates $root)
          $submitted = @($remaining | Where-Object { $_.Identity -ceq $match.Identity }).Count -eq 0
        }
        if (-not $submitted) { throw 'question_submit_unconfirmed' }
      }
      # Manual question routes never send Enter.
    }
  }
  [pscustomobject]@{ success = $true; identity = $match.Identity; foregroundWindow = $foregroundWindow; pasted = $pasteConfirmed; submitted = $submitted } | ConvertTo-Json -Compress
} catch {
  # Do not print question contents, drafts, window titles, or native diagnostics.
  $safeFailureCodes = @(
    'question_window_not_code', 'question_window_missing',
    'question_missing_or_ambiguous', 'question_changed',
    'question_identity_required', 'question_focus_unconfirmed', 'question_focus_lost',
    'question_prompt_mismatch', 'question_foreground_changed', 'question_modifier_key_down',
    'question_receipt_unavailable', 'question_paste_unconfirmed', 'question_submit_unconfirmed'
  )
  $reason = $_.Exception.Message
  if ($safeFailureCodes -cnotcontains $reason) { $reason = 'question_not_verified' }
  [pscustomobject]@{ success = $false; error = $reason; pasteAttempted = $pasteAttempted; pasted = $pasteConfirmed; submitAttempted = $submitAttempted; submitted = $false } | ConvertTo-Json -Compress
}
