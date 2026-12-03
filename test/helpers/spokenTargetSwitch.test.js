const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { parse } = require("espree");
const { parseDiscordMessageCommand } = require("../../src/helpers/approvedContacts");
const { extractFunctionSource } = require("./harness/functionSource");

function switchHarness({ failFocus = false } = {}) {
  const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
  const names = new Set([
    "VSCODE_AUTO_SUBMIT_EXES",
    "VSCODE_CODEX_AUTO_SUBMIT_TARGET",
    "VSCODE_CLAUDE_CODE_AUTO_SUBMIT_TARGET",
    "CURSOR_AGENT_AUTO_SUBMIT_TARGET",
    "getAntigravityLaunchPath",
    "ANTIGRAVITY_AUTO_SUBMIT_TARGET",
    "ANTIGRAVITY_DESKTOP_AUTO_SUBMIT_TARGET",
    "HERMES_CLI_AUTO_SUBMIT_TARGET",
    "ORCHESTRATOR_AUTO_SUBMIT_TARGET",
    "RELAY_AUTO_SUBMIT_TARGET",
    "AUTO_SUBMIT_TARGETS",
    "normalizeAutoSubmitCommandText",
    "stripAutoSubmitCommandFiller",
    "resolveAutoSubmitCommand",
    "applyAutoSubmitCommand",
    "getOpenWhisprUserEnvPath",
  ]);
  const declarations = parse(source, { ecmaVersion: "latest", range: true })
    .body.filter((node) => names.has(node.id?.name || node.declarations?.[0]?.id?.name))
    .map((node) => source.slice(...node.range))
    .join("\n");
  const env = {};
  const calls = [];
  const context = vm.createContext({
    process: { platform: "win32", env },
    os,
    path,
    app: { getPath: () => "test-only-user-data" },
    parseDiscordMessageCommand,
    writeEnvValue() {},
    clearRememberedDiscordContact() {},
    debugLogger: { info() {}, warn() {}, debug() {} },
    isOrchestratorTarget: () => false,
    isHermesCliTarget: () => false,
    isRelayTarget: () => false,
  });
  vm.runInContext(declarations, context);
  const callback = (
    source.match(/ipcMain\.handle\("paste-text", (async[\s\S]*?)\n {4}\}\);/)[1] + "\n}"
  ).replace("async (event, text, options) =>", "async function (event, text, options)");
  const handler = vm.runInContext(`(${callback})`, context);
  const ipc = {
    _relayDesktopTarget: {
      clear() {},
      async bind() {
        calls.push("bind dot");
      },
    },
    selectionManager: { getWinTarget: async () => ({ kind: "win-hwnd", id: "A001" }) },
    clipboardManager: {
      clearWindowsCodexQuestionRoute() {},
      async focusWindowsNotepad() {
        calls.push("focus Notepad");
        return !failFocus;
      },
      async focusWindowsAntigravity() {
        calls.push("focus Antigravity");
        return !failFocus;
      },
      async focusWindowsConfiguredChatComposer(hwnd, mode) {
        calls.push([hwnd, mode]);
        if (failFocus) throw new Error("composer unavailable");
      },
      async focusWindowsConfiguredCodexComposer(hwnd) {
        calls.push([hwnd, "vscode-codex-chat"]);
        if (failFocus) throw new Error("composer unavailable");
      },
      pasteText: () => assert.fail("a target switch must not paste text"),
    },
  };
  return {
    env,
    calls,
    paste: (text, options) => handler.call(ipc, { sender: {} }, text, options),
  };
}

test("the main process displays Cogo and retains the Relay mode for either target name", async () => {
  for (const name of ["Cogo", "Relay"]) {
    const h = switchHarness();
    const result = await h.paste("command switch to " + name, { spokenCommandOnly: true });
    assert.equal(result.success, true);
    assert.match(result.message, /Cogo/);
    assert.equal(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE, "relay");
    assert.deepEqual(h.calls, ["bind dot"]);
  }
});

test("the spoken Notepad switch opens or focuses its window before confirming", async () => {
  for (const failFocus of [false, true]) {
    const h = switchHarness({ failFocus });
    const result = await h.paste("command switch to notepad", { spokenCommandOnly: true });
    assert.deepEqual(h.calls, ["focus Notepad"]);
    assert.equal(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES, "notepad.exe");
    assert.equal(result.success, !failFocus);
    assert.match(result.message, failFocus ? /couldn't.*Notepad/i : /Notepad.*ready/i);
  }
});

test("Antigravity switches from desktop to its VS Code composer by default", async () => {
  for (const phrase of [
    "command open antigravity",
    "command focus antigravity",
    "command switch to antigravity",
    "command open anti gravity",
    "command switch to VS Code Antigravity",
  ]) {
    for (const failFocus of [false, true]) {
      const h = switchHarness({ failFocus });
      await h.paste("command switch to antigravity desktop", { spokenCommandOnly: true });
      assert.deepEqual(h.calls.splice(0), ["focus Antigravity"]);
      assert.equal(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES, "antigravity.exe");
      assert.match(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_LAUNCH, /Antigravity\.exe$/i);
      const result = await h.paste(phrase, { spokenCommandOnly: true });
      assert.deepEqual(h.calls, [["A001", "vscode-antigravity"]], phrase);
      assert.equal(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES, "code.exe,code - insiders.exe,codium.exe");
      assert.equal(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE, "vscode-antigravity");
      assert.equal(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_LAUNCH, undefined);
      assert.equal(result.success, !failFocus, phrase);
      assert.match(result.message, failFocus ? /composer could not be focused/i : /Antigravity in VS Code.*composer focused/i);
    }
  }
});

test("the main-process Claude switch saves the Claude target and focuses its VS Code composer", async () => {
  const h = switchHarness();
  const result = await h.paste("command switch to claude code", { spokenCommandOnly: true });
  assert.equal(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE, "vscode-claude-code");
  assert.equal(result.composerFocused, true);
  assert.match(result.message, /Claude Code.*composer focused/);
  assert.deepEqual(h.calls, [["A001", "vscode-claude-code"]]);
});

test("a missing Claude composer reports focus failure while retaining the Claude target", async () => {
  const h = switchHarness({ failFocus: true });
  const result = await h.paste("command switch to claude code", { spokenCommandOnly: true });
  assert.equal(result.success, false);
  assert.equal(result.targetSelected, true);
  assert.equal(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE, "vscode-claude-code");
  assert.match(result.message, /Claude Code.*could not be focused/);
});

test("the todex correction reaches the main-process Codex target and focus route", async () => {
  const parser = await import("../../src/helpers/spokenCommands.js");
  const h = switchHarness();
  const command = parser.resolveSpokenTranscriptCommand("Command switch todex", {
    spokenCommandPrefixRequired: true,
  });
  assert.equal(command?.type, "autoSubmit");
  const result = await h.paste(`command ${command.commandText}`, { spokenCommandOnly: true });
  assert.equal(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE, "vscode-codex-chat");
  assert.equal(result.composerFocused, true);
  assert.deepEqual(h.calls, [["A001", "vscode-codex-chat"]]);
});

test("raw tod code survives cleanup and reaches the real main-process Claude target resolver", async () => {
  const parser = await import("../../src/helpers/spokenCommands.js");
  const h = switchHarness();
  const source = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");
  const handle = vm.runInNewContext(
    `(${extractFunctionSource(source, "handleSpokenTranscriptCommand")})`,
    {
      ...parser,
      pendingSpokenCommandRef: { current: null },
      handsFreePausedRef: { current: false },
      speakFeedback: async () => {},
      logger: { info() {} },
      window: { electronAPI: { pasteText: h.paste } },
    }
  );
  const result = await handle(
    "Command switch to code",
    { handsFreeSpokenCommands: true, spokenCommandPrefixRequired: true },
    "Command switch tod code"
  );
  assert.equal(result.discard, true);
  assert.equal(h.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE, "vscode-claude-code");
  assert.deepEqual(h.calls, [["A001", "vscode-claude-code"]]);
});
