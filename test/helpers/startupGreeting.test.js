const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const test = require("node:test");
const vm = require("node:vm");
const { describeStartupGreeting } = require("../../src/helpers/startupGreeting");

test("startup names the focused chat separately from researched suggestions", () => {
  const foreground = {
    exeName: "code.exe",
    extension: "openai.chatgpt",
    model: "GPT-6.2 Sol Ultra",
  };
  const first = describeStartupGreeting([], foreground);
  const greeting = "Hey Jacob. Project is OpenWhispr. Focus is Codex with Sol.";
  assert.ok(first.text.startsWith(greeting));
  assert.equal(first.speakerKind, "codex");
  assert.equal(first.harness, "VS Code Codex");
  assert.equal(first.agent, "Sol");
  assert.equal(first.model, "GPT-6.2 Sol Ultra");
  assert.equal(first.projectName, "OpenWhispr");
  assert.equal(first.focusLabel, "Codex with Sol");
  assert.equal(first.text.includes("GPT-6.2"), false);
  assert.doesNotMatch(first.text, /ideas/);
});

test("the project stays distinct from the last chat when OpenWhispr takes focus", () => {
  const openWhispr = { exeName: "openwhispr.exe" };
  const previous = { exeName: "code.exe", extension: "anthropic.claude-code" };
  const result = describeStartupGreeting([], openWhispr, previous);
  assert.match(result.text, /^Hey Jacob\. Project is OpenWhispr\. Last focus was Claude Code\./);
  assert.equal(result.focusLabel, "Claude Code");
  assert.equal(result.focusSource, "before-launch");
  assert.equal(result.speakerKind, "claude-code");
  const unavailable = describeStartupGreeting([], openWhispr);
  assert.equal(unavailable.focusLabel, undefined);
  assert.match(unavailable.text, /Project is OpenWhispr\. Chat focus is unavailable\./);
  const moved = describeStartupGreeting([], { exeName: "discord.exe" }, previous);
  assert.equal(moved.focusLabel, "Discord");
  assert.equal(moved.focusSource, "current");
  assert.equal(describeStartupGreeting([], null, previous).focusSource, "unavailable");
});

test("the greeting tolerates missing and malformed Windows model labels", () => {
  for (const model of [{}, [], 3, false, null, "  ", ["ASTRA"]]) {
    const focus = { exeName: "code.exe", extension: "openai.chatgpt", model };
    for (const greeting of [
      describeStartupGreeting([], focus),
      describeStartupGreeting([], { exeName: "openwhispr.exe" }, focus),
    ]) {
      assert.equal(greeting.model, undefined);
      assert.equal(greeting.speakerKind, "codex");
      assert.equal(greeting.focusLabel, "Codex");
      assert.ok(greeting.text.includes("Codex."));
    }
  }
});

test("the greeting reports only identities backed by the focused app", () => {
  const cases = [
    [null, undefined, undefined, undefined],
    [{ exeName: "Discord.exe", extension: "openai.chatgpt" }, "Discord", undefined, undefined],
    [{ exeName: "code.exe" }, "VS Code", undefined, undefined],
    [
      { exeName: "code.exe", extension: "anthropic.claude-code", model: "Opus 5.5" },
      "VS Code Claude Code",
      "Claude",
      "Opus 5.5",
    ],
    [
      { exeName: "antigravity.exe", model: "Gemini 4 Neon XHigh" },
      "Antigravity",
      "Neon",
      "Gemini 4 Neon XHigh",
    ],
    [{ exeName: "antigravity.exe" }, "Antigravity", undefined, undefined],
  ];
  for (const [foreground, harness, agent, model] of cases) {
    const result = describeStartupGreeting([], foreground);
    assert.deepEqual([result.harness, result.agent, result.model], [harness, agent, model]);
    assert.ok(result.text.startsWith("Hey Jacob. Project is OpenWhispr."));
    if (model) assert.equal(result.text.includes(model), false);
  }
});

test("only the main dictation frame can claim a greeting, then reads focus when ready", async () => {
  const source = await fs.readFile(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
  const handlers = source.slice(
    source.indexOf("    const isStartupGreetingSender"),
    source.indexOf('    ipcMain.handle("get-channel-status"')
  );
  const sender = { mainFrame: {} };
  const panelSender = { mainFrame: {} };
  const registered = {};
  let foreground = { exeName: "code.exe" };
  let probes = 0;
  let finishClaim;
  const owner = {
    startupGreetingPending: true,
    startupLaunchFocus: { exeName: "code.exe", extension: "anthropic.claude-code" },
    clipboardManager: {
      detectStartupForeground: async () => {
        probes++;
        return foreground;
      },
    },
    windowManager: {
      mainWindow: { webContents: sender, isDestroyed: () => false },
      controlPanelWindow: { webContents: panelSender, isDestroyed: () => false },
    },
  };
  const register = vm.runInNewContext(`(function () { ${handlers} })`, {
    app: { getPath: () => "fixture" },
    BrowserWindow: { getAllWindows: () => [] },
    process: { platform: "win32" },
    ipcMain: { handle: (name, handler) => (registered[name] = handler) },
    require: () => ({
      getStartupIdeas: () =>
        new Promise((resolve) => {
          finishClaim = resolve;
        }),
      describeStartupGreeting,
    }),
  });
  register.call(owner);
  const event = { sender, senderFrame: sender.mainFrame };
  const foreign = { sender, senderFrame: {} };
  const panel = { sender: panelSender, senderFrame: panelSender.mainFrame };
  const claim = registered["take-startup-greeting"];
  const takeIdeas = registered["take-startup-ideas"];
  const resolve = registered["resolve-startup-greeting"];
  assert.equal(await claim(foreign), false);
  assert.equal(await claim(panel), false);
  assert.equal(await resolve(event), null);
  assert.equal(await resolve({ sender: panelSender, senderFrame: {} }), null);
  foreground = { exeName: "openwhispr.exe" };
  const beforeLaunch = await resolve(panel);
  assert.equal(beforeLaunch.projectName, "OpenWhispr");
  assert.equal(beforeLaunch.focusLabel, "Claude Code");
  assert.equal(beforeLaunch.focusSource, "before-launch");
  assert.equal(await takeIdeas(event), false);
  const first = claim(event);
  assert.equal(await claim(event), false);
  assert.equal(await first, true);
  assert.equal(await takeIdeas(panel), false);
  const pending = takeIdeas(event);
  assert.equal(await takeIdeas(event), false);
  assert.equal(await resolve(foreign), null);
  assert.equal(probes, 1);
  foreground = { exeName: "discord.exe" };
  const current = await resolve(event);
  assert.equal(current.focusLabel, "Discord");
  assert.equal(current.focusSource, "current");
  assert.equal(probes, 2);
  const ideas = [
    "Write a script that finds duplicate photos before you upload them",
    "Design an app that reminds you when your library books are due",
    "Explore how satellites help firefighters spot new fires",
  ];
  finishClaim({ id: "batch", ideas: ideas.map((text) => ({ text })) });
  assert.equal(await pending, true);
  assert.equal(await takeIdeas(event), false);
  assert.doesNotMatch((await resolve(panel, true)).text, /photos/);
  assert.doesNotMatch((await resolve(event)).text, /photos/);
  const suggestions = await resolve(event, true);
  assert.equal(
    suggestions.text,
    "Here are three ideas. First, write a script that finds duplicate photos before you upload them. " +
      "Second, design an app that reminds you when your library books are due. " +
      "Third, explore how satellites help firefighters spot new fires."
  );
  assert.equal(owner.pendingStartupAnnouncement.text, suggestions.text);
  const { toSpokenText } = require("../../src/helpers/speechTextSanitizer");
  assert.equal(toSpokenText(suggestions.text), suggestions.text);
  assert.doesNotMatch(suggestions.text, /Hey Jacob/);
  assert.equal(owner.pendingStartupAnnouncement.ideaId, "batch");
});

test("the Control Panel displays the project and the focus before launch separately", async (t) => {
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const { createRendererServer } = require("../lib/rendererTestHarness");
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-startup-context-",
    noExternal: ["react-i18next"],
    mockModules: {
      "react-i18next": `export const useTranslation = () => ({ t: (_key, options) => options.defaultValue });`,
    },
  });
  const { default: StartupContextStrip } = await vite.ssrLoadModule(
    "/components/StartupContextStrip.tsx"
  );
  const context = describeStartupGreeting(
    [],
    { exeName: "openwhispr.exe" },
    { exeName: "code.exe", extension: "openai.chatgpt", model: "GPT-6.2 Sol Ultra" }
  );
  const markup = renderToStaticMarkup(React.createElement(StartupContextStrip, { context }));
  assert.match(markup, /<dt[^>]*>Project<\/dt><dd[^>]*>OpenWhispr<\/dd>/);
  assert.match(markup, /<dt[^>]*>Focus before launch<\/dt><dd[^>]*>Codex with Sol<\/dd>/);
});
