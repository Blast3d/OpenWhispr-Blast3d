param()
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$sent = $false
$stage = 'validate_identity'
# Every stdin read goes through this reader. Windows PowerShell's [Console]::In
# implements ReadLineAsync synchronously, so Wait(timeout) on it never expires.
$script:stdin = [System.IO.StreamReader]::new([Console]::OpenStandardInput(), [System.Text.UTF8Encoding]::new($false))

# The built-in Away profile sends Piper to the first Voicemeeter virtual input.
# This checks the local B/B1 assignment only. It cannot verify Discord's mic.
function Invoke-AwayAudioSession([Type]$Native) {
  $login = -1
  $result = 'unknown'
  try {
    $login = $Native::VBVMR_Login()
    if ($login -eq 1) { $result = 'mixer_stopped' }
    elseif ($login -eq 0) {
      Start-Sleep -Milliseconds 200
      if ($Native::VBVMR_IsParametersDirty() -lt 0) { throw 'Mixer not ready' }
      $type = 0
      if ($Native::VBVMR_GetVoicemeeterType([ref]$type) -ne 0 -or $type -notin 1,2,3) {
        throw 'Unknown mixer'
      }
      # Standard, Banana, Potato have different hardware strip and bus counts.
      $strip = @(2,3,5)[$type - 1]
      $bus = @(1,3,5)[$type - 1]
      $values = @{}
      foreach ($name in "Strip[$strip].Mute", "Strip[$strip].B1", "Bus[$bus].Mute") {
        [float]$value = -1
        if ($Native::VBVMR_GetParameterFloat($name, [ref]$value) -ne 0 -or ($value -ne 0 -and $value -ne 1)) {
          throw 'Mixer reading unavailable'
        }
        $values[$name] = $value
      }
      if ($values["Strip[$strip].Mute"] -eq 1) { $result = 'input_muted' }
      elseif ($values["Strip[$strip].B1"] -eq 0) { $result = 'return_off' }
      elseif ($values["Bus[$bus].Mute"] -eq 1) { $result = 'return_muted' }
      else { $result = 'ready' }
    }
  } catch { $result = 'unknown' }
  finally {
    if ($login -ge 0) {
      try { if ($Native::VBVMR_Logout() -lt 0) { $result = 'unknown' } }
      catch { $result = 'unknown' }
    }
  }
  return $result
}

function Get-AwayAudioReturn {
  try {
    if (-not [Environment]::Is64BitProcess) { return 'unknown' }
    # No caller-selected DLLs, PATH lookup, mixer startup or setting changes.
    $path = [Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFilesX86)
    if (-not [IO.Path]::IsPathRooted($path)) { return 'unknown' }
    foreach ($part in 'VB','Voicemeeter','VoicemeeterRemote64.dll') {
      $path = [IO.Path]::Combine($path, $part)
      if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { return 'unknown' }
    }
    if (-not [IO.File]::Exists($path)) { return 'unknown' }
    Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
public static class AwayAudioNative {
  const string Dll = @"$path";
  [DllImport(Dll)] public static extern int VBVMR_Login();
  [DllImport(Dll)] public static extern int VBVMR_Logout();
  [DllImport(Dll)] public static extern int VBVMR_IsParametersDirty();
  [DllImport(Dll)] public static extern int VBVMR_GetVoicemeeterType(out int type);
  [DllImport(Dll, CharSet=CharSet.Ansi)] public static extern int VBVMR_GetParameterFloat(string name, out float value);
}
"@
    Invoke-AwayAudioSession ([AwayAudioNative])
  } catch { 'unknown' }
}

function InitializeDesktop {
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
}
function Result($value) { $value | ConvertTo-Json -Compress -Depth 5 }
function Authorize([string]$effect) {
  $script:stage = 'authorize_' + $effect
  $script:authorizationFailure = 'authorization_unavailable'
  if ([string]$payload.operationId -notmatch '^[a-f0-9-]{36}$') { throw 'Missing operation identity' }
  [Console]::Out.WriteLine((@{kind='authorize'; operationId=$payload.operationId; stage=$effect} | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
  $pending = $script:stdin.ReadLineAsync()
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
function WaitForDiscordWindow($previousWindow, $expectedWindow) {
  # Activation is asynchronous. Allow only the original window to transition
  # to this DM. An intervening app or an expired grant ends the attempt.
  do {
    $current = [NotificationWindow]::GetForegroundWindow()
    if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $script:authorizationExpiresAt) { break }
    if ($current -eq $expectedWindow) { return }
    if ($current -ne $previousWindow) { break }
    Start-Sleep -Milliseconds 15
  } while ($true)
  throw 'Discord foreground could not be verified'
}
function WaitForComposerFocus($expectedRuntime, $expectedWindow) {
  # Discord can report the previous element for a moment after SetFocus.
  # Wait only in the same foreground window, before the short draft grant.
  # Never refocus, retry a key, or wait through a switch to another app.
  $timer = [System.Diagnostics.Stopwatch]::StartNew()
  do {
    if ([NotificationWindow]::GetForegroundWindow() -ne $expectedWindow) { throw 'Discord lost foreground' }
    $focused = FocusedComposer
    if ($null -ne $focused -and ($focused.GetRuntimeId() -join '.') -eq $expectedRuntime) { return }
    Start-Sleep -Milliseconds 20
  } while ($timer.ElapsedMilliseconds -lt 350)
  throw 'Discord composer focus was not verified'
}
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
  # Only retry the read when Windows reports CLIPBRD_E_CANT_OPEN.
  # Any other error, different text or a new copy cancels the operation.
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    if ([NotificationWindow]::GetClipboardSequenceNumber() -ne $sequence) { throw 'Clipboard changed; draft preserved unsent' }
    try {
      $actual = [System.Windows.Forms.Clipboard]::GetText([System.Windows.Forms.TextDataFormat]::UnicodeText)
    } catch {
      if ($_.Exception.GetBaseException().HResult -ne -2147221040 -or $attempt -eq 3 -or
          [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + 15 -ge $script:authorizationExpiresAt) { throw }
      Start-Sleep -Milliseconds 15
      continue
    }
    if ([NotificationWindow]::GetClipboardSequenceNumber() -ne $sequence -or -not (DraftMatches $actual $text)) { throw 'Clipboard changed; draft preserved unsent' }
    return
  }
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
    $script:stage = 'set_draft'
    $ownedSequence = SetDraftClipboard $text
    ConfirmDraftClipboard $text $ownedSequence
    $script:stage = 'paste_draft'
    if ($value.Current.IsReadOnly -or -not (EmptyComposer $value.Current.Value)) { throw 'Composer changed; draft preserved unsent' }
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

function ResetObservation {
  $script:all = @()
  $script:messageIds = @()
  $script:callIndex = $null
  $script:stage = 'verify_window'
}
function IndexSnapshot {
  # One pass over the root snapshot. Every Refresh replaces this entire index.
  $index = @{
    accounts = [System.Collections.Generic.List[object]]::new()
    edits = [System.Collections.Generic.List[object]]::new()
    regions = [System.Collections.Generic.List[object]]::new()
    messageIds = [System.Collections.Generic.List[string]]::new()
    buttons = @{}
    accountElements = @()
    accountsCollected = $false
  }
  foreach ($element in $script:all) {
    if (-not (Visible $element)) { continue }
    $cached = $element.Cached
    $type = $cached.ControlType
    $name = [string]$cached.Name
    if ($type -eq [System.Windows.Automation.ControlType]::Button) {
      if (-not $index.buttons.ContainsKey($name)) {
        $index.buttons[$name] = [System.Collections.Generic.List[object]]::new()
      }
      $index.buttons[$name].Add($element)
    }
    if ($type -eq [System.Windows.Automation.ControlType]::Group -and $name -eq 'User status and settings') {
      $index.accounts.Add($element)
    }
    if ($type -eq [System.Windows.Automation.ControlType]::Edit -and $name -like 'Message @?*') {
      $index.edits.Add($element)
    }
    if ($type -eq [System.Windows.Automation.ControlType]::List -and $cached.ClassName -match '(^|\s)voiceCallWrapper_') {
      $index.regions.Add($element)
    }
    if ($cached.AutomationId -match '^chat-messages-\d{17,20}-\d{17,20}$') {
      $index.messageIds.Add([string]$cached.AutomationId)
    }
  }
  $script:callIndex = $index
}
function AccountElements {
  if (-not $script:callIndex.accountsCollected) {
    $script:callIndex.accountElements = @(
      foreach ($area in $script:callIndex.accounts) { Elements $area }
    )
    $script:callIndex.accountsCollected = $true
  }
  return $script:callIndex.accountElements
}
function Buttons($name) {
  if ($null -ne $script:callIndex -and $script:callIndex.buttons.ContainsKey([string]$name)) {
    return @($script:callIndex.buttons[[string]$name].ToArray())
  }
  return @()
}
function Refresh {
  ResetObservation
  $script:stage = 'verify_channel'
  $script:all = Elements $script:root
  IndexSnapshot
  if (-not [string]::IsNullOrWhiteSpace([string]$payload.senderDisplayName)) {
    $script:stage = 'verify_sender'
    if ($script:callIndex.accounts.Count -ne 1) { throw 'Sender account area could not be verified' }
    $senderCount = 0
    foreach ($element in (AccountElements)) {
      if ((Visible $element) -and $element.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Text -and $element.Cached.Name -ceq [string]$payload.senderDisplayName) {
        $senderCount++
      }
    }
    if ($senderCount -ne 1) { throw 'Expected Discord sender is not signed in' }
  }
  $script:stage = 'verify_channel'
  $messageIds = $script:callIndex.messageIds.ToArray()
  $expectedPrefix = 'chat-messages-' + [string]$payload.contact.channelId + '-'
  if ($messageIds.Count -eq 0) { throw 'Exact approved DM channel could not be verified' }
  foreach ($messageId in $messageIds) {
    if (-not $messageId.StartsWith($expectedPrefix)) { throw 'Exact approved DM channel could not be verified' }
  }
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
  # A recipient card appears while the phone is still ringing. A verified
  # card authorizes waiting for "hello", never speech on its own.
  $hasPeer = $observation.participantCount -eq 2 -and $observation.peerCount -eq 1 -and $observation.namedParticipantCount -eq 2
  $alone = $observation.participantCount -eq 1 -and $observation.namedParticipantCount -eq 1 -and $observation.peerCount -eq 0
  if ($observation.regionCount -eq 1 -and -not $observation.hiddenParticipant -and ($hasPeer -or $alone)) {
    $state.canLeave = $true
  }
  if ($observation.waitingCount -gt 0) { $state.status='ringing'; $state.reason='remote_ringing'; return $state }
  if ($observation.regionCount -ne 1) { $state.reason='participant_region_unavailable'; return $state }
  if ($observation.deafenedPeerCount -gt 0) { $state.status='unavailable'; $state.reason='remote_deafened'; return $state }
  if ($hasPeer) {
    $state.status='present'; $state.reason='peer_tile_visible'; return $state
  }
  $state.reason='remote_participant_unverified'
  return $state
}
function CallState {
  Refresh
  # The "In a call (...)" groups are empty presence badges, not call regions.
  # Inspect the actual voice participant list. Names here are account handles;
  # use only the identity forms from the approved contact registry.
  $channelNames = @(
    foreach ($edit in $script:callIndex.edits) { $edit.Cached.Name.Substring(9) }
  )
  $targetNames = @([string]$payload.contact.displayName) + @($payload.contact.readbackAuthors) + $channelNames
  $connected = [System.Collections.Generic.List[object]]::new()
  $voiceTargetCount = 0
  foreach ($element in (AccountElements)) {
    if (-not (Visible $element)) { continue }
    if ($element.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $element.Cached.Name -eq 'Voice Details Voice Connected') {
      $connected.Add($element)
    }
    if ($element.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Hyperlink -and $element.Cached.Name -cin $targetNames) {
      $voiceTargetCount++
    }
  }

  # Collect each voice region once, sharing it between row and ringing checks.
  $rows = [System.Collections.Generic.List[object]]::new()
  $waitingCount = 0
  $hiddenParticipant = $false
  foreach ($region in $script:callIndex.regions) {
    foreach ($element in (Elements $region)) {
      if (-not (Visible $element)) {
        if ($element.Cached.ControlType -eq [System.Windows.Automation.ControlType]::ListItem -and $element.Cached.ClassName -match '(^|\s)participant_') {
          $hiddenParticipant = $true
        }
        continue
      }
      if ($element.Cached.ControlType -eq [System.Windows.Automation.ControlType]::ListItem -and $element.Cached.ClassName -match '(^|\s)participant_') {
        $rows.Add($element)
      }
      if ($element.Cached.Name.Trim() -match '^(Calling|Ringing|Connecting)[.\u2026]*$') {
        $waitingCount++
      }
    }
  }
  $participants = @(
    foreach ($row in $rows) {
      $rowElements = @(Elements $row)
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
    }
  )
  $approvedNames = @($payload.contact.readbackAuthors | Where-Object { -not [string]::IsNullOrWhiteSpace($_) -and $_ -cne [string]$payload.contact.displayName })
  if ($approvedNames.Count -eq 0) { $approvedNames = @([string]$payload.contact.displayName) }
  $names = @($participants | ForEach-Object { $_.name })
  $peers = @($names | Where-Object { $approvedNames -contains $_ })
  $deafenedPeers = @($participants | Where-Object { $_.deafened -and $approvedNames -contains $_.name })
  # Ring controls can sit outside the participant list; a recipient tile is
  # not answer proof while Discord still offers to stop ringing that recipient.
  $ringControls = @(Buttons 'Stop Ringing')
  # Bind polls to the local connection, which survives remote presence changes.
  # A presence badge's runtime ID changes as the recipient answers.
  $token = if ($connected.Count -eq 1) {
    (@($startup.processId, $startup.handle) + $connected[0].GetRuntimeId()) -join '.'
  } else { $null }
  return ClassifyCall @{
    startCount=@(Buttons 'Start Voice Call').Count; joinCount=@(Buttons 'Join Call').Count
    disconnectCount=@(Buttons 'Disconnect').Count; connectedCount=$connected.Count
    voiceTargetCount=$voiceTargetCount; regionCount=$script:callIndex.regions.Count
    waitingCount=($waitingCount + $ringControls.Count)
    participantCount=$rows.Count; namedParticipantCount=$names.Count; hiddenParticipant=$hiddenParticipant
    peerCount=$peers.Count; token=$token; deafenedPeerCount=$deafenedPeers.Count
  }
}

function LeaveOwnedConnection {
  # The caller only supplies this transient token for a dial it initiated.
  # CallState refreshes both the pinned account and exact approved DM.
  $expected = $payload.token
  if ($expected -isnot [string] -or $expected -cnotmatch '^\d+\.-?\d+(?:\.-?\d+)+$' -or
      [string]::IsNullOrWhiteSpace($payload.senderDisplayName)) { return @{status='blocked'} }
  $state = CallState
  if ($state.status -eq 'idle') { return @{status='already_ended'} }
  if ($state.token -cne $expected -or $state.canLeave -ne $true) { return @{status='blocked'} }
  # Discord can show two Disconnect buttons. Only the single one in the
  # verified account's voice panel belongs to this connection.
  $panel = @(AccountElements)
  $disconnect = @($panel | Where-Object {
    (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Cached.Name -ceq 'Disconnect'
  })
  $connected = @($panel | Where-Object {
    (Visible $_) -and $_.Cached.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Cached.Name -ceq 'Voice Details Voice Connected'
  })
  if ($disconnect.Count -ne 1 -or $connected.Count -ne 1) { return @{status='blocked'} }
  $button = $disconnect[0]
  $invoke = $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
  Authorize 'finish_call'
  $current = (@($startup.processId, $startup.handle) + $connected[0].GetRuntimeId()) -join '.'
  if ($current -cne $expected -or $connected[0].Current.Name -cne 'Voice Details Voice Connected' -or
      $button.Current.Name -cne 'Disconnect' -or -not $button.Current.IsEnabled -or $button.Current.IsOffscreen) {
    return @{status='blocked'}
  }
  if ($script:authorizationExpiresAt -lt [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) { return @{status='blocked'} }
  $invoke.Invoke()
  # Never repeat a click. Confirm we left, even if the peer is still in the DM.
  for ($i=0; $i -lt 5; $i++) {
    Start-Sleep -Milliseconds 160
    $after = CallState
    if ($after.status -eq 'idle' -and $after.reason -eq 'no_local_call') { return @{status='disconnected'} }
    if ($after.token -and $after.token -cne $expected) { break }
  }
  return @{status='unverified'}
}

function ObserverOptions($value) {
  if ($value.operationId -isnot [string] -or $value.operationId -cnotmatch '^[a-f0-9-]{36}$') {
    throw 'Invalid operation identity'
  }
  $options = @{idleTimeoutMs=120000; maxRequests=2000}
  foreach ($name in @('idleTimeoutMs', 'maxRequests')) {
    if ($null -eq $value.PSObject.Properties[$name]) { continue }
    $number = $value.$name
    if ($number -isnot [int] -and $number -isnot [long]) {
      throw "Invalid $name"
    }
    $minimum = if ($name -eq 'idleTimeoutMs') { 1000 } else { 1 }
    $maximum = if ($name -eq 'idleTimeoutMs') { 600000 } else { 10000 }
    if ($number -lt $minimum -or $number -gt $maximum) { throw "Invalid $name" }
    $options[$name] = [int]$number
  }
  return $options
}
function DiscordWindows {
  return @(Get-Process Discord -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
}
function WarmObserverWindow($handle) {
  [NotificationWindow]::WarmAccessibility($handle)
}
function ObserveCallState { return CallState }
function ObserverFailure {
  return @{
    success=$false; uncertain=$false; status='unavailable'
    reason='operation_not_verified'; errorCode=$script:stage
    error='Discord notification operation could not be verified'
  }
}
function ObserveRequest($startup) {
  try {
    ResetObservation
    $windowsNow = @(DiscordWindows)
    if ($windowsNow.Count -ne 1 -or $windowsNow[0].Id -ne $startup.processId -or $windowsNow[0].MainWindowHandle -ne $startup.handle) {
      return @{result=@{status='unavailable'; reason='window_changed'}; stop=$true}
    }
    $script:stage = 'warm_accessibility'
    WarmObserverWindow $startup.handle
    $script:stage = 'verify_channel'
    $state = ObserveCallState
    return @{result=$state; stop=$false}
  } catch {
    return @{result=(ObserverFailure); stop=$false}
  }
}
function StartObserverRead {
  return $script:stdin.ReadLineAsync()
}
function ReadObserverLine($reader, [int]$idleTimeoutMs) {
  # A timeout leaves the same task pending. Never overlap stdin reads.
  if ($null -eq $reader.pending) {
    $reader.pending = StartObserverRead
  }
  if (-not $reader.pending.Wait($idleTimeoutMs)) {
    return @{kind='timeout'}
  }
  $line = $reader.pending.Result
  $reader.pending = $null
  if ($null -eq $line) { return @{kind='eof'} }
  return @{kind='line'; line=$line}
}
function ObserverJson($value) {
  $json = ConvertTo-Json -InputObject $value -Compress -Depth 5
  # Include the Windows line terminator in the conservative byte bound.
  if ([System.Text.Encoding]::UTF8.GetByteCount($json + "`r`n") -ge 4096) {
    throw 'Observer output exceeds protocol limit'
  }
  return $json
}
function WriteObserverLine($value) {
  $json = ObserverJson $value
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}
function ObserveLoop($startup, [string]$operationId, [int]$idleTimeoutMs, [int]$maxRequests) {
  $reader = [pscustomobject]@{pending=$null}
  try {
    WriteObserverLine ([ordered]@{kind='observer_ready'; operationId=$operationId})
    for ($served = 0; $served -lt $maxRequests; $served++) {
      $inputLine = ReadObserverLine $reader $idleTimeoutMs
      if ($inputLine.kind -eq 'timeout' -or $inputLine.kind -eq 'eof') { return 0 }
      try {
        $request = ConvertFrom-Json -InputObject $inputLine.line -ErrorAction Stop
      } catch {
        return 1
      }
      if ($null -eq $request -or $request -isnot [pscustomobject] -or $request.kind -isnot [string]) {
        return 1
      }
      if ($request.kind -ceq 'exit') { return 0 }
      if ($request.kind -cne 'status' -or $request.requestId -isnot [string] -or $request.requestId -cnotmatch '^[0-9]{1,9}$') {
        return 1
      }
      $observation = ObserveRequest $startup
      WriteObserverLine ([ordered]@{kind='status'; requestId=$request.requestId; result=$observation.result})
      if ($observation.stop) { return 0 }
    }
    return 0
  } catch {
    # Protocol/read/write failures never add an unframed error line after ready.
    return 1
  }
}

try {
  $payload = $script:stdin.ReadLine() | ConvertFrom-Json
  if ($payload.action -ceq 'audio') {
    Result @{audio=(Get-AwayAudioReturn)}
    exit 0
  }
  if ([string]$payload.contact.channelId -notmatch '^\d{17,20}$' -or [string]$payload.contact.userId -notmatch '^\d{17,20}$') { throw 'Invalid contact identity' }
  if ([string]::IsNullOrWhiteSpace([string]$payload.contact.displayName)) { throw 'Missing contact display name' }
  $observerOptions = $null
  if ([string]$payload.action -eq 'observe') {
    $observerOptions = ObserverOptions $payload
  }
  $stage = 'initialize_desktop'
  InitializeDesktop
  $stage = 'verify_window'
  $windows = @(DiscordWindows)
  if ($windows.Count -ne 1) { throw 'Expected one approved Discord DM window' }
  $hwnd = $windows[0].MainWindowHandle
  # Capture immutable identity, not a Process object whose properties may change.
  $startup = [pscustomobject]@{processId=$windows[0].Id; handle=$hwnd}
  [NotificationWindow]::WarmAccessibility($hwnd)
  Start-Sleep -Milliseconds 150
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if ($null -eq $root) { throw 'Discord automation root unavailable' }
  switch ([string]$payload.action) {
    'observe' {
      $observerExit = ObserveLoop $startup $payload.operationId $observerOptions.idleTimeoutMs $observerOptions.maxRequests
      exit $observerExit
    }
    'status' { Result (CallState); break }
    'finish' { Result (LeaveOwnedConnection); break }
    'call' {
      $state = CallState
      # Never adopt, interrupt or disconnect a pre-existing voice call.
      if ($state.status -ne 'idle' -or $state.reason -ne 'no_local_call' -or
          (Buttons 'Disconnect').Count -gt 0) { Result @{status='unavailable';reason='existing_or_unknown_call'}; break }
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
      $previousWindow = [NotificationWindow]::GetForegroundWindow()
      Authorize 'prepare_send'
      $stage = 'focus_composer'
      if ($previousWindow -ne $hwnd) {
        if ([NotificationWindow]::GetForegroundWindow() -ne $previousWindow) { throw 'Active window changed' }
        if ([NotificationWindow]::IsIconic($hwnd)) { [void][NotificationWindow]::ShowWindowAsync($hwnd, 9) }
        [Microsoft.VisualBasic.Interaction]::AppActivate($windows[0].Id)
        [void][NotificationWindow]::SetForegroundWindow($hwnd)
      }
      $stage = 'verify_foreground'
      WaitForDiscordWindow $previousWindow $hwnd
      $stage = 'focus_edit'
      $edit.SetFocus()
      $runtime = $edit.GetRuntimeId() -join '.'
      WaitForComposerFocus $runtime $hwnd
      PasteVerifiedDraft $edit $value $text $runtime $hwnd
      SubmitVerifiedMessage $edit $value $text $runtime $hwnd
      $deadline = [DateTime]::UtcNow.AddSeconds(4)
      # Markdown changes accessibility text. The complete draft was matched
      # above; bind the new UI receipt to its plain report/part heading.
      $normalized =[regex]::Replace(($text -split '[\r\n]', 2)[0], '\s+', ' ').Trim()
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
