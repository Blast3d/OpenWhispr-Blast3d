const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  createDiscordNotificationTransport,
  runDesktop,
  desktopHelperPath,
  normalizeSendResult,
} = require("../../src/helpers/discordNotificationTransport");
const contact = {
  userId: "123456789012345678",
  channelId: "234567890123456789",
  displayName: "Self",
};

test("Away route checks only inspect the mixer and the already open Discord view", async () => {
  const actions = [];
  let result;
  const make = (senderDisplayName = "Local") =>
    createDiscordNotificationTransport({
      senderDisplayName,
      serialize: (fn) => fn(),
      openExternal: () => assert.fail("inspection must not change views"),
      desktop: async (request) => {
        actions.push(request.action);
        if (request.action === "audio") assert.deepEqual(request, { action: "audio" });
        return result;
      },
    });
  const adapter = make();
  const approved = { ...contact, success: true };
  assert.equal(await make("").inspectSender(approved), "not_pinned");
  assert.equal(await adapter.inspectSender({}), "not_configured");
  assert.deepEqual(actions, []);
  for (const [state, expected] of [
    [{ errorCode: "verify_sender" }, "unverified"],
    [{ errorCode: "verify_channel" }, "other_view"],
    [{ status: "answered", token: "private" }, "unknown"],
    [{ status: "idle", reason: "no_local_call" }, "verified"],
  ]) {
    result = state;
    assert.equal(await adapter.inspectSender(approved), expected);
  }
  for (const audio of ["ready", "return_off", "return_muted", "input_muted", "mixer_stopped"]) {
    result = { audio };
    assert.equal(await adapter.inspectAudio(), audio);
  }
  result = { audio: "private desktop info" };
  assert.equal(await adapter.inspectAudio(), "unknown");
  assert.deepEqual([...new Set(actions)], ["status", "audio"]);
});

test("production B1 reader handles mixer layouts, mutes and API errors", {
  skip: process.platform !== "win32",
}, () => {
  const result = require("node:child_process").spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
      path.resolve(__dirname, "../fixtures/away-audio-return.ps1"), desktopHelperPath()],
    { windowsHide: true, encoding: "utf8", timeout: 15000 }
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.stdout.match(/^PASS /gm)?.length, 19);
});

test("send confirmation requires a new receipt in the exact approved DM", () => {
  const result = normalizeSendResult(
    { success: true, receipt: `chat-messages-${contact.channelId}-345678901234567890` },
    contact
  );
  assert.equal(result.success, true);
  assert.equal(result.receiptVerified, true);
  assert.equal(result.messageStage, "verify_receipt");
  assert.equal(result.receipt, undefined);
  for (const receipt of [
    undefined,
    "private desktop text",
    "chat-messages-999999999999999999-345678901234567890",
  ]) {
    const failed = normalizeSendResult({ success: true, receipt }, contact);
    assert.equal(failed.success, false);
    assert.equal(failed.uncertain, true);
    assert.equal(failed.receiptVerified, false);
  }
  const draft = normalizeSendResult(
    { success: false, uncertain: false, errorCode: "check_draft" },
    contact
  );
  assert.equal(draft.messageStatus, "draft_blocked");
  assert.equal(draft.messageStage, "check_draft");
});

test("native composer selection verifies the approved channel before accepting a changed display name", () => {
  if (process.platform !== "win32") return;
  const { spawnSync } = require("node:child_process");
  const source = fs.readFileSync(
    path.join(__dirname, "../../src/helpers/windows-discord-notification.ps1"),
    "utf8"
  );
  const selector = source.match(/function ApprovedComposer \{[\s\S]*?\r?\n\}/)?.[0];
  assert.ok(selector, "a channel-bound composer selector is required");
  const script = `
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $script:verified=0; $script:wrongChannel=$false
    function Refresh { if($script:wrongChannel){throw 'Wrong channel'}; $script:verified++ }
    function Visible($element){ return $element.Current.IsEnabled -and -not $element.Current.IsOffscreen }
    ${selector}
    $edit=[pscustomobject]@{Current=[pscustomobject]@{Name='Message @Changed Display';ControlType=[System.Windows.Automation.ControlType]::Edit;IsEnabled=$true;IsOffscreen=$false}}
    $edit | Add-Member -MemberType NoteProperty -Name Cached -Value $edit.Current
    $script:all=@($edit)
    if((ApprovedComposer).Current.Name -ne 'Message @Changed Display' -or $script:verified -ne 1){throw 'Approved channel was not checked'}
    $script:wrongChannel=$true; $refused=$false
    try{[void](ApprovedComposer)}catch{$refused=$true}
    if(-not $refused){throw 'Wrong channel accepted'}
    $script:wrongChannel=$false; $script:all=@($edit,$edit); $refused=$false
    try{[void](ApprovedComposer)}catch{$refused=$true}
    if(-not $refused){throw 'Ambiguous composers accepted'}
    'passed'
  `;
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", windowsHide: true }
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
function fixture(states, options = {}) {
  let time = 0;
  let locked = false;
  let queue = Promise.resolve();
  const actions = [];
  const urls = [];
  const transport = createDiscordNotificationTransport({
    openExternal: async (url) => {
      assert.equal(locked, true);
      urls.push(url);
    },
    serialize: (fn) => {
      const result = queue.then(async () => {
        locked = true;
        try {
          return await fn();
        } finally {
          locked = false;
        }
      });
      queue = result.catch(() => {});
      return result;
    },
    desktop: async (payload) => {
      assert.equal(locked, true);
      actions.push(payload.action);
      if (options.desktop) return options.desktop(payload);
      return payload.action === "send"
        ? { success: true, receipt: `chat-messages-${contact.channelId}-345678901234567890` }
        : states.shift() || { status: "ringing", token: "a" };
    },
    wait: async (ms) => {
      time += ms;
      options.onWait?.();
    },
    now: () => time,
    ringTimeoutMs: 1200,
  });
  return { transport, actions, urls };
}

test("native draft verification waits for asynchronous Discord updates and preserves mismatches", () => {
  if (process.platform !== "win32") return;
  const { spawnSync } = require("node:child_process");
  const source = fs.readFileSync(
    path.join(__dirname, "../../src/helpers/windows-discord-notification.ps1"),
    "utf8"
  );
  const waitForDraft = source.match(/function WaitForVerifiedDraft[^\n]*\{[\s\S]*?\r?\n\}/)?.[0];
  const matcher = source.match(/function DraftMatches[^\n]*\{[\s\S]*?\r?\n\}/)?.[0];
  assert.ok(
    waitForDraft,
    "Discord updates its draft after SetValue returns; verification must wait"
  );
  const script = `
    $ErrorActionPreference='Stop'
    ${matcher}
    ${waitForDraft}
    $script:reads=0
    $current=[pscustomobject]@{}
    $current | Add-Member -MemberType ScriptProperty -Name Value -Value { $script:reads++; if($script:reads -lt 3){return ''}; return "full report\nsecond line" }
    $value=[pscustomobject]@{Current=$current}
    WaitForVerifiedDraft $value "full report\nsecond line" 250
    if($script:reads -lt 3){throw 'Asynchronous draft was not observed'}
    $mismatch=[pscustomobject]@{Current=[pscustomobject]@{Value='user changed the draft'}}
    $refused=$false
    try{WaitForVerifiedDraft $mismatch 'full report' 50}catch{$refused=$true}
    if(-not $refused -or $mismatch.Current.Value -cne 'user changed the draft'){throw 'Mismatch was accepted or overwritten'}
    if(-not (DraftMatches ('first'+[char]13+[char]10+'second') "first\nsecond")){throw 'CRLF/LF not handled'}
    if(DraftMatches 'REPORT' 'report'){throw 'Case-only change accepted'}
    if(DraftMatches ('first'+[char]13+'second') "first\nsecond"){throw 'Lone CR ignored'}
    'passed'
  `;
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", windowsHide: true }
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("native paste rechecks authorization, focus and draft and restores its clipboard", () => {
  if (process.platform !== "win32") return;
  const { spawnSync } = require("node:child_process");
  const source = fs.readFileSync(
    path.join(__dirname, "../../src/helpers/windows-discord-notification.ps1"),
    "utf8"
  );
  const paste = source.match(/function PasteVerifiedDraft[^\n]*\{[\s\S]*?\r?\n\}/)?.[0];
  assert.ok(paste, "Discord rich text requires a real paste event");
  const script = `
    $ErrorActionPreference='Stop'
    $script:events=[System.Collections.Generic.List[string]]::new()
    $script:expired=$false; $script:changedClipboard=$false; $script:changedDraft=$false; $script:wrongDraft=$false; $script:changedOriginal=$false
    $script:assertCount=0
    function SaveDraftClipboard {$script:events.Add('save');return [pscustomobject]@{saved=$true;Data=$script:currentClipboard}}
    function Refresh {$script:events.Add('refresh');$script:currentClipboard='copied during UI walk'}
    function Authorize($effect) {$script:events.Add('authorize:'+$effect);if($script:changedDraft){$script:value.Current.Value='user draft'}}
    function AssertComposerInput($edit,$runtime,$hwnd) {$script:assertCount++;$script:events.Add('assert');if($script:expired -and $script:assertCount -eq 2){throw 'expired'}}
    function EmptyComposer($text) {return [string]::IsNullOrWhiteSpace($text)}
    function ConfirmOriginalClipboard($original) {$script:events.Add('confirm_original');if($script:changedOriginal){throw 'new copy'};if($original.Data -cne 'copied during UI walk'){throw 'Stale clipboard snapshot'}}
    function SetDraftClipboard($text) {$script:events.Add('write');return 42}
    function ConfirmDraftClipboard($text,$sequence) {$script:events.Add('confirm');if($script:changedClipboard){throw 'changed'};if($script:lateEdit){$script:value.Current.Value='new user draft'}}
    function SendDraftPaste {$script:events.Add('paste');$script:value.Current.Value=if($script:wrongDraft){'wrong text'}else{'full report'}}
    function WaitForVerifiedDraft($value,$text) {$script:events.Add('wait');if($value.Current.Value -cne $text){throw 'mismatch'}}
    function RestoreDraftClipboard($original,$sequence) {$script:events.Add('restore');if(-not $original.saved -or $sequence -ne 42){throw 'wrong restore'}}
    ${paste}
    $script:value=[pscustomobject]@{Current=[pscustomobject]@{Value='';IsReadOnly=$false}}
    PasteVerifiedDraft 'edit' $script:value 'full report' 'runtime' 'window'
    if(($script:events -join ',') -cne 'refresh,save,authorize:set_draft,assert,confirm_original,write,confirm,assert,paste,wait,restore'){throw 'Guard or clipboard order changed'}
    foreach($case in @('expired','changedClipboard','changedDraft','wrongDraft','changedOriginal','lateEdit')){
      $script:expired=$false; $script:changedClipboard=$false; $script:changedDraft=$false; $script:wrongDraft=$false; $script:changedOriginal=$false
      Set-Variable -Scope Script -Name $case -Value $true
      $script:assertCount=0; $script:events.Clear(); $script:value.Current.Value=''
      $refused=$false
      try{PasteVerifiedDraft 'edit' $script:value 'full report' 'runtime' 'window'}catch{$refused=$true}
      if(-not $refused){throw 'Unsafe paste accepted'}
      if($case -ne 'wrongDraft' -and $script:events.Contains('paste')){throw 'Paste bypassed a guard'}
      if($case -eq 'lateEdit' -and $script:value.Current.Value -cne 'new user draft'){throw 'User text lost during clipboard check'}
      if($case -in @('changedDraft','changedOriginal')){
        if($script:events.Contains('write')){throw 'Pre-existing clipboard or draft overwritten'}
        if($case -eq 'changedDraft' -and $script:value.Current.Value -cne 'user draft'){throw 'User draft changed'}
      }elseif(-not $script:events.Contains('restore')){throw 'Temporary clipboard not restored'}
    }
    'passed'
  `;
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", windowsHide: true }
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("Discord can wait for focus and a busy clipboard without retrying input or accepting a changed copy", () => {
  if (process.platform !== "win32") return;
  const { spawnSync } = require("node:child_process");
  const source = fs.readFileSync(
    path.join(__dirname, "../../src/helpers/windows-discord-notification.ps1"),
    "utf8"
  );
  const functions = ["WaitForDiscordWindow", "WaitForComposerFocus", "ConfirmDraftClipboard", "DraftMatches"].map((name) => {
    const fn = source.match(new RegExp(`function ${name}[^\\n]*\\{[\\s\\S]*?\\r?\\n\\}`))?.[0];
    assert.ok(fn, name);
    return fn
      .replaceAll("[NotificationWindow]", "[FixtureWindow]")
      .replaceAll("[System.Windows.Forms.Clipboard]", "[FixtureClipboard]")
      .replaceAll("[System.Windows.Forms.TextDataFormat]::UnicodeText", "1");
  });
  const script = `
    $ErrorActionPreference='Stop'
    Add-Type @'
    public static class FixtureWindow {
      public static int Active = 7;
      public static int PendingReads;
      public static int GetForegroundWindow(){return PendingReads-- > 0 ? 5 : Active;}
      public static uint Sequence = 42;
      public static uint GetClipboardSequenceNumber(){return Sequence;}
    }
    public static class FixtureClipboard {
      public static int Reads;
      public static int Locks;
      public static bool Changed;
      public static string GetText(int format) {
        Reads++;
        if (Reads <= Locks) throw new System.Runtime.InteropServices.ExternalException("busy", -2147221040);
        if (Changed) FixtureWindow.Sequence++;
        return "list";
      }
    }
'@
    ${functions.join("\n")}
    $script:polls=0
    $edit=[pscustomobject]@{}
    $edit | Add-Member -MemberType ScriptMethod -Name GetRuntimeId -Value {return @(42,7)}
    function FocusedComposer { $script:polls++;if($script:polls -ge 2){return $edit} }
    $script:authorizationExpiresAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()+5000
    [FixtureWindow]::PendingReads=2
    WaitForDiscordWindow 5 7
    if([FixtureWindow]::PendingReads -ne -1){throw 'Did not wait for foreground'}
    [FixtureWindow]::PendingReads=1
    $refused=$false
    try{WaitForDiscordWindow 6 7}catch{$refused=$true}
    if(-not $refused -or [FixtureWindow]::PendingReads -ne 0){throw 'Ignored a third foreground window'}
    $script:authorizationExpiresAt=0
    $refused=$false
    try{WaitForDiscordWindow 7 7}catch{$refused=$true}
    if(-not $refused){throw 'Accepted expired focus grant'}
    WaitForComposerFocus '42.7' 7
    if($script:polls -ne 2){throw 'Did not wait for focus'}
    [FixtureWindow]::Active=8
    $refused=$false
    try{WaitForComposerFocus '42.7' 7}catch{$refused=$true}
    if(-not $refused -or $script:polls -ne 2){throw 'Followed focus to another window'}
    $script:authorizationExpiresAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()+5000
    [FixtureClipboard]::Locks=1
    ConfirmDraftClipboard 'list' 42
    if([FixtureClipboard]::Reads -ne 2){throw 'Transient contention not handled'}
    foreach($case in @('locked','expired','mismatch','changed','replaced')){
      [FixtureClipboard]::Reads=0; [FixtureClipboard]::Locks=0; [FixtureClipboard]::Changed=$false
      [FixtureWindow]::Sequence=42
      $script:authorizationExpiresAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()+5000
      $expected='list'; $limit=1
      switch($case){
        'locked' {[FixtureClipboard]::Locks=10;$limit=3}
        'expired' {[FixtureClipboard]::Locks=1;$script:authorizationExpiresAt=0}
        'mismatch' {$expected='List'}
        'changed' {[FixtureClipboard]::Changed=$true}
        'replaced' {[FixtureWindow]::Sequence=43;$limit=0}
      }
      $refused=$false
      try{ConfirmDraftClipboard $expected 42}catch{$refused=$true}
      if(-not $refused -or [FixtureClipboard]::Reads -ne $limit){throw "Unexpected clipboard result for $case"}
    }
    'passed'
  `;
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", windowsHide: true }
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /passed/);
});

test("native clipboard restoration preserves a newer user copy", () => {
  if (process.platform !== "win32") return;
  const { spawnSync } = require("node:child_process");
  const source = fs.readFileSync(
    path.join(__dirname, "../../src/helpers/windows-discord-notification.ps1"),
    "utf8"
  );
  const restore = source.match(/function RestoreDraftClipboard[^\n]*\{[\s\S]*?\r?\n\}/)?.[0];
  assert.ok(restore);
  // Rebind static OS services to in-memory fakes; execute the maintained function.
  const functionUnderTest = restore
    .replaceAll("[NotificationWindow]", "[FixtureWindow]")
    .replaceAll("[System.Windows.Forms.Clipboard]", "[FixtureClipboard]");
  const script = `
    $ErrorActionPreference='Stop'
    Add-Type @'
    public static class FixtureWindow { public static uint Sequence=43; public static uint GetClipboardSequenceNumber(){return Sequence;} }
    public static class FixtureClipboard { public static int Clears=0; public static int Restores=0; public static void Clear(){Clears++;} public static void SetDataObject(object data,bool persist){Restores++;} }
'@
    ${functionUnderTest}
    $data=[pscustomobject]@{}
    $data | Add-Member -MemberType ScriptMethod -Name GetFormats -Value {param($convert);return @('UnicodeText')}
    $saved=[pscustomobject]@{Data=$data}
    RestoreDraftClipboard $saved 42
    if([FixtureClipboard]::Clears -ne 0 -or [FixtureClipboard]::Restores -ne 0){throw 'New user copy overwritten'}
    [FixtureWindow]::Sequence=42
    RestoreDraftClipboard $saved 42
    if([FixtureClipboard]::Restores -ne 1){throw 'Owned clipboard not restored'}
    'passed'
  `;
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", windowsHide: true }
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("answered peer returns without any disconnect action", async () => {
  const f = fixture([
    { status: "ringing", started: true, token: "a" },
    { status: "answered", token: "a" },
  ]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "answered"
  );
  assert.deepEqual(f.actions, ["call", "status"]);
  assert.match(f.urls[0], /^discord:\/\/-\/channels\/@me\/234567890123456789$/);
});

test("same-call verification is read-only and rejects replaced or missing connections", async () => {
  for (const [state, expected] of [
    [{ status: "answered", token: "a" }, "answered"],
    [{ status: "answered", token: "b" }, "unavailable"],
    [{ status: "answered" }, "unavailable"],
    [{ status: "idle", reason: "no_local_call" }, "unavailable"],
    [{ status: "ringing", token: "a" }, "ringing"],
  ]) {
    const f = fixture([state]);
    const result = await f.transport.verifyCall(contact, { token: "a", authorize: () => true });
    assert.equal(result.status, expected);
    assert.deepEqual(f.actions, ["status"]);
    assert.deepEqual(f.urls, []);
  }
  const f = fixture([]);
  assert.equal(
    (await f.transport.verifyCall(contact, { authorize: () => true })).status,
    "unavailable"
  );
  assert.deepEqual(f.actions, []);
});

test("same-call verification rechecks permission after a delayed observation", async () => {
  let allowed = true;
  const f = fixture([], {
    desktop: async () => {
      allowed = false;
      return { status: "answered", token: "a" };
    },
  });
  const result = await f.transport.verifyCall(contact, { token: "a", authorize: () => allowed });
  assert.equal(result.status, "unavailable");
  assert.equal(result.reason, "authorization_revoked");
});

test("unanswered call expires without invoking Disconnect", async () => {
  const f = fixture([{ status: "ringing", started: true, token: "a" }]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "unanswered"
  );
  assert.ok(f.actions.every((action) => ["call", "status"].includes(action)));
});

test("explicit retry obtains fresh idle evidence before a new call", async () => {
  const f = fixture([
    { status: "idle", reason: "no_local_call" },
    { status: "ringing", started: true, token: "a" },
    { status: "answered", token: "a" },
  ]);
  const result = await f.transport.call(contact, { requireIdle: true, authorize: () => true });
  assert.equal(result.status, "answered");
  assert.deepEqual(f.actions, ["status", "call", "status"]);
});

test("retry refuses a ringing, answered, unavailable or ambiguous fresh snapshot", async () => {
  for (const status of ["ringing", "answered", "unavailable", "unknown"]) {
    const f = fixture([{ status, token: "a" }]);
    const result = await f.transport.call(contact, { requireIdle: true, authorize: () => true });
    assert.equal(result.status, "unavailable");
    assert.equal(result.reason, "retry_call_not_idle");
    assert.deepEqual(f.actions, ["status"]);
  }
});

test("retry cancels after idle verification if policy changed or another call appeared", async () => {
  let allowed = true;
  const revoked = fixture([], {
    desktop: async () => {
      allowed = false;
      return { status: "idle", reason: "no_local_call" };
    },
  });
  assert.equal(
    (
      await revoked.transport.call(contact, {
        requireIdle: true,
        authorize: () => allowed,
      })
    ).reason,
    "authorization_revoked"
  );
  assert.deepEqual(revoked.actions, ["status"]);
  const raced = fixture([
    { status: "idle", reason: "no_local_call" },
    { status: "answered", token: "replacement" },
  ]);
  assert.equal(
    (
      await raced.transport.call(contact, {
        requireIdle: true,
        authorize: () => true,
      })
    ).reason,
    "retry_call_not_started"
  );
  assert.deepEqual(raced.actions, ["status", "call"]);
});

test("started ringing followed by idle records verified no-answer proof", async () => {
  const f = fixture([
    { status: "ringing", started: true, token: "a" },
    { status: "idle", reason: "no_local_call" },
  ]);
  const result = await f.transport.call(contact, { authorize: () => true });
  assert.equal(result.status, "unanswered");
  assert.deepEqual(result.attempt, {
    started: true,
    ringingObserved: true,
    answeredObserved: false,
    unknownObserved: false,
  });
});

test("an unknown observation remains in retry proof even if subsequent snapshots ring", async () => {
  const f = fixture([
    { status: "unknown", started: true, token: "a" },
    { status: "ringing", token: "a" },
    { status: "ringing", token: "a" },
  ]);
  const result = await f.transport.call(contact, { authorize: () => true });
  assert.equal(result.status, "unanswered");
  assert.equal(result.attempt.started, true);
  assert.equal(result.attempt.ringingObserved, true);
  assert.equal(result.attempt.unknownObserved, true);
});

test("answer on final status poll wins over deadline", async () => {
  const f = fixture([
    { status: "ringing", started: true, token: "a" },
    { status: "ringing", token: "a" },
    { status: "answered", token: "a" },
  ]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "answered"
  );
});

test("desktop effects hold the shared operation lock while ringing yields to a queued send", async () => {
  const f = fixture([
    { status: "ringing", started: true, token: "a" },
    { status: "answered", token: "a" },
  ]);
  await Promise.all([
    f.transport.call(contact, { signal: new AbortController().signal, authorize: () => true }),
    f.transport.send(contact, "Done", { authorize: () => true }),
  ]);
  assert.deepEqual(f.actions, ["call", "send", "status"]);
});

test("abort before start has no desktop effect, and missing DM ID is refused", async () => {
  const f = fixture([]);
  const controller = new AbortController();
  controller.abort();
  await f.transport.call(contact, { signal: controller.signal, authorize: () => true });
  assert.equal(f.actions.length + f.urls.length, 0);
  assert.deepEqual(
    await f.transport.send({ ...contact, channelId: "" }, "Done", { authorize: () => true }),
    { success: false, uncertain: false, status: "unavailable", reason: "navigation_failed" }
  );
});

test("packaged desktop helper resolves only the exact app ASAR directory to an unpacked absolute file", () => {
  const resourcesPath = path.resolve("candidate", "resources");
  const helperDirectory = path.join(resourcesPath, "app.asar", "src", "helpers");
  assert.equal(
    desktopHelperPath({ resourcesPath, helperDirectory }),
    path.join(
      resourcesPath,
      "app.asar.unpacked",
      "src",
      "helpers",
      "windows-discord-notification.ps1"
    )
  );
  for (const other of [
    path.resolve("other", "app.asar", "src", "helpers"),
    path.join(resourcesPath, "app.asar.backup", "src", "helpers"),
  ]) {
    assert.equal(
      desktopHelperPath({ resourcesPath, helperDirectory: other }),
      path.join(other, "windows-discord-notification.ps1")
    );
  }
});

test("call token replacement is not treated as an answered owned call", async () => {
  const f = fixture([
    { status: "ringing", started: true, token: "a" },
    { status: "answered", token: "b" },
  ]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "unavailable"
  );
});

test("starting a call allows the desktop to leave its initial idle frame", async () => {
  const f = fixture([
    { status: "idle", started: true },
    { status: "ringing", token: "connection" },
    { status: "answered", token: "connection" },
  ]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "answered"
  );
  assert.deepEqual(f.actions, ["call", "status", "status"]);
});

test("idle after observing the active call stops polling without redialing", async () => {
  const f = fixture([
    { status: "unknown", started: true, token: "connection" },
    { status: "idle", reason: "no_local_call" },
  ]);
  const result = await f.transport.call(contact, {
    signal: new AbortController().signal,
    authorize: () => true,
  });
  assert.equal(result.status, "unavailable");
  assert.equal(result.reason, "no_local_call");
  assert.deepEqual(f.actions, ["call", "status"]);
});

test("an already answered approved call is reused without polling or dialing", async () => {
  const f = fixture([{ status: "answered", token: "connection" }]);
  assert.equal(
    (
      await f.transport.call(contact, {
        signal: new AbortController().signal,
        authorize: () => true,
      })
    ).status,
    "answered"
  );
  assert.deepEqual(f.actions, ["call"]);
});

test(
  "actual PowerShell detector uses voice participants and approved handles, not presence badges",
  { skip: process.platform !== "win32" },
  () => {
    const { spawnSync } = require("node:child_process");
    const n = (type, name = "", children = [], extra = {}) => ({ type, name, children, ...extra });
    const participant = (name, extra = {}) =>
      n(
        "ListItem",
        "",
        [
          n("Group", "", [
            n("Button", name, [], { class: "focusTarget_fixture", hidden: extra.hidden }),
            ...(extra.avatar ? [n("Image", "", [], { class: "voiceAvatar_fixture" })] : []),
          ]),
        ],
        { class: "transition_fixture participant_fixture", hidden: extra.hiddenRow }
      );
    const snapshot = (options = {}) =>
      n("Pane", "Approved DM", [
        n("Group", "User status and settings", [
          ...(options.disconnected
            ? []
            : [
                n("Button", "Voice Details Voice Connected", [], { runtimeId: [42, 7] }),
                n("Hyperlink", options.otherCall ? "Other" : "Self"),
                n("Button", "Disconnect"),
              ]),
        ]),
        ...(options.disconnected || options.otherCall ? [n("Button", "Start Voice Call")] : []),
        n("Group", "In a call (Self)", [], { runtimeId: options.badgeId || [42, 999] }),
        n("Button", "Self"), // DM header is never remote-answer proof.
        ...(options.stopRinging ? [n("Button", "Stop Ringing")] : []),
        ...(!options.noRegion && !options.disconnected
          ? [
              n(
                "List",
                "",
                [
                  participant("sender_handle"),
                  ...(options.localOnly
                    ? []
                    : [
                        participant(
                          options.wrongPeer
                            ? "someone_else"
                            : options.muted
                              ? "self_handle, Muted"
                              : options.deafened
                                ? "self_handle, Deafened"
                                : options.unknownSuffix
                                  ? "self_handle, Unrecognized"
                                  : "self_handle",
                          {
                            hidden: options.hiddenPeer,
                            avatar: options.avatar,
                            hiddenRow: options.hiddenRow,
                          }
                        ),
                      ]),
                  ...(options.thirdPeer ? [participant("another_person")] : []),
                  ...(options.ringing
                    ? [n("Text", options.ringingWhitespace ? "Ringing " : "Ringing")]
                    : []),
                ],
                { class: "root_fixture voiceCallWrapper_fixture" }
              ),
            ]
          : []),
      ]);
    const definitions = [
      ["peer tile alone cannot prove pickup", {}, "present"],
      ["changed presence badge", { badgeId: [42, 1000] }, "present"],
      ["local Voice Connected alone", { localOnly: true }, "unknown"],
      ["presence and DM header only", { noRegion: true }, "unknown"],
      ["wrong active voice target", { otherCall: true }, "unknown"],
      ["wrong participant", { wrongPeer: true }, "unknown"],
      ["offscreen participant", { hiddenPeer: true }, "unknown"],
      [
        "visible muted avatar with offscreen focus label",
        { muted: true, hiddenPeer: true, avatar: true },
        "present",
      ],
      [
        "hidden participant row remains rejected",
        { muted: true, hiddenPeer: true, avatar: true, hiddenRow: true },
        "unknown",
      ],
      [
        "unrecognized participant suffix remains rejected",
        { unknownSuffix: true, avatar: true },
        "unknown",
      ],
      ["unexpected third participant", { thirdPeer: true }, "unknown"],
      ["ringing recipient tile", { ringing: true }, "ringing"],
      [
        "ringing status with surrounding whitespace",
        { ringing: true, ringingWhitespace: true },
        "ringing",
      ],
      ["ring control outside the participant list", { stopRinging: true }, "ringing"],
      ["deafened peer cannot hear the greeting", { deafened: true }, "unavailable"],
      ["disconnected", { disconnected: true }, "idle"],
    ];
    const cases = definitions.map(([name, options]) => ({
      name,
      tree: snapshot(options),
      contact: { displayName: "Self", readbackAuthors: ["Self", "self_handle"] },
    }));
    const result = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        path.join(__dirname, "../fixtures/discord-notification-call-state.ps1"),
      ],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 10000,
        input: JSON.stringify(cases),
        env: {
          ...process.env,
          NOTIFICATION_HELPER_TEST: path.join(
            __dirname,
            "../../src/helpers/windows-discord-notification.ps1"
          ),
        },
      }
    );
    assert.equal(result.status, 0, result.stderr);
    const actual = JSON.parse(result.stdout);
    definitions.forEach(([name, , expected], i) =>
      assert.equal(actual[i].result.status, expected, name)
    );
    assert.equal(actual[0].result.canLeave, true);
    assert.equal(actual[2].result.canLeave, true, "the PC can be left alone in its own call");
    for (const i of [3, 4, 5, 6, 8, 9, 10])
      assert.notEqual(actual[i].result.canLeave, true, definitions[i][0]);
    assert.equal(
      actual[0].result.token,
      actual[1].result.token,
      "presence changes must not replace the connection token"
    );
  }
);

test("unsupported platforms fail without starting a helper", async () => {
  const result = await runDesktop(
    { action: "send" },
    {
      platform: "linux",
      spawnImpl: () => {
        throw new Error("must not run");
      },
    }
  );
  assert.equal(result.success, false);
});

test("configured sender is checked on call, status and message operations", async () => {
  const payloads = [];
  const transport = createDiscordNotificationTransport({
    senderDisplayName: "ExampleRouter",
    openExternal: async () => {},
    serialize: (fn) => fn(),
    wait: async () => {},
    desktop: async (payload) => {
      payloads.push(payload);
      if (payload.action === "call") return { status: "ringing", started: true };
      if (payload.action === "status") return { status: "answered" };
      return { success: true };
    },
  });
  await transport.call(contact, { signal: new AbortController().signal, authorize: () => true });
  await transport.send(contact, "Done", { authorize: () => true });
  assert.deepEqual(
    payloads.map((p) => p.action),
    ["call", "status", "send"]
  );
  assert.ok(payloads.every((p) => p.senderDisplayName === "ExampleRouter"));
});

test(
  "Discord empty-composer sentinel is accepted without ignoring real drafts",
  { skip: process.platform !== "win32" },
  () => {
    const { spawnSync } = require("node:child_process");
    const helper = path.join(__dirname, "../../src/helpers/windows-discord-notification.ps1");
    const script = `$tokens=$null; $errors=$null; $ast=[System.Management.Automation.Language.Parser]::ParseFile($env:NOTIFICATION_HELPER_TEST,[ref]$tokens,[ref]$errors); if($errors.Count){throw 'parse failed'}; $fn=$ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'EmptyComposer'},$true); . ([scriptblock]::Create($fn.Extent.Text)); if(-not (EmptyComposer ([char]0xFEFF + "\n"))){throw 'empty sentinel rejected'}; if(EmptyComposer ([char]0xFEFF + 'real draft')){throw 'draft ignored'}; if(EmptyComposer ([string][char]0x200B)){throw 'unobserved hidden text ignored'}; 'passed'`;
    const result = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 10000,
        env: { ...process.env, NOTIFICATION_HELPER_TEST: helper },
      }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /passed/);
  }
);

test("desktop helper restricts disconnect to the owned call and uses no token-based Discord API", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../../src/helpers/windows-discord-notification.ps1"),
    "utf8"
  );
  assert.equal(source.includes("cancel-ringing"), false);
  assert.match(source, /Authorize 'finish_call'/);
  assert.equal(source.includes("discord.com/api"), false);
  assert.equal(source.includes("SendWait('{ENTER}')"), true);
  assert.match(source, /draft preserved unsent/);
});
