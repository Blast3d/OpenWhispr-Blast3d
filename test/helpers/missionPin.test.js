const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { createMissionPin, missionGuard } = require("../../src/helpers/missionPin");

function fixture() {
  const env = { OPENWHISPR_AUTO_SUBMIT_TARGET_MODE: "vscode-codex-chat" };
  const windows = ["Alpha", "Beta"].map((project, index) => ({
    hwnd: index ? "b002" : "a001",
    title: `index.ts - ${project} - Visual Studio Code`,
    exe: "code.exe",
    proof: String(index + 1).repeat(64),
  }));
  const actions = [];
  const clipboardManager = {
    _getConfiguredWindowsAutoSubmitTargetExes: () => ["code.exe"],
    _findWindowsTargetWindowsByExe: async () => windows.map((w) => w.hwnd),
    hasWindowsCodexQuestionRoute: () => false,
    runClipboardOperation: (operation) => operation(),
    _shouldAutoSubmitWindowsTarget: async (targetWindow, options) => ({
      enabled: true,
      targetWindow,
      exeName: "Code.exe",
      targetMode: env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE,
      pressEnterAfterTargetPaste: options.pressEnterAfterTargetPaste !== false,
    }),
    _focusWindowsVsCodeChatComposer: async (hwnd, mode, proof) => {
      actions.push(["focus", hwnd, mode, proof]);
      return { success: true, runtimeId: "3,42,-7" };
    },
    _saveClipboard: () => ({ type: "text", data: "previous" }),
    writeClipboard: async () => actions.push(["write"]),
    _restoreClipboardAfterDelay: async () => actions.push(["restore"]),
    pasteWithNircmdOrPowerShell: async (_saved, { verifiedChatTarget }) => {
      actions.push(["paste", verifiedChatTarget]);
      return { restoreComplete: Promise.resolve() };
    },
    _sendWindowsEnter: async (target) => actions.push(["enter", target]),
  };
  const pin = createMissionPin({
    clipboardManager,
    env,
    platform: "win32",
    readWindows: async (handles) =>
      windows.filter((w) => handles.includes(w.hwnd)).map((w) => ({ ...w })),
  });
  const bind = async () => {
    const result = await pin.bind((await pin.list()).windows[0].id);
    assert.equal(result.success, true, result.error);
    return result.pin.id;
  };
  return { pin, bind, env, windows, actions, clipboardManager };
}

test("only a listed editor can be pinned and every successful bind has a fresh ID", async () => {
  const { pin, bind, windows } = fixture();
  const first = await bind();
  const choices = (await pin.list()).windows;
  assert.deepEqual(
    choices.map((w) => w.project),
    ["Alpha", "Beta"]
  );
  assert.equal(choices[0].hwnd, undefined);
  assert.equal(choices[0].proof, undefined);
  assert.equal((await pin.bind("a001")).success, false);
  windows[1].proof = "a".repeat(64);
  assert.equal((await pin.bind(choices[1].id)).success, false);
  assert.equal(pin.current().id, first);
  const next = await bind();
  assert.notEqual(next, first);
  assert.equal((await pin.send(first, "draft")).success, false);
  pin.clear();
  assert.equal(pin.current(), null);
  assert.equal((await pin.send(next, "draft")).success, false);
});

test("reject a changed HWND, title, process lifetime, provider, or question route before input", async () => {
  for (const change of [
    ({ windows }) => windows.shift(),
    ({ windows }) => (windows[0].title = "Other - Visual Studio Code"),
    ({ windows }) => (windows[0].proof = "c".repeat(64)),
    ({ env }) => (env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = "vscode-claude-code"),
    ({ clipboardManager }) => (clipboardManager.hasWindowsCodexQuestionRoute = () => true),
    ({ clipboardManager }) =>
      (clipboardManager._shouldAutoSubmitWindowsTarget = async () => ({ enabled: false })),
  ]) {
    const state = fixture();
    const id = await state.bind();
    change(state);
    const result = await state.pin.send(id, "draft");
    assert.equal(result.success, false);
    assert.equal(result.uncertain, false);
    assert.deepEqual(state.actions, []);
  }
});

test("focus alone never pastes and a missing composer ID never falls back to another editor", async () => {
  const { pin, bind, actions, clipboardManager, windows } = fixture();
  const id = await bind();
  assert.equal((await pin.focus(id)).success, true);
  assert.deepEqual(actions, [["focus", "a001", "vscode-codex-chat", windows[0].proof]]);
  clipboardManager._focusWindowsVsCodeChatComposer = async () => ({ success: true });
  const result = await pin.send(id, "draft");
  assert.equal(result.success, false);
  assert.equal(result.stage, "focus");
  assert.equal(actions.length, 1);
});

test("paste and Enter use the exact verified composer and respect paste-only requests", async () => {
  for (const pressEnterAfterTargetPaste of [true, false]) {
    const { pin, bind, actions, windows } = fixture();
    const result = await pin.send(await bind(), "draft", { pressEnterAfterTargetPaste });
    assert.equal(result.success, true, result.error);
    assert.equal(result.pasted, true);
    assert.equal(result.submitted, pressEnterAfterTargetPaste);
    assert.deepEqual(
      actions.map(([action]) => action),
      ["focus", "write", "paste", ...(pressEnterAfterTargetPaste ? ["enter"] : [])]
    );
    for (const [, target] of actions.slice(2)) {
      assert.equal(target.targetWindow, "a001");
      assert.equal(target.composerRuntimeId, "3,42,-7");
      assert.equal(target.missionProof, windows[0].proof);
    }
  }
});

test("stale pending operations and unconfirmed receipts are held without retry", async () => {
  for (const when of ["queued", "focused", "paste", "pasted", "enter"]) {
    const { pin, bind, actions, clipboardManager: manager } = fixture();
    const id = await bind();
    if (when === "queued")
      manager.runClipboardOperation = (run) => {
        pin.clear();
        return run();
      };
    if (when === "focused")
      manager._focusWindowsVsCodeChatComposer = async () => {
        pin.clear();
        return { success: true, runtimeId: "1,2" };
      };
    if (when === "paste" || when === "pasted")
      manager.pasteWithNircmdOrPowerShell = async () => {
        actions.push(["paste"]);
        if (when === "paste") throw new Error("receipt unavailable");
        pin.clear();
        return { restoreComplete: Promise.resolve() };
      };
    if (when === "enter")
      manager._sendWindowsEnter = async () => {
        actions.push(["enter"]);
        throw new Error("receipt unavailable");
      };
    const result = await pin.send(id, "draft");
    assert.equal(result.success, false, when);
    assert.equal(result.uncertain, ["paste", "enter"].includes(when), when);
    assert.equal(result.pasted, ["pasted", "enter"].includes(when), when);
    assert.equal(actions.filter(([a]) => a === "enter").length, when === "enter" ? 1 : 0);
    assert.equal(
      actions.filter(([a]) => a === "paste").length,
      ["queued", "focused"].includes(when) ? 0 : 1
    );
  }
});

test("unsupported targets, ambiguous titles and invalid drafts cannot send", async () => {
  const { pin, bind, windows, env, actions, clipboardManager } = fixture();
  const id = await bind();
  for (const invalid of [null, "", "   ", "a\0b", "a".repeat(20001)]) {
    assert.equal((await pin.send(id, invalid)).success, false);
  }
  assert.deepEqual(actions, []);
  windows[1].title = windows[0].title;
  assert.deepEqual((await pin.list()).windows, []);
  env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = "relay";
  assert.equal((await pin.list()).success, false);
  clipboardManager._getConfiguredWindowsAutoSubmitTargetExes = () => [];
  assert.equal((await pin.list()).success, false);
});

test(
  "guard checks process lifetime, exact title and clipboard hash with no native input",
  {
    skip: process.platform !== "win32",
  },
  () => {
    const digest = createHash("sha256")
      .update("a001|55|123456|code.exe|Alpha - Visual Studio Code", "utf16le")
      .digest("hex");
    const script = missionGuard(digest, "sample draft");
    assert.doesNotMatch(script, /sample draft/);
    assert.equal(missionGuard("'; exit 0; '").trim(), "exit 6");
    const guard = script
      .replace(/Add-Type @"[\s\S]*?"@/, "")
      .replace("[System.Windows.Forms.Clipboard]::GetText()", "$script:Draft")
      .replaceAll("exit 6", "throw 'blocked'");
    assert.doesNotMatch(guard, /DllImport|Clipboard|SendKeys/);
    const command = `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
public static class MissionWindow {
  public static uint Owner;
  public static string Title;
  public static bool IsWindowVisible(IntPtr h) { return true; }
  public static IntPtr GetWindow(IntPtr h, uint flags) { return IntPtr.Zero; }
  public static uint GetWindowThreadProcessId(IntPtr h, out uint owner) { owner=Owner; return 1; }
  public static int GetWindowText(IntPtr h, System.Text.StringBuilder title, int len) { title.Append(Title); return Title.Length; }
}
"@
function Get-Process { $script:Fixture }
foreach ($scenario in @('match', 'hwnd', 'owner', 'reused-pid', 'exe', 'project', 'clipboard')) {
  $hwnd = [IntPtr]0xa001
  [MissionWindow]::Owner = 55
  [MissionWindow]::Title = 'Alpha - Visual Studio Code'
  $script:Draft = 'sample draft'
  $script:Fixture = [pscustomobject]@{ProcessName='Code'; StartTime=[DateTime]::new(123456,[DateTimeKind]::Utc)}
  switch ($scenario) {
    'hwnd' { $hwnd = [IntPtr]0xb002 }
    'owner' { [MissionWindow]::Owner = 56 }
    'reused-pid' { $script:Fixture.StartTime = $script:Fixture.StartTime.AddTicks(1) }
    'exe' { $script:Fixture.ProcessName = 'Other' }
    'project' { [MissionWindow]::Title = 'Beta - Visual Studio Code' }
    'clipboard' { $script:Draft = 'changed' }
  }
  try { & { ${guard} }; 'allowed' } catch { $_.Exception.Message }
}
`;
    const result = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", command],
      { windowsHide: true, encoding: "utf8", timeout: 10000 }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/), ["allowed", ...Array(6).fill("blocked")]);
  }
);
