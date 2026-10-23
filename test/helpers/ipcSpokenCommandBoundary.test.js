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

function harness({ hermes = false } = {}) {
  const calls = [];
  const handler = vm.runInNewContext(`${helpers}\n(${callback})`, {
    process: { platform: "linux", env: {} },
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
      pasteText: async (text, options) => {
        calls.push(["paste", text, options.pressEnterAfterTargetPaste]);
        return { pasted: true };
      },
    },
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
