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
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint objectId, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out object accessible);
  public static void WarmAccessibility(IntPtr hwnd) {
    var iid = new Guid("618736e0-3c3d-11cf-810c-00aa00389b71");
    object accessible;
    AccessibleObjectFromWindow(hwnd, 0xfffffffc, ref iid, out accessible);
    if (accessible != null) Marshal.ReleaseComObject(accessible);
  }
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
function DraftMatches([string]$value, [string]$expected) {
  return $value.Replace("`r`n", "`n") -ceq $expected.Replace("`r`n", "`n")
}
function WaitForVerifiedDraft($value, [string]$text, [ValidateRange(1,1000)][int]$timeoutMs = 1000) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($timeoutMs)
  do {
    if (DraftMatches $value.Current.Value $text) { return }
    Start-Sleep -Milliseconds 25
  } while ([DateTime]::UtcNow -lt $deadline)
  throw 'Draft content could not be verified'
}
function SaveDraftClipboard {
  $sequence = [NotificationWindow]::GetClipboardSequenceNumber()
  $original = [System.Windows.Forms.Clipboard]::GetDataObject()
  $copy = [System.Windows.Forms.DataObject]::new()
  if ($null -ne $original) {
    foreach ($format in $original.GetFormats($false)) {
      $data = $original.GetData($format, $false)
      if ($null -eq $data) { throw 'Clipboard format could not be preserved' }
      if ($data -is [System.IO.Stream]) {
        if (-not $data.CanSeek) { throw 'Clipboard stream could not be preserved' }
        $position = $data.Position
        $data.Position = 0
        $stream = [System.IO.MemoryStream]::new()
        try { $data.CopyTo($stream) } finally { $data.Position = $position }
        $stream.Position = 0
        $data = $stream
      } elseif ($data -is [System.ICloneable]) {
        $data = $data.Clone()
      }
      $copy.SetData($format, $false, $data)
    }
  }
  if ([NotificationWindow]::GetClipboardSequenceNumber() -ne $sequence) { throw 'Clipboard changed while backing up; preserved' }
  return [pscustomobject]@{Data=$copy; Sequence=$sequence}
}
function ConfirmOriginalClipboard($original) {
  if ([NotificationWindow]::GetClipboardSequenceNumber() -ne $original.Sequence) { throw 'Clipboard changed before paste; preserved' }
}
function SetDraftClipboard([string]$text) {
  [System.Windows.Forms.Clipboard]::SetText($text, [System.Windows.Forms.TextDataFormat]::UnicodeText)
  return [NotificationWindow]::GetClipboardSequenceNumber()
}
function ConfirmDraftClipboard([string]$text, [uint32]$sequence) {
  if ([NotificationWindow]::GetClipboardSequenceNumber() -ne $sequence -or [System.Windows.Forms.Clipboard]::GetText([System.Windows.Forms.TextDataFormat]::UnicodeText) -cne $text) { throw 'Clipboard changed; draft preserved unsent' }
}
function RestoreDraftClipboard($original, [uint32]$sequence) {
  if ([NotificationWindow]::GetClipboardSequenceNumber() -ne $sequence) { return }
  if ($original.Data.GetFormats($false).Length -eq 0) {
    [System.Windows.Forms.Clipboard]::Clear()
  } else {
    [System.Windows.Forms.Clipboard]::SetDataObject($original.Data, $true)
  }
}
function SendDraftPaste { [System.Windows.Forms.SendKeys]::SendWait('^v') }
function PasteVerifiedDraft($edit, $value, [string]$text, $runtime, $hwnd) {
  Refresh
  $original = SaveDraftClipboard
  $ownedSequence = $null
  try {
    Authorize 'set_draft'
    $script:stage = 'verify_set_draft'
    AssertComposerInput $edit $runtime $hwnd
    if ($value.Current.IsReadOnly -or -not (EmptyComposer $value.Current.Value)) { throw 'Composer changed; draft preserved unsent' }
    ConfirmOriginalClipboard $original
    $script:stage = 'paste_draft'
    $ownedSequence = SetDraftClipboard $text
    ConfirmDraftClipboard $text $ownedSequence
    AssertComposerInput $edit $runtime $hwnd
    SendDraftPaste
    $script:stage = 'verify_draft'
    WaitForVerifiedDraft $value $text
  } finally {
    if ($null -ne $ownedSequence) { RestoreDraftClipboard $original $ownedSequence }
  }
}
function SubmitVerifiedMessage($edit, $value, $text, $runtime, $hwnd) {
  Refresh
  $script:before = $script:messageIds
  # Finish expensive tree enumeration before the final grant and input
  # checks. No refresh/wait/focus operation may occur between these and Enter.
  Authorize 'submit_message'
  $script:stage = 'verify_submit'
  if (-not (DraftMatches $value.Current.Value $text)) { throw 'Draft changed; draft preserved unsent' }
  AssertComposerInput $edit $runtime $hwnd
  # After this point no automatic retry is safe without an actual receipt.
  $script:sent = $true
  $script:stage = 'submit_message'
  SendMessageEnter
}
function EmptyComposer([string]$value) { return [string]::IsNullOrWhiteSpace($value.TrimStart([char]0xFEFF)) }
function Elements($parent) {
  # Fetch selector properties together for this observation. Never reuse this
  # snapshot across Refresh calls; input guards still read live Current values.
  $cache = [System.Windows.Automation.CacheRequest]::new()
  $cache.TreeScope = [System.Windows.Automation.TreeScope]::Element
  $cache.TreeFilter = [System.Windows.Automation.Condition]::TrueCondition
  foreach ($property in @('Name', 'ControlType', 'ClassName', 'AutomationId', 'IsEnabled', 'IsOffscreen')) {
    $cache.Add([System.Windows.Automation.AutomationElement]::($property + 'Property'))
  }
  $scope = $cache.Activate()
  try { return $parent.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) }
  finally { $scope.Dispose() }
}
function Visible($element) { return $element.Cached.IsEnabled -and -not $element.Cached.IsOffscreen }
function Buttons($name) { return @($script:all | Where-Object { (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Cached.Name -eq $name }) }
function Refresh {
  $script:stage = 'verify_channel'
  $script:all = Elements $script:root
  if (-not [string]::IsNullOrWhiteSpace([string]$payload.senderDisplayName)) {
    $script:stage = 'verify_sender'
    $accountAreas = @($script:all | Where-Object { (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Group -and $_.Cached.Name -eq 'User status and settings' })
    if ($accountAreas.Count -ne 1) { throw 'Sender account area could not be verified' }
    $senderNames = @(Elements $accountAreas[0] | Where-Object { (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Text -and $_.Cached.Name -ceq [string]$payload.senderDisplayName })
    if ($senderNames.Count -ne 1) { throw 'Expected Discord sender is not signed in' }
  }
  $script:stage = 'verify_channel'
  $messageIds = @($script:all | Where-Object { (Visible $_) -and $_.Cached.AutomationId -match '^chat-messages-\d{17,20}-\d{17,20}$' } | ForEach-Object { $_.Cached.AutomationId })
  $expectedPrefix = 'chat-messages-' + [string]$payload.contact.channelId + '-'
  if ($messageIds.Count -eq 0 -or @($messageIds | Where-Object { -not $_.StartsWith($expectedPrefix) }).Count -gt 0) { throw 'Exact approved DM channel could not be verified' }
  $script:messageIds = $messageIds
}
function ApprovedComposer {
  # Channel IDs and the configured sender are authoritative; display names can change.
  Refresh
  $script:stage = 'verify_composer'
  $edits = @($script:all | Where-Object { (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and $_.Cached.Name -like 'Message @?*' })
  if ($edits.Count -ne 1) { throw 'Expected one composer in the verified approved DM' }
  return $edits[0]
}
function ClassifyCall($observation) {
  if ($observation.disconnectCount -eq 0 -and ($observation.startCount -eq 1 -or $observation.joinCount -eq 1)) { return @{status='idle'; reason='no_local_call'} }
  if ($observation.connectedCount -ne 1) { return @{status='unknown'; reason='connection_unverified'} }
  $state = @{status='unknown'; token=$observation.token}
  if ($observation.voiceTargetCount -ne 1) { $state.reason='voice_target_mismatch'; return $state }
  if ($observation.waitingCount -gt 0) { $state.status='ringing'; $state.reason='remote_ringing'; return $state }
  if ($observation.regionCount -ne 1) { $state.reason='participant_region_unavailable'; return $state }
  if ($observation.deafenedPeerCount -gt 0) { $state.status='unavailable'; $state.reason='remote_deafened'; return $state }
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
  $accountAreas = @($script:all | Where-Object { (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Group -and $_.Cached.Name -eq 'User status and settings' })
  $accountElements = @($accountAreas | ForEach-Object { Elements $_ })
  $connected = @($accountElements | Where-Object { (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Cached.Name -eq 'Voice Details Voice Connected' })
  $channelNames = @($script:all | Where-Object { (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and $_.Cached.Name -like 'Message @?*' } | ForEach-Object { $_.Cached.Name.Substring(9) })
  $targetNames = @([string]$payload.contact.displayName) + @($payload.contact.readbackAuthors) + $channelNames
  $voiceTargets = @($accountElements | Where-Object { (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Hyperlink -and $_.Cached.Name -cin $targetNames })
  $regions = @($script:all | Where-Object { (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::List -and $_.Cached.ClassName -match '(^|\s)voiceCallWrapper_' })
  $rows = @($regions | ForEach-Object { Elements $_ } | Where-Object { (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::ListItem -and $_.Cached.ClassName -match '(^|\s)participant_' })
  $participants = @($rows | ForEach-Object {
    $rowElements = @(Elements $_)
    $avatars = @($rowElements | Where-Object { (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Image -and $_.Cached.ClassName -match '(^|\s)voiceAvatar_' })
    # Discord can expose the participant's accessible focus target as offscreen
    # while its row/avatar are visible. Do not confuse that label with a hidden
    # participant. Restrict this exception to a visible avatar in the same row.
    $buttons = @($rowElements | Where-Object { $_.Cached.IsEnabled -and ((Visible $_) -or $avatars.Count -eq 1) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Cached.ClassName -match '(^|\s)focusTarget_' })
    if ($buttons.Count -eq 1 -and -not [string]::IsNullOrWhiteSpace($buttons[0].Cached.Name)) {
      # Voice status is accessibility metadata, not part of the account handle.
      $label = [string]$buttons[0].Cached.Name
      [pscustomobject]@{
        name=($label -replace '(?:, (?:Muted|Deafened))+$', '')
        deafened=($label -match ', Deafened(?:, (?:Muted|Deafened))*$')
      }
    }
  })
  $approvedNames = @($payload.contact.readbackAuthors | Where-Object { -not [string]::IsNullOrWhiteSpace($_) -and $_ -cne [string]$payload.contact.displayName })
  if ($approvedNames.Count -eq 0) { $approvedNames = @([string]$payload.contact.displayName) }
  $names = @($participants | ForEach-Object { $_.name })
  $peers = @($names | Where-Object { $approvedNames -contains $_ })
  $deafenedPeers = @($participants | Where-Object { $_.deafened -and $approvedNames -contains $_.name })
  $waiting = @($regions | ForEach-Object { Elements $_ } | Where-Object { (Visible $_) -and $_.Cached.Name.Trim() -match '^(Calling|Ringing|Connecting)[.\u2026]*$' })
  # Ring controls can sit outside the participant list; a recipient tile is
  # not answer proof while Discord still offers to stop ringing that recipient.
  $ringControls = @(Buttons 'Stop Ringing')
  # Bind polls to the local connection, which survives remote presence changes.
  # A presence badge's runtime ID changes as the recipient answers.
  $token = if ($connected.Count -eq 1) { $connected[0].GetRuntimeId() -join '.' } else { $null }
  return ClassifyCall @{
    startCount=@(Buttons 'Start Voice Call').Count; joinCount=@(Buttons 'Join Call').Count
    disconnectCount=@(Buttons 'Disconnect').Count; connectedCount=$connected.Count
    voiceTargetCount=$voiceTargets.Count; regionCount=$regions.Count; waitingCount=($waiting.Count + $ringControls.Count)
    participantCount=$rows.Count; namedParticipantCount=$names.Count; peerCount=$peers.Count; token=$token
    deafenedPeerCount=$deafenedPeers.Count
  }
}
try {
  $payload = [Console]::In.ReadLine() | ConvertFrom-Json
  if ([string]$payload.contact.channelId -notmatch '^\d{17,20}$' -or [string]$payload.contact.userId -notmatch '^\d{17,20}$') { throw 'Invalid contact identity' }
  if ([string]::IsNullOrWhiteSpace([string]$payload.contact.displayName)) { throw 'Missing contact display name' }
  $stage = 'verify_window'
  $windows = @(Get-Process Discord -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
  if ($windows.Count -ne 1) { throw 'Expected one approved Discord DM window' }
  $hwnd = $windows[0].MainWindowHandle
  [NotificationWindow]::WarmAccessibility($hwnd)
  Start-Sleep -Milliseconds 150
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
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
      $edit = ApprovedComposer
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
      PasteVerifiedDraft $edit $value $text $runtime $hwnd
      SubmitVerifiedMessage $edit $value $text $runtime $hwnd
      $deadline = [DateTime]::UtcNow.AddSeconds(4)
      # Markdown changes accessibility text. The complete draft was matched
      # above; bind the new UI receipt to its plain report/part heading.
      $normalized = [regex]::Replace(($text -split '[\r\n]', 2)[0], '\s+', ' ').Trim()
      do {
        Start-Sleep -Milliseconds 200
        Refresh
        $script:stage = 'verify_receipt'
        $newMessages = @($all | Where-Object { (Visible $_) -and $_.Current.AutomationId -in $messageIds -and $_.Current.AutomationId -notin $before })
        $match = @($newMessages | Where-Object { ([regex]::Replace($_.Current.Name, '\s+', ' ')).Contains($normalized) -and $_.Current.Name -notmatch 'Message failed to send|Message could not be delivered|Not Delivered' })
        if ($match.Count -eq 1 -and (EmptyComposer $value.Current.Value)) { Result @{success=$true; receipt=$match[0].Current.AutomationId}; exit 0 }
      } while ([DateTime]::UtcNow -lt $deadline)
      Result @{success=$false; uncertain=$true; errorCode='verify_receipt'; error='Message receipt not verified'}
      break
    }
    default { throw 'Unsupported notification operation' }
  }
} catch {
  $reason = if ($stage -like 'authorize_*') { $authorizationFailure } else { 'operation_not_verified' }
  Result @{success=$false; uncertain=$sent; status='unavailable'; reason=$reason; errorCode=$stage; error='Discord notification operation could not be verified'}
}
