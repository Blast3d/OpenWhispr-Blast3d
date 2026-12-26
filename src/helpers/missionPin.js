const { createHash, randomUUID } = require("node:crypto");

const CHANGED = "The pinned window or project changed. Choose the window again.";
const SELECT = "Select a VS Code chat or Cursor target first.";
const FOCUS = "Open the selected chat pane in the pinned window and try again.";
const UNCERTAIN = "Check the pinned composer before retrying. Input could not be confirmed.";
const PROOF = /^[a-f0-9]{64}$/i;

// A single editor process can own several windows. Read each exact HWND, never
// Process.MainWindowHandle. Only a digest goes on the input command line.
const windowScript = `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MissionWindow {
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint owner);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint command);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd, System.Text.StringBuilder title, int limit);
}
"@
function Get-MissionHash([string]$value) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try { [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::Unicode.GetBytes($value))).Replace('-', '') }
  finally { $sha.Dispose() }
}
function Get-MissionWindow([IntPtr]$window) {
  [uint32]$owner = 0
  if (-not [MissionWindow]::IsWindowVisible($window) -or [MissionWindow]::GetWindow($window, 4) -ne [IntPtr]::Zero) { return }
  if (-not [MissionWindow]::GetWindowThreadProcessId($window, [ref]$owner)) { return }
  $proc = Get-Process -Id $owner -ErrorAction SilentlyContinue
  if (-not $proc -or -not $proc.StartTime) { return }
  $caption = [Text.StringBuilder]::new(1025)
  $length = [MissionWindow]::GetWindowText($window, $caption, 1025)
  if ($length -lt 1 -or $length -ge 1024) { return }
  $handle = $window.ToInt64().ToString('x')
  $started = $proc.StartTime.ToUniversalTime().Ticks
  $exe = $proc.ProcessName.ToLowerInvariant() + '.exe'
  $title = $caption.ToString()
  $proof = Get-MissionHash (@($handle, $owner, $started, $exe, $title) -join '|')
  [pscustomobject]@{hwnd=$handle; exe=$exe; title=$title; proof=$proof}
}
`;

function missionGuard(proof, text) {
  if (proof === undefined) return "";
  if (typeof proof !== "string" || !PROOF.test(proof)) return "\nexit 6\n";
  const clipboardCheck =
    typeof text === "string"
      ? `if ((Get-MissionHash ([System.Windows.Forms.Clipboard]::GetText())) -ne '${createHash("sha256").update(text, "utf16le").digest("hex")}') { exit 6 }`
      : "";
  return `${windowScript}
$expectedMissionProof = '${proof}'
if ((Get-MissionWindow $hwnd).proof -ne $expectedMissionProof) { exit 6 }
${clipboardCheck}
`;
}

async function inspectWindows(manager, handles) {
  if (!handles.length) return [];
  const script = `${windowScript}
$rows = @(foreach ($hex in '${handles.join(",")}'.Split(',')) {
  Get-MissionWindow ([IntPtr]([Convert]::ToInt64($hex, 16)))
})
$json = ConvertTo-Json -InputObject $rows -Compress
[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
`;
  const output = await manager._runWindowsLookup(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    5000,
    "mission-pin"
  );
  return JSON.parse(Buffer.from(output, "base64").toString("utf8"));
}

function projectName(title) {
  if (typeof title !== "string" || title.length >= 1024 || /[\r\n]/.test(title)) return "";
  const match = title.match(
    /^(.+) - (?:Visual Studio Code(?: - Insiders)?|Code - Insiders|VSCodium|Cursor)(?: \[Administrator\])?$/i
  );
  return match?.[1].split(" - ").at(-1).trim() || "";
}

function createMissionPin({
  clipboardManager: manager,
  platform = process.platform,
  env = process.env,
  readWindows = (handles) => inspectWindows(manager, handles),
}) {
  let bound = null;
  let choices = new Map();
  let generation = 0;
  const current = () => bound && { ...bound.public };

  function route() {
    if (platform !== "win32") return null;
    const exes = manager._getConfiguredWindowsAutoSubmitTargetExes();
    if (!exes.length) return null;
    const selected = (env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE || "").trim().toLowerCase();
    if (exes.every((exe) => exe === "cursor.exe")) {
      return !selected || selected === "cursor-agent-chat"
        ? { mode: "cursor-agent-chat", exes }
        : null;
    }
    if (!exes.every((exe) => ["code.exe", "code - insiders.exe", "codium.exe"].includes(exe)))
      return null;
    const mode = !selected || selected === "vscode-terminal" ? "vscode-codex-chat" : selected;
    return ["vscode-codex-chat", "vscode-claude-code", "vscode-antigravity"].includes(mode)
      ? { mode, exes }
      : null;
  }

  function allowed(window) {
    const target = route();
    return (
      target?.mode === window.public.mode &&
      target.exes.includes(window.exe) &&
      !manager.hasWindowsCodexQuestionRoute()
    );
  }

  async function verified(window) {
    if (!window || !allowed(window)) return false;
    const rows = await readWindows([window.hwnd]);
    const row = rows[0];
    return (
      rows.length === 1 &&
      row.hwnd === window.hwnd &&
      row.exe === window.exe &&
      row.proof === window.proof &&
      row.title === window.public.title &&
      allowed(window)
    );
  }

  async function list() {
    const pending = new Map();
    choices = pending;
    const target = route();
    if (!target) return { success: false, windows: [], error: SELECT };
    try {
      const found = await manager._findWindowsTargetWindowsByExe(target.exes);
      const handles = [
        ...new Set(
          found
            .filter((id) => /^(?:0x)?[a-f0-9]{1,16}$/i.test(id))
            .map((id) => id.replace(/^0x/i, "").replace(/^0+/, "").toLowerCase())
            .filter(Boolean)
        ),
      ].slice(0, 64);
      const rows = await readWindows(handles);
      if (choices !== pending || route()?.mode !== target.mode) throw new Error();
      for (const { hwnd, proof, exe, title } of rows) {
        const project = projectName(title);
        if (!project || !handles.includes(hwnd) || !target.exes.includes(exe) || !PROOF.test(proof))
          continue;
        // The picker cannot distinguish two identical captions.
        if (rows.some((row) => row.hwnd !== hwnd && row.title === title)) continue;
        const id = randomUUID();
        pending.set(id, { hwnd, proof, exe, public: { id, title, project, mode: target.mode } });
      }
      return { success: true, windows: [...pending.values()].map((w) => ({ ...w.public })) };
    } catch {
      return { success: false, windows: [], error: "Could not read open editor windows." };
    }
  }

  async function bind(id) {
    const choice = choices.get(id);
    const request = ++generation;
    try {
      if ((await verified(choice)) && request === generation && choices.get(id) === choice) {
        bound = { ...choice, public: { ...choice.public, id: randomUUID() } };
        return { success: true, pin: current() };
      }
    } catch {
      /* A failed lookup never changes an existing pin. */
    }
    return { success: false, error: CHANGED };
  }

  async function deliver(id, text, options, focusOnly) {
    const pin = bound;
    let stage = "verify";
    let pasted = false;
    let submitted = false;
    const result = (error, uncertain = false) => ({
      success: !error,
      stage,
      pasted,
      submitted,
      uncertain,
      ...(error && { error }),
    });
    if (!pin || pin.public.id !== id) return result(CHANGED);
    if (
      !focusOnly &&
      (typeof text !== "string" || !text.trim() || text.length > 20000 || text.includes("\0"))
    )
      return result("The draft is empty or invalid.");
    const valid = () => bound === pin && allowed(pin);
    return manager.runClipboardOperation(async () => {
      let restore;
      try {
        if (!valid() || !(await verified(pin)) || !valid()) return result(CHANGED);
        const target = await manager._shouldAutoSubmitWindowsTarget(pin.hwnd, options);
        if (
          !valid() ||
          !target.enabled ||
          target.targetWindow !== pin.hwnd ||
          target.exeName?.toLowerCase() !== pin.exe ||
          target.targetMode !== pin.public.mode
        )
          return result(CHANGED);
        stage = "focus";
        // _focusWindowsChatTarget may substitute another editor or launch one.
        const focus = await manager._focusWindowsVsCodeChatComposer(
          pin.hwnd,
          target.targetMode,
          pin.proof
        );
        if (!valid() || focus.error === "ERROR pin_changed") return result(CHANGED);
        if (!focus.success || !/^-?\d+(?:,-?\d+){1,31}$/.test(focus.runtimeId))
          return result(FOCUS);
        if (focusOnly) return result();
        const verifiedChatTarget = {
          ...target,
          composerRuntimeId: focus.runtimeId,
          missionProof: pin.proof,
          missionValid: valid,
        };
        let original;
        try {
          original = manager._saveClipboard();
          await manager.writeClipboard(text);
        } catch {
          return result("The clipboard is unavailable. The draft was not pasted.");
        }
        restore = () =>
          manager._restoreClipboardAfterDelay(original, { expectedText: text, delayMs: 500 });
        if (!valid()) return result(CHANGED);
        stage = "paste";
        const receipt = await manager.pasteWithNircmdOrPowerShell(original, {
          verifiedChatTarget,
          expectedClipboardText: text,
        });
        if (!receipt?.restoreComplete || receipt.pasted === false) return result(UNCERTAIN, true);
        restore = () => receipt.restoreComplete;
        pasted = true;
        if (target.pressEnterAfterTargetPaste !== true) return result();
        stage = "enter";
        const canSubmit = () =>
          valid() && !/^false$/i.test(env.OPENWHISPR_PRESS_ENTER_AFTER_TARGET_PASTE || "");
        if (!canSubmit())
          return result("Text was pasted. Check the pinned composer before sending.");
        await manager._sendWindowsEnter({ ...verifiedChatTarget, missionValid: canSubmit });
        submitted = true;
        return result();
      } catch (error) {
        if (stage === "verify") return result(CHANGED);
        if (stage === "focus") return result(FOCUS);
        if (error?.inputRefused)
          return result(
            pasted ? "Text was pasted. Check the pinned composer before sending." : CHANGED
          );
        return result(UNCERTAIN, true);
      } finally {
        try {
          await restore?.();
        } catch {
          /* Never retry input after a restore failure. */
        }
      }
    });
  }

  return {
    list,
    bind,
    current,
    clear() {
      generation++;
      bound = null;
      choices = new Map();
      return { success: true };
    },
    focus: (id) => deliver(id, null, {}, true),
    send: (id, text, options = {}) => deliver(id, text, options, false),
  };
}

module.exports = { createMissionPin, missionGuard };
