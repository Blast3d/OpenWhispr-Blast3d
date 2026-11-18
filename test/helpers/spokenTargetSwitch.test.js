const assert = require("node:assert/strict");
const fs = require("node:fs");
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
    _relayDesktopTarget: { clear() {} },
    selectionManager: { getWinTarget: async () => ({ kind: "win-hwnd", id: "A001" }) },
    clipboardManager: {
      clearWindowsCodexQuestionRoute() {},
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
