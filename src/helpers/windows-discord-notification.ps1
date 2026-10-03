param()
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName Microsoft.VisualBasic
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class NotificationWindow {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int mode);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
}
'@
$sent = $false
$stage = 'validate_identity'
function Result($value) { $value | ConvertTo-Json -Compress -Depth 5 }
function Authorize([string]$effect) {
  $script:stage = 'authorize_' + $effect
  $script:authorizationFailure = 'authorization_unavailable'
  if ([string]$payload.operationId -notmatch '^[a-f0-9-]{36}$') { throw 'Missing operation identity' }
  [Console]::Out.WriteLine((@{kind='authorize'; operationId=$payload.operationId; stage=$effect} | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
  $pending = [Console]::In.ReadLineAsync()
  if (-not $pending.Wait(2000)) { throw 'Authorization timed out' }
  $grant = $pending.Result | ConvertFrom-Json
  $clock = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if ($grant.kind -cne 'authorization' -or $grant.operationId -cne $payload.operationId -or $grant.stage -cne $effect -or $grant.allowed -isnot [bool]) { throw 'Invalid authorization protocol' }
  if ($grant.allowed -eq $false) {
    $script:authorizationFailure = 'authorization_revoked'
    throw 'Current authorization was denied'
  }
  if ($grant.expiresAt -lt $clock -or $grant.expiresAt -gt ($clock + 300)) {
    throw 'Current authorization was not granted'
  }
  $script:authorizationExpiresAt = $grant.expiresAt
}
function FocusedComposer { return [System.Windows.Automation.AutomationElement]::FocusedElement }
function AssertComposerInput($edit, $expectedRuntime, $expectedWindow) {
  foreach ($key in @(0x10, 0x11, 0x12, 0x5B, 0x5C)) {
    if (([NotificationWindow]::GetAsyncKeyState($key) -band 0x8000) -ne 0) { throw 'Physical modifier held; draft preserved unsent' }
  }
  $focused = FocusedComposer
  if ($null -eq $focused -or ($focused.GetRuntimeId() -join '.') -ne $expectedRuntime -or [NotificationWindow]::GetForegroundWindow() -ne $expectedWindow) { throw 'Composer focus changed; draft preserved unsent' }
  if ($script:authorizationExpiresAt -lt [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) { throw 'Authorization expired; draft preserved unsent' }
}
function SendMessageEnter { [System.Windows.Forms.SendKeys]::SendWait('{ENTER}') }
function SubmitVerifiedMessage($edit, $value, $text, $runtime, $hwnd) {
  Refresh
  $script:before = $script:messageIds
  # Finish expensive tree enumeration before the final grant and input
  # checks. No refresh/wait/focus operation may occur between these and Enter.
  Authorize 'submit_message'
  $script:stage = 'verify_submit'
  if ($value.Current.Value -ne $text) { throw 'Draft changed; draft preserved unsent' }
  AssertComposerInput $edit $runtime $hwnd
  # After this point no automatic retry is safe without an actual receipt.
  $script:sent = $true
  $script:stage = 'submit_message'
  SendMessageEnter
}
function EmptyComposer([string]$value) { return [string]::IsNullOrWhiteSpace($value.TrimStart([char]0xFEFF)) }
function Elements($parent) { return $parent.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) }
function Visible($element) { return $element.Current.IsEnabled -and -not $element.Current.IsOffscreen }
function Buttons($name) { return @($script:all | Where-Object { (Visible $_) -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.Name -eq $name }) }
function Refresh {
  $script:all = Elements $script:root
  if (-not [string]::IsNullOrWhiteSpace([string]$payload.senderDisplayName)) {
    $accountAreas = @($script:all | Where-Object { (Visible $_) -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Group -and $_.Current.Name -eq 'User status and settings' })
    if ($accountAreas.Count -ne 1) { throw 'Sender account area could not be verified' }
    $senderNames = @(Elements $accountAreas[0] | Where-Object { (Visible $_) -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Text -and $_.Current.Name -ceq [string]$payload.senderDisplayName })
    if ($senderNames.Count -ne 1) { throw 'Expected Discord sender is not signed in' }
  }
  $messageIds = @($script:all | Where-Object { (Visible $_) -and $_.Current.AutomationId -match '^chat-messages-\d{17,20}-\d{17,20}$' } | ForEach-Object { $_.Current.AutomationId })
  $expectedPrefix = 'chat-messages-' + [string]$payload.contact.channelId + '-'
  if ($messageIds.Count -eq 0 -or @($messageIds | Where-Object { -not $_.StartsWith($expectedPrefix) }).Count -gt 0) { throw 'Exact approved DM channel could not be verified' }
  $script:messageIds = $messageIds
}
function ClassifyCall($observation) {
  if ($observation.disconnectCount -eq 0 -and ($observation.startCount -eq 1 -or $observation.joinCount -eq 1)) { return @{status='idle'; reason='no_local_call'} }
  if ($observation.connectedCount -ne 1) { return @{status='unknown'; reason='connection_unverified'} }
  $state = @{status='unknown'; token=$observation.token}
  if ($observation.voiceTargetCount -ne 1) { $state.reason='voice_target_mismatch'; return $state }
  if ($observation.regionCount -ne 1) { $state.reason='participant_region_unavailable'; return $state }
  if ($observation.waitingCount -gt 0) { $state.status='ringing'; $state.reason='remote_ringing'; return $state }
  if ($observation.participantCount -eq 2 -and $observation.peerCount -eq 1 -and $observation.namedParticipantCount -eq 2) {
    $state.status='answered'; $state.reason='remote_participant_verified'; return $state
  }
  $state.reason='remote_participant_unverified'
  return $state
}
function CallState {
  Refresh
  # The "In a call (...)" groups are empty presence badges, not call regions.
  # Inspect the actual voice participant list. Names here are account handles;
  # use only the identity forms from the approved contact registry.
  $accountAreas = @($script:all | Where-Object { (Visible $_) -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Group -and $_.Current.Name -eq 'User status and settings' })
  $accountElements = @($accountAreas | ForEach-Object { Elements $_ })
  $connected = @($accountElements | Where-Object { (Visible $_) -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.Name -eq 'Voice Details Voice Connected' })
  $voiceTargets = @($accountElements | Where-Object { (Visible $_) -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Hyperlink -and $_.Current.Name -ceq [string]$payload.contact.displayName })
  $regions = @($script:all | Where-Object { (Visible $_) -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::List -and $_.Current.ClassName -match '(^|\s)voiceCallWrapper_' })
  $rows = @($regions | ForEach-Object { Elements $_ } | Where-Object { (Visible $_) -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::ListItem -and $_.Current.ClassName -match '(^|\s)participant_' })
  $names = @($rows | ForEach-Object {
    $rowElements = @(Elements $_)
    $avatars = @($rowElements | Where-Object { (Visible $_) -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Image -and $_.Current.ClassName -match '(^|\s)voiceAvatar_' })
    # Discord can expose the participant's accessible focus target as offscreen
    # while its row/avatar are visible. Do not confuse that label with a hidden
    # participant. Restrict this exception to a visible avatar in the same row.
    $buttons = @($rowElements | Where-Object { $_.Current.IsEnabled -and ((Visible $_) -or $avatars.Count -eq 1) -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.ClassName -match '(^|\s)focusTarget_' })
    if ($buttons.Count -eq 1 -and -not [string]::IsNullOrWhiteSpace($buttons[0].Current.Name)) {
      # Voice status is accessibility metadata, not part of the account handle.
      $buttons[0].Current.Name -replace '(?:, (?:Muted|Deafened))+$', ''
    }
  })
  $approvedNames = @($payload.contact.readbackAuthors | Where-Object { -not [string]::IsNullOrWhiteSpace($_) -and $_ -cne [string]$payload.contact.displayName })
  if ($approvedNames.Count -eq 0) { $approvedNames = @([string]$payload.contact.displayName) }
  $peers = @($names | Where-Object { $approvedNames -contains $_ })
  $waiting = @($regions | ForEach-Object { Elements $_ } | Where-Object { (Visible $_) -and $_.Current.Name -match '^(Calling|Ringing|Connecting)[.\u2026]*$' })
  # Bind polls to the local connection, which survives remote presence changes.
  # A presence badge's runtime ID changes as the recipient answers.
  $token = if ($connected.Count -eq 1) { $connected[0].GetRuntimeId() -join '.' } else { $null }
  return ClassifyCall @{
    startCount=@(Buttons 'Start Voice Call').Count; joinCount=@(Buttons 'Join Call').Count
    disconnectCount=@(Buttons 'Disconnect').Count; connectedCount=$connected.Count
    voiceTargetCount=$voiceTargets.Count; regionCount=$regions.Count; waitingCount=$waiting.Count
    participantCount=$rows.Count; namedParticipantCount=$names.Count; peerCount=$peers.Count; token=$token
  }
}
try {
  $payload = [Console]::In.ReadLine() | ConvertFrom-Json
  if ([string]$payload.contact.channelId -notmatch '^\d{17,20}$' -or [string]$payload.contact.userId -notmatch '^\d{17,20}$') { throw 'Invalid contact identity' }
  if ([string]::IsNullOrWhiteSpace([string]$payload.contact.displayName)) { throw 'Missing contact display name' }
  $windows = @(Get-Process Discord -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -eq ('@' + [string]$payload.contact.displayName + ' - Discord') })
  if ($windows.Count -ne 1) { throw 'Expected one approved Discord DM window' }
  $hwnd = $windows[0].MainWindowHandle
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  Refresh
  switch ([string]$payload.action) {
    'status' { Result (CallState); break }
    'call' {
      $state = CallState
      if ($state.status -eq 'answered') { Result $state; break }
      # Never replace another ongoing voice call.
      if ((Buttons 'Disconnect').Count -gt 0) { Result @{status='unavailable'}; break }
      $buttons = Buttons 'Start Voice Call'
      if ($buttons.Count -ne 1) { Result @{status='unavailable'}; break }
      Authorize 'prepare_call'
      $buttons[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      Start-Sleep -Milliseconds 350
      $state = CallState
      $state.started = $true
      Result $state
      break
    }
    'send' {
      $stage = 'validate_message'
      $text = [string]$payload.text
      if ([string]::IsNullOrWhiteSpace($text) -or $text.Length -gt 1900) { throw 'Invalid message size' }
      $edits = @($all | Where-Object { (Visible $_) -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and $_.Current.Name -eq ('Message @' + [string]$payload.contact.displayName) })
      if ($edits.Count -ne 1) { throw 'Expected one approved DM composer' }
      $edit = $edits[0]
      $value = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
      $stage = 'check_draft'
      if ($value.Current.IsReadOnly -or -not (EmptyComposer $value.Current.Value)) { throw 'Composer is read-only or contains an existing draft' }
      Authorize 'prepare_send'
      $stage = 'focus_composer'
      if ([NotificationWindow]::IsIconic($hwnd)) { [void][NotificationWindow]::ShowWindowAsync($hwnd, 9) }
      [Microsoft.VisualBasic.Interaction]::AppActivate($windows[0].Id)
      [void][NotificationWindow]::SetForegroundWindow($hwnd)
      Start-Sleep -Milliseconds 100
      $stage = 'focus_edit'
      $edit.SetFocus()
      Start-Sleep -Milliseconds 50
      $stage = 'verify_foreground'
      if ([NotificationWindow]::GetForegroundWindow() -ne $hwnd) { throw 'Discord foreground could not be verified' }
      $runtime = $edit.GetRuntimeId() -join '.'
      Refresh
      Authorize 'set_draft'
      $stage = 'verify_set_draft'
      AssertComposerInput $edit $runtime $hwnd
      if ($value.Current.IsReadOnly -or -not (EmptyComposer $value.Current.Value)) { throw 'Composer changed; draft preserved unsent' }
      $stage = 'set_draft'
      $value.SetValue($text)
      $stage = 'verify_draft'
      if ($value.Current.Value -ne $text) { throw 'Draft content could not be verified' }
      SubmitVerifiedMessage $edit $value $text $runtime $hwnd
      $deadline = [DateTime]::UtcNow.AddSeconds(4)
      # Markdown changes accessibility text. The complete draft was matched
      # above; bind the new UI receipt to its plain report/part heading.
      $normalized = [regex]::Replace(($text -split '[\r\n]', 2)[0], '\s+', ' ').Trim()
      do {
        Start-Sleep -Milliseconds 200
        Refresh
        $newMessages = @($all | Where-Object { (Visible $_) -and $_.Current.AutomationId -in $messageIds -and $_.Current.AutomationId -notin $before })
        $match = @($newMessages | Where-Object { ([regex]::Replace($_.Current.Name, '\s+', ' ')).Contains($normalized) -and $_.Current.Name -notmatch 'Message failed to send|Message could not be delivered|Not Delivered' })
        if ($match.Count -eq 1 -and (EmptyComposer $value.Current.Value)) { Result @{success=$true; receipt=$match[0].Current.AutomationId}; exit 0 }
      } while ([DateTime]::UtcNow -lt $deadline)
      Result @{success=$false; uncertain=$true; error='Message receipt not verified'}
      break
    }
    default { throw 'Unsupported notification operation' }
  }
} catch {
  $reason = if ($stage -like 'authorize_*') { $authorizationFailure } else { 'operation_not_verified' }
  Result @{success=$false; uncertain=$sent; status='unavailable'; reason=$reason; errorCode=$stage; error='Discord notification operation could not be verified'}
}
