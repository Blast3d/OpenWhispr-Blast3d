# Uses public Windows UI Automation. No endpoint, browser storage, or mailbox.
$ErrorActionPreference = 'Stop'
$effectStarted = $false
function Reply($value) { $value | ConvertTo-Json -Depth 5 -Compress; exit 0 }
try {
    [Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class RelayDesktopWindow {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    if ($request.action -notin @('bind', 'deliver')) { throw 'Invalid action' }
    $ae = [System.Windows.Automation.AutomationElement]
    $scope = [System.Windows.Automation.TreeScope]::Descendants
    $walker = [System.Windows.Automation.TreeWalker]::RawViewWalker
    function Condition($property, $value) { [System.Windows.Automation.PropertyCondition]::new($property, $value) }
    function RuntimeId($element) { $element.GetRuntimeId() -join ',' }
    function Visible($element) { $element.Current.IsEnabled -and -not $element.Current.IsOffscreen }
    function ComposerBody($element) {
        $cursor = $element
        $body = $null
        $inComposer = $false
        $inReplyChain = $false
        for ($i = 0; $i -lt 12 -and $null -ne $cursor; $i++) {
            $class = $cursor.Current.ClassName
            if ($class -match '_ComposerLayoutBody_') { $body = $cursor }
            if ($class -match '_composer_') { $inComposer = $true }
            if ($class -eq 'reply-chain-host') { $inReplyChain = $true }
            $cursor = $walker.GetParent($cursor)
        }
        if ($body -and $inComposer -and $inReplyChain) { return $body }
        return $null
    }
    function HeaderIsRelay($document) {
        $labels = $document.FindAll($scope, (Condition $ae::NameProperty 'Relay'))
        $count = 0
        foreach ($label in $labels) {
            if ($label.Current.ControlType -ne [System.Windows.Automation.ControlType]::Text -or -not (Visible $label)) { continue }
            $cursor = $walker.GetParent($label)
            for ($i = 0; $i -lt 4 -and $null -ne $cursor; $i++) {
                if ($cursor.Current.ClassName -match 'group/orbit-profile') { $count++; break }
                $cursor = $walker.GetParent($cursor)
            }
        }
        return $count -eq 1
    }
    function Locate($process) {
        if ($process.ProcessName -ne 'ChatGPT' -or $process.MainWindowHandle -eq [IntPtr]::Zero) { throw 'Wrong app' }
        $root = $ae::FromHandle($process.MainWindowHandle)
        $documentCondition = [System.Windows.Automation.AndCondition]::new(
            (Condition $ae::ControlTypeProperty ([System.Windows.Automation.ControlType]::Document)),
            (Condition $ae::AutomationIdProperty 'RootWebArea'))
        $documents = $root.FindAll($scope, $documentCondition)
        if ($documents.Count -ne 1) { throw 'Ambiguous document' }
        $document = $documents[0]
        if ($document.Current.Name -ne 'Relay' -or -not (Visible $document) -or -not (HeaderIsRelay $document)) { throw 'Wrong Relay view' }
        $edits = $document.FindAll($scope, (Condition $ae::ControlTypeProperty ([System.Windows.Automation.ControlType]::Edit)))
        $composers = @()
        foreach ($edit in $edits) {
            if ($edit.Current.Name -eq 'Message' -and $edit.Current.ClassName -eq 'ProseMirror' -and (Visible $edit)) {
                $body = ComposerBody $edit
                if ($null -ne $body) { $composers += [pscustomobject]@{ edit = $edit; body = $body } }
            }
        }
        if ($composers.Count -ne 1) { throw 'Ambiguous composer' }
        $valuePattern = $composers[0].edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        if ($valuePattern.Current.IsReadOnly) { throw 'Composer is not writable' }
        $buttons = $composers[0].body.FindAll($scope, (Condition $ae::NameProperty 'Send'))
        $sendButtons = @($buttons | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and -not $_.Current.IsOffscreen })
        if ($sendButtons.Count -ne 1) { throw 'Ambiguous Send control' }
        return [pscustomobject]@{ document = $document; edit = $composers[0].edit; send = $sendButtons[0] }
    }
    function MakeBinding($process, $controls) {
        return [pscustomobject]@{
            name = 'Relay'; pid = $process.Id; hwnd = $process.MainWindowHandle.ToString('x')
            startedAt = $process.StartTime.ToUniversalTime().ToString('o')
            documentId = RuntimeId $controls.document; composerId = RuntimeId $controls.edit; sendId = RuntimeId $controls.send
        }
    }
    function AssertBinding($process, $controls, $binding) {
        $current = MakeBinding $process $controls
        foreach ($field in @('name', 'pid', 'hwnd', 'startedAt', 'documentId', 'composerId', 'sendId')) {
            if ([string]$current.$field -cne [string]$binding.$field) { throw 'Relay binding changed' }
        }
        if ([RelayDesktopWindow]::GetForegroundWindow() -ne $process.MainWindowHandle) { throw 'Relay is not foreground' }
    }
    if ($request.action -eq 'bind') {
        if ($request.expectedName -cne 'Relay') { throw 'Invalid destination' }
        $candidates = @()
        foreach ($process in @(Get-Process -Name ChatGPT -ErrorAction SilentlyContinue)) {
            try { $controls = Locate $process; $candidates += [pscustomobject]@{ process = $process; controls = $controls } } catch { }
        }
        if ($candidates.Count -ne 1) { throw 'Relay is unavailable or ambiguous' }
        $binding = MakeBinding $candidates[0].process $candidates[0].controls
        Reply @{ status = 'bound'; binding = $binding; identityLevel = 'active-relay-view'; cloudThreadIdVerified = $false }
    }
    $binding = $request.binding
    if ($binding.name -cne 'Relay' -or $request.text -isnot [string] -or -not $request.text.Trim() -or $request.text.Length -gt 16384) { throw 'Invalid delivery request' }
    $process = Get-Process -Id ([int]$binding.pid) -ErrorAction Stop
    $controls = Locate $process
    AssertBinding $process $controls $binding
    $value = $controls.edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    if ($value.Current.IsReadOnly -or -not [string]::IsNullOrEmpty($value.Current.Value)) { throw 'Composer has a draft or is not writable' }
    $bodyCondition = Condition $ae::NameProperty ([string]$request.text)
    $beforeCount = $controls.document.FindAll($scope, $bodyCondition).Count
    $controls.edit.SetFocus()
    AssertBinding $process $controls $binding
    $focused = $ae::FocusedElement
    if ((RuntimeId $focused) -cne [string]$binding.composerId) { throw 'Composer focus changed' }
    if (-not [string]::IsNullOrEmpty($value.Current.Value)) { throw 'Composer changed before input' }
    $effectStarted = $true
    # Normal accessible text entry: clipboard contents and keyboard shortcuts are untouched.
    $value.SetValue([string]$request.text)
    $draftVerified = $false
    for ($i = 0; $i -lt 10; $i++) {
        if ($value.Current.Value -ceq [string]$request.text) { $draftVerified = $true; break }
        Start-Sleep -Milliseconds 80
    }
    if (-not $draftVerified) { throw 'Input could not be verified' }
    if ($request.send -ne $true) { Reply @{ status = 'draft'; draftVerified = $true; cloudReceipt = $false } }
    $controls = Locate $process
    AssertBinding $process $controls $binding
    if ((RuntimeId $ae::FocusedElement) -cne [string]$binding.composerId) { throw 'Focus changed before Send' }
    if (-not $controls.send.Current.IsEnabled -or $value.Current.Value -cne [string]$request.text) { throw 'Send is unavailable or draft changed' }
    $invoke = $controls.send.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $invoke.Invoke()
    for ($i = 0; $i -lt 30; $i++) {
        $current = Locate $process
        AssertBinding $process $current $binding
        $currentValue = $current.edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        $cleared = [string]::IsNullOrEmpty($currentValue.Current.Value)
        $echo = $current.document.FindAll($scope, $bodyCondition).Count -gt $beforeCount
        if ($cleared -and $echo) { Reply @{ status = 'submitted'; composerCleared = $true; uiEchoObserved = $true; cloudReceipt = $false } }
        Start-Sleep -Milliseconds 100
    }
    throw 'UI submission is unconfirmed'
} catch {
    # Do not disclose UI text, private message content, or raw exception details.
    if ($effectStarted) { Reply @{ status = 'uncertain'; effect = 'possible'; cloudReceipt = $false } }
    Reply @{ status = 'blocked'; effect = 'none'; cloudReceipt = $false }
}
