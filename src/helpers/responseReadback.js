const { spawn } = require("child_process");
const { killProcess } = require("../utils/process");
const debugLogger = require("./debugLogger");
const { toSpokenText, humanizeHandle } = require("./speechTextSanitizer");
const { boundReadbackText } = require("./readbackText");
const { resolveApprovedContact } = require("./approvedContacts");

const CODE_EXES = new Set(["code.exe", "code - insiders.exe", "codium.exe"]);
const DISCORD_EXES = new Set(["discord.exe"]);
const DEFAULT_INTERVAL_MS = 1500;
const DEFAULT_STABLE_MS = 1800;
const CODEX_TIMEOUT_MS = 300000;
const DISCORD_TIMEOUT_MS = 30000;

function normalizeText(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeDiscordAuthor(author) {
  return String(author || "")
    .trim()
    .replace(/\s+Server Tag:\s*.*$/i, "")
    .replace(/^@+/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function normalizeCapturedDiscordMessages(messages) {
  return (Array.isArray(messages) ? messages : []).map((message) => ({
    author: message?.author ?? message?.Author,
    text: message?.text ?? message?.Text,
    key: message?.key ?? message?.Key,
    y: message?.y ?? message?.Y,
  }));
}

function normalizeDiscordReadbackAuthors(authors) {
  return [
    ...new Set((Array.isArray(authors) ? authors : []).map(normalizeDiscordAuthor).filter(Boolean)),
  ];
}

function getUnseenDiscordMessages(messages, seenKeys) {
  const seen = seenKeys instanceof Set ? seenKeys : new Set(seenKeys || []);
  return (Array.isArray(messages) ? messages : []).filter(
    (message) => message?.key && !seen.has(message.key)
  );
}

function truncateForSpeech(text) {
  // Strip markdown/punctuation noise before measuring, so the character budget
  // is spent on words the user actually hears rather than on markup that is
  // about to be thrown away anyway.
  // Piper splits this into bounded chunks; preparation must not discard the
  // ending of an ordinary long answer before it reaches the speech queue.
  return boundReadbackText(normalizeText(toSpokenText(text)));
}

function getConfiguredTargetKind() {
  if (process.platform !== "win32") return null;
  if (!/^true$/i.test(process.env.OPENWHISPR_AUTO_SUBMIT_VSCODE || "")) return null;

  const exes = (process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES || "")
    .split(",")
    .map((exe) => exe.trim().toLowerCase())
    .filter(Boolean);
  const mode = (process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE || "").trim().toLowerCase();

  const normalizedMode = mode === "vscode-terminal" ? "vscode-codex-chat" : mode;
  // Both VS Code chat targets now have a reliable push-based readback path
  // instead (Claude Code's Stop hook, Codex's own session-transcript watcher
  // — see codexReadbackWatcher.js) — the UIA polling below never reliably
  // detected either target's "done" state, and CODEX_TIMEOUT_MS held
  // always-listening for up to 5 minutes on every miss, which looked to the
  // user like dictation randomly hanging until they hit the hotkey again.
  if (
    normalizedMode === "vscode-claude-code" ||
    normalizedMode === "vscode-codex-chat" ||
    (!normalizedMode && exes.some((exe) => CODE_EXES.has(exe)))
  ) {
    return null;
  }
  if (exes.some((exe) => DISCORD_EXES.has(exe))) {
    return "discord";
  }
  return null;
}

function encodePowerShell(script) {
  return Buffer.from(script, "utf16le").toString("base64");
}

function runPowerShellJson(script, payload = {}, timeoutMs = 10000) {
  if (process.platform !== "win32") {
    return Promise.resolve({ success: false, error: "unsupported_platform" });
  }

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let child;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    try {
      child = spawn(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-ExecutionPolicy",
          "Bypass",
          "-EncodedCommand",
          encodePowerShell(script),
        ],
        { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }
      );
    } catch (error) {
      resolve({ success: false, error: error.message });
      return;
    }

    const timer = setTimeout(() => {
      killProcess(child, "SIGKILL");
      finish({ success: false, error: "response_readback_timeout" });
    }, timeoutMs);

    child.stdout?.on("data", (data) => {
      stdout += data.toString();
    });
    child.stderr?.on("data", (data) => {
      stderr += data.toString();
    });
    child.on("error", (error) => finish({ success: false, error: error.message }));
    child.on("close", (code) => {
      if (code !== 0 && !stdout.trim()) {
        finish({ success: false, error: stderr.trim() || `PowerShell exited with code ${code}` });
        return;
      }
      const text = stdout.replace(/^#< CLIXML\s*/i, "").trim();
      const firstBrace = text.indexOf("{");
      const xmlStart = firstBrace >= 0 ? text.indexOf("\n<Objs", firstBrace) : -1;
      const jsonText =
        firstBrace >= 0
          ? text.slice(firstBrace, xmlStart >= 0 ? xmlStart : undefined).trim()
          : text;
      try {
        finish(JSON.parse(jsonText));
      } catch (error) {
        finish({ success: false, error: error.message, raw: text.slice(0, 500) });
      }
    });

    child.stdin?.end(JSON.stringify(payload));
  });
}

const CODEX_CAPTURE_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$payloadText = [Console]::In.ReadToEnd()
$payload = if ([string]::IsNullOrWhiteSpace($payloadText)) { [pscustomobject]@{} } else { $payloadText | ConvertFrom-Json }
$hwndText = [string]$payload.targetWindow
if ([string]::IsNullOrWhiteSpace($hwndText)) { @{ success = $false; error = 'missing_target_window' } | ConvertTo-Json -Compress; exit 0 }
$hwnd = [IntPtr]([Convert]::ToInt64(($hwndText -replace '^0x', ''), 16))
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) { @{ success = $false; error = 'root_not_found' } | ConvertTo-Json -Compress; exit 0 }
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$docRect = $null
for ($i = 0; $i -lt $all.Count; $i++) {
  $el = $all.Item($i)
  $type = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\\.', ''
  if ($type -ne 'Document') { continue }
  $rect = $el.Current.BoundingRectangle
  if ($rect.Width -lt 100 -or $rect.Height -lt 100) { continue }
  $name = [string]$el.Current.Name
  if ($name -eq 'Codex' -or $name -like 'vscode-webview://*') {
    if ($null -eq $docRect -or $rect.X -gt $docRect.X) { $docRect = $rect }
  }
}
if ($null -eq $docRect) { @{ success = $false; error = 'codex_document_not_found' } | ConvertTo-Json -Compress; exit 0 }
$items = @()
$composerY = [double]::PositiveInfinity
$codexBusy = $false
for ($i = 0; $i -lt $all.Count; $i++) {
  $el = $all.Item($i)
  $type = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\\.', ''
  $rect = $el.Current.BoundingRectangle
  if ($rect.Width -le 0 -or $rect.Height -le 0) { continue }
  if ($rect.X -lt ($docRect.X - 2) -or $rect.X -gt ($docRect.X + $docRect.Width + 2)) { continue }
  if ($rect.Y -lt ($docRect.Y - 2) -or $rect.Y -gt ($docRect.Y + $docRect.Height + 2)) { continue }
  if ($type -eq 'Button' -and ([string]$el.Current.Name).Trim() -eq 'Stop' -and $el.Current.IsEnabled) { $codexBusy = $true }
  if ($type -eq 'Edit' -and ([string]$el.Current.ClassName) -like '*ProseMirror*' -and $rect.Y -lt $composerY) { $composerY = $rect.Y }
  if ($type -ne 'Text') { continue }
  $text = ([string]$el.Current.Name -replace '\\s+', ' ').Trim()
  if ($text.Length -lt 2) { continue }
  $items += [pscustomobject]@{ Text = $text; X = [double]$rect.X; Y = [double]$rect.Y; Class = [string]$el.Current.ClassName }
}
$items = $items | Sort-Object Y, X
$statusItems = @($items | Where-Object { $_.Text -eq 'Response complete' })
if ($statusItems.Count -eq 0) { @{ success = $true; status = 'waiting'; text = '' } | ConvertTo-Json -Compress; exit 0 }
$status = $statusItems[-1]
$chunks = @()
$newerTurnStarted = $false
foreach ($item in $items) {
  if ($item.Y -le $status.Y) { continue }
  if ($item.Y -ge $composerY) { continue }
  if ($item.Text -eq 'You said:' -or $item.Text -eq 'User said:') { $newerTurnStarted = $true; continue }
  if ($item.Text -eq 'ChatGPT said:' -or $item.Text -eq 'Response complete') { continue }
  if ($item.Text -match '^(Sent\.|Running |Ran |Ask for follow-up changes|Change permissions|Select where to run the chat)$') { continue }
  if ($item.Class -match 'sr-only') { continue }
  $chunks += $item.Text
}
if ($newerTurnStarted) { @{ success = $true; status = 'waiting'; text = ''; busy = $codexBusy; completionCount = $statusItems.Count } | ConvertTo-Json -Compress; exit 0 }
$text = (($chunks -join ' ') -replace '\\s+', ' ').Trim()
@{ success = $true; status = if ($text) { 'complete' } else { 'waiting' }; text = $text; busy = $codexBusy; completionCount = $statusItems.Count } | ConvertTo-Json -Compress
`;

const DISCORD_CAPTURE_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$payloadText = [Console]::In.ReadToEnd()
$payload = if ([string]::IsNullOrWhiteSpace($payloadText)) { [pscustomobject]@{} } else { $payloadText | ConvertFrom-Json }
$hwndText = [string]$payload.targetWindow
if ([string]::IsNullOrWhiteSpace($hwndText)) { @{ success = $false; error = 'missing_target_window' } | ConvertTo-Json -Compress; exit 0 }
$expectedAuthors = @($payload.expectedAuthors | ForEach-Object { ([string]$_).Trim().TrimStart('@').ToLowerInvariant() } | Where-Object { $_ })
if ($expectedAuthors.Count -eq 0) { @{ success = $false; error = 'missing_approved_discord_contact' } | ConvertTo-Json -Compress; exit 0 }
$hwnd = [IntPtr]([Convert]::ToInt64(($hwndText -replace '^0x', ''), 16))
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) { @{ success = $false; error = 'root_not_found' } | ConvertTo-Json -Compress; exit 0 }
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$messages = @()
for ($i = 0; $i -lt $all.Count; $i++) {
  $el = $all.Item($i)
  $type = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\\.', ''
  if ($type -ne 'Group') { continue }
  $class = [string]$el.Current.ClassName
  if ($class -notlike '*message__*') { continue }
  $rect = $el.Current.BoundingRectangle
  if ($rect.Width -le 0 -or $rect.Height -le 0) { continue }
  $text = ([string]$el.Current.Name -replace '\\s+', ' ').Trim()
  if ($text.Length -lt 8) { continue }
  $parts = $text -split ' , '
  if ($parts.Count -lt 3) { continue }
  $author = ($parts[0].Trim() -replace '\\s+Server Tag:\\s*.*$', '').Trim()
  $authorKey = $author.Trim().TrimStart('@').ToLowerInvariant()
  if ($expectedAuthors -notcontains $authorKey) { continue }
  $body = ($parts[1..($parts.Count - 2)] -join ', ').Trim()
  if ([string]::IsNullOrWhiteSpace($body)) { continue }
  $body = $body -replace '\b(Add Reaction|Message Actions|Click to react|Edit|Forward|More|View Thread)\b.*$', ''
  $body = ($body -replace '\\s+', ' ').Trim()
  if ($body.Length -lt 2) { continue }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($text)
  $key = ([System.BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '')
  $sha.Dispose()
  $messages += [pscustomobject]@{ Author = $author; Text = $body; Key = $key; Y = [double]$rect.Y }
}
$messages = @($messages | Sort-Object Y | Group-Object Key | ForEach-Object { $_.Group[0] })
if ($messages.Count -eq 0) { @{ success = $true; status = 'waiting'; text = ''; messages = @() } | ConvertTo-Json -Compress; exit 0 }
$message = $messages[-1]
@{ success = $true; status = 'complete'; text = ($message.Author + ' says: ' + $message.Text); author = $message.Author; messageKey = $message.Key; messages = $messages } | ConvertTo-Json -Compress
`;

async function captureTargetResponse(kind, targetWindow, options = {}) {
  const script = kind === "discord" ? DISCORD_CAPTURE_SCRIPT : CODEX_CAPTURE_SCRIPT;
  const result = await runPowerShellJson(
    script,
    kind === "discord"
      ? { targetWindow, expectedAuthors: normalizeDiscordReadbackAuthors(options.expectedAuthors) }
      : { targetWindow },
    12000
  );
  if (kind === "discord" && result?.success) {
    result.messages = normalizeCapturedDiscordMessages(result.messages);
  }
  if (result?.success && result.text) {
    // The Discord capture prefixes the body with the raw handle ("<author>
    // says: ..."). Say the name the way a person would before the generic
    // sanitizer runs, so the punctuation in it never reaches the synthesizer.
    if (kind === "discord" && result.author) {
      const prefix = `${result.author} says: `;
      if (result.text.startsWith(prefix)) {
        result.text = `${humanizeHandle(result.author)} says: ${result.text.slice(prefix.length)}`;
      }
    }
    result.text = truncateForSpeech(result.text);
  }
  return result;
}

function getConfiguredDiscordReadbackContact() {
  if (getConfiguredTargetKind() !== "discord") {
    return { success: false, error: "discord_target_not_selected" };
  }
  const alias = String(process.env.OPENWHISPR_DISCORD_CONTACT_ALIAS || "").trim();
  if (!alias) return { success: false, error: "approved_discord_contact_not_selected" };

  const contact = resolveApprovedContact(alias, "discord");
  if (!contact.success)
    return { success: false, error: contact.error || "approved_discord_contact_invalid" };
  if (contact.readbackEnabled === false)
    return { success: false, error: "contact_readback_disabled" };

  const expectedAuthors = normalizeDiscordReadbackAuthors(contact.readbackAuthors);
  if (expectedAuthors.length === 0) {
    return { success: false, error: "approved_discord_contact_name_missing" };
  }
  return { success: true, contact, expectedAuthors };
}

async function captureDiscordContactMessages({
  clipboardManager,
  targetWindow,
  expectedAuthors,
} = {}) {
  const resolvedTargetWindow =
    targetWindow ||
    (await clipboardManager?.resolveWindowsConfiguredAutoSubmitTargetWindow?.(null));
  if (!resolvedTargetWindow) return { success: false, error: "target_window_not_found" };
  return captureTargetResponse("discord", resolvedTargetWindow, { expectedAuthors });
}

async function captureResponseReadbackBaseline({ clipboardManager } = {}) {
  const kind = getConfiguredTargetKind();
  if (!kind) return { success: false, error: "unsupported_or_unconfigured_target" };
  const discordContact = kind === "discord" ? getConfiguredDiscordReadbackContact() : null;
  if (discordContact && !discordContact.success) return discordContact;
  const targetWindow =
    await clipboardManager?.resolveWindowsConfiguredAutoSubmitTargetWindow?.(null);
  if (!targetWindow) return { success: false, error: "target_window_not_found", kind };
  const capture = await captureTargetResponse(kind, targetWindow, {
    expectedAuthors: discordContact?.expectedAuthors,
  });
  return {
    success: true,
    kind,
    targetWindow,
    baselineText: capture?.text || "",
    baselineStatus: capture?.status || "unknown",
    expectedAuthors: discordContact?.expectedAuthors,
  };
}

async function readLatestTargetResponse(baseline = {}, options = {}) {
  const kind = baseline.kind || getConfiguredTargetKind();
  const targetWindow = baseline.targetWindow;
  if (!kind || !targetWindow) return { success: false, error: "missing_readback_target" };

  const timeoutMs =
    Number(options.timeoutMs) || (kind === "discord" ? DISCORD_TIMEOUT_MS : CODEX_TIMEOUT_MS);
  const intervalMs = Number(options.intervalMs) || DEFAULT_INTERVAL_MS;
  const stableMs = Number(options.stableMs) || DEFAULT_STABLE_MS;
  const baselineText = normalizeText(baseline.baselineText);
  const startedAt = Date.now();
  let lastText = "";
  let stableSince = 0;
  let lastBusy = false;

  while (Date.now() - startedAt < timeoutMs) {
    const capture = await captureTargetResponse(kind, targetWindow, {
      expectedAuthors: baseline.expectedAuthors,
    });
    if (!capture?.success) {
      debugLogger.debug("Response readback capture failed", capture || {}, "clipboard");
    } else {
      const text = normalizeText(capture.text);
      const busy = capture.busy === true;
      // Diagnostic trail for tuning the UIA completion heuristic without
      // logging full response text (see CLAUDE_HANDOFF.md debugging steps).
      debugLogger.debug(
        "Response readback poll",
        {
          kind,
          status: capture.status,
          busy,
          completionCount: capture.completionCount,
          textLength: text.length,
          preview: text.slice(0, 80),
        },
        "clipboard"
      );
      if (capture.status === "complete" && text && text !== baselineText) {
        if (text !== lastText || busy !== lastBusy) {
          lastText = text;
          lastBusy = busy;
          stableSince = Date.now();
        } else if (!busy && Date.now() - stableSince >= stableMs) {
          return { success: true, kind, text: truncateForSpeech(text) };
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  return { success: false, kind, error: "response_readback_timeout", lastBusy };
}

module.exports = {
  captureDiscordContactMessages,
  captureResponseReadbackBaseline,
  getConfiguredDiscordReadbackContact,
  getUnseenDiscordMessages,
  normalizeCapturedDiscordMessages,
  normalizeDiscordAuthor,
  normalizeDiscordReadbackAuthors,
  readLatestTargetResponse,
  truncateForSpeech,
};
