const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
const callback = (
  source.match(/ipcMain\.handle\("paste-text", (async[\s\S]*?)\n {4}\}\);/)[1] + "\n}"
).replace("async (event, text, options) =>", "async function (event, text, options)");
const helpers = source.slice(
  source.indexOf("const VSCODE_AUTO_SUBMIT_EXES"),
  source.indexOf("function getOpenWhisprUserEnvPath")
);
const { parseDiscordMessageCommand } = require("../../src/helpers/approvedContacts");

function harness({ hermes = false, platform = "linux", focusError = false } = {}) {
  const calls = [];
  const handler = vm.runInNewContext(`${helpers}\n(${callback})`, {
    process: { platform, env: {} },
    parseDiscordMessageCommand,
    isHermesCliTarget: () => hermes,
    isOrchestratorTarget: () => false,
    isRelayTarget: () => false,
    getConfiguredAutoSubmitPlatform: () => null,
    applySmartSpacing: (text) => text,
    dispatchHermesPrompt: (text) => calls.push(["hermes", text]),
    applyAutoSubmitCommand: (command) => {
      calls.push(["apply", command.action, command.target?.label]);
      return { message: "Synthetic target updated" };
    },
    openApprovedDiscordContact: async (_clipboard, alias) => {
      calls.push(["contact", alias]);
      return alias === "dax"
        ? { success: true, contact: { alias }, openResult: { method: "synthetic" } }
        : { success: false, error: "contact_not_approved", message: "Not approved" };
    },
    blockedContactResult: (message) => ({ success: true, blocked: true, message }),
    debugLogger: { info() {}, warn() {}, debug() {} },
  });
  const context = {
    windowManager: { isOnboardingDemoActive: () => false },
    _relayTarget: { disarmQuestions: () => calls.push(["disarm"]) },
    _relayDesktopTarget: { clear: () => calls.push(["clearRelay"]) },
    clipboardManager: {
      hasWindowsCodexQuestionRoute: () => false,
      clearWindowsCodexQuestionRoute: () => calls.push(["clearQuestion"]),
      focusWindowsConfiguredCodexComposer: async (captured) => {
        calls.push(["focusCodex", captured]);
        if (focusError) throw new Error("Synthetic composer unavailable");
      },
      pasteText: async (text, options) => {
        calls.push(["paste", text, options.pressEnterAfterTargetPaste]);
        return { pasted: true };
      },
    },
    selectionManager: { getWinTarget: async () => ({ kind: "win-hwnd", id: "A001" }) },
  };
  return { calls, invoke: (text, options) => handler.call(context, { sender: {} }, text, options) };
}

test("ordinary paste never interprets routing words, even an explicit-looking prefix", async () => {
  for (const text of [
    "Clear target.",
    "Switch to Chrome.",
    "Switch to dax.",
    "message dax hello",
    "command clear target",
  ]) {
    for (const spokenCommandOnly of [undefined, false, "true"]) {
      const h = harness();
      const result = await h.invoke(text, { spokenCommandOnly, pressEnterAfterTargetPaste: false });
      assert.equal(result.pasted, true, text);
      assert.deepEqual(h.calls, [["paste", text, false]], text);
    }
  }
});

test("switching to Codex on Windows focuses the composer without pasting", async () => {
  const h = harness({ platform: "win32" });
  const result = await h.invoke("command switch to Codex", { spokenCommandOnly: true });
  assert.equal(result.success, true);
  assert.equal(result.composerFocused, true);
  assert.ok(h.calls.some(([action, captured]) => action === "focusCodex" && captured === "A001"));
  assert.ok(!h.calls.some(([action]) => action === "paste"));
});

test("a Codex switch reports focus failure while preserving the selected target", async () => {
  const h = harness({ platform: "win32", focusError: true });
  const result = await h.invoke("command switch to Codex", { spokenCommandOnly: true });
  assert.equal(result.success, false);
  assert.equal(result.targetSelected, true);
  assert.match(result.message, /Codex selected.*composer/i);
  assert.ok(h.calls.some(([action]) => action === "apply"));
  assert.ok(!h.calls.some(([action]) => action === "paste"));
});

test("explicit command-only requests retain off, app and approved-contact routing", async () => {
  for (const [text, expected] of [
    ["command clear target", ["apply", "off", undefined]],
    ["command switch to chrome", ["apply", "target", "Chrome"]],
    ["command message dax", ["contact", "dax"]],
  ]) {
    const h = harness();
    const result = await h.invoke(text, { spokenCommandOnly: true });
    assert.equal(result.success, true, text);
    assert.ok(
      h.calls.some((call) => JSON.stringify(call) === JSON.stringify(expected)),
      text
    );
    assert.equal(
      h.calls.some(([kind]) => kind === "paste"),
      false
    );
  }
  const rejected = harness();
  const result = await rejected.invoke("command message unknown", { spokenCommandOnly: true });
  assert.equal(result.blocked, true);
  assert.equal(
    rejected.calls.some(([kind]) => kind === "paste" || kind === "apply"),
    false
  );
});

test("unknown command-only requests cannot fall through into ordinary paste", async () => {
  const h = harness();
  const result = await h.invoke("not a supported control", { spokenCommandOnly: true });
  assert.equal(result.success, false);
  assert.equal(result.autoSubmitCommand, false);
  assert.deepEqual(h.calls, []);
});

test("Hermes still receives ordinary command-looking text without changing target", async () => {
  const h = harness({ hermes: true });
  const result = await h.invoke("Clear target.", { pressEnterAfterTargetPaste: false });
  assert.equal(result.directTarget, "hermes");
  assert.deepEqual(h.calls, [["hermes", "Clear target."]]);
});
