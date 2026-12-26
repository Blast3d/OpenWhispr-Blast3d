const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const { parse } = require("espree");
const { extractFunctionSource } = require("./harness/functionSource");
const { voiceCommandSections } = require("../../src/helpers/voiceCommandCatalog.js");
const parser = require("../../src/helpers/spokenCommands.js");
const { parseDiscordMessageCommand } = require("../../src/helpers/approvedContacts");

const read = (file) => fs.readFileSync(require.resolve(file), "utf8");
const hook = read("../../src/hooks/useAudioRecording");
const main = read("../../src/helpers/ipcHandlers");
const preload = read("../../preload");
const settings = {
  handsFreeSpokenCommands: true,
  spokenCommandPrefixRequired: true,
  spokenFeedbackEnabled: true,
  responseReadbackEnabled: true,
};

test("both bundled visualizers advertise exactly the commands under test", () => {
  for (const suffix of ["", "-vr"]) {
    const page = read("../../src/public/readback-visualizer" + suffix + "/index.html");
    const script = page.match(/<script id="voice-commands-src">([\s\S]*?)<\/script>/)[1];
    const sections = vm.runInNewContext("(" + extractFunctionSource(script, "sections") + ")");
    assert.deepEqual(structuredClone(sections(null)), voiceCommandSections(null));
  }
});

// Collect the real registrations. Compiling just these callbacks keeps the
// database, microphones, persisted settings, network and OS out of this test.
const channels = new Set([
  "paste-text",
  "get-channel-status",
  "mission-command",
  "open-vscode-workspace-dashboard",
  "hands-free-action",
  "readback-visualizer-commands",
  "completion-mode",
  "spotify-command",
]);
const registrations = [];
for (const source of [
  main,
  ...["handsFreeIpc", "readbackVisualizer", "completionNotificationRuntime"].map((name) =>
    read("../../src/helpers/" + name)
  ),
]) {
  function visit(node) {
    if (!node?.type) return;
    if (
      node.type === "CallExpression" &&
      node.callee.object?.name === "ipcMain" &&
      node.callee.property?.name === "handle" &&
      channels.has(node.arguments[0]?.value)
    ) {
      registrations.push(source.slice(...node.range));
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(visit);
      else if (typeof child === "object") visit(child);
    }
  }
  visit(parse(source, { ecmaVersion: "latest", range: true }));
}

function harness() {
  const effects = [];
  const feedback = [];
  const invocations = [];
  const handlers = new Map();
  const record = (...args) => effects.push(structuredClone(args));
  const sender = { mainFrame: {} };
  const event = { sender, senderFrame: sender.mainFrame };
  const mainWindow = { webContents: sender, isDestroyed: () => false, isFocused: () => false };
  const controlPanelWindow = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send: (channel, action) => record(channel, action.type, action.id),
    },
  };
  const context = {
    ipcMain: {
      handle(channel, callback) {
        assert.ok(!handlers.has(channel), "duplicate " + channel);
        handlers.set(channel, callback);
      },
    },
    process: { platform: "win32", env: {} },
    windowManager: { mainWindow, controlPanelWindow, isOnboardingDemoActive: () => false },
    require: (id) => {
      assert.equal(id, "./spotifyCommand");
      return {
        spotifyCommand: (action) => {
          record("spotify", action);
          return "ok";
        },
      };
    },
    app: {},
    debugLogger: { info() {}, warn() {} },
    describeCurrentChannelFromEnv: () => {
      record("status");
      return { spoken: "Ready" };
    },
    shell: { openExternal: (uri) => record("open", uri) },
    requireFrame: () => {},
    requireAppFrame: () => {},
    isDictation: () => true,
    isSender: () => true,
    window: {
      isDestroyed: () => false,
      isMinimized: () => false,
      webContents: { send: (channel, packet) => record(channel, packet.show) },
    },
    commands: { packet: { sequence: 0 }, emit() {} },
    notifier: {
      configure: ({ mode }) => {
        record("notify", mode);
        return { settings: { mode } };
      },
    },
    session: {
      readingRef: "reply",
      find: () => ({}),
      navigate: (id, ref) => record("navigate", id, ref),
    },
    snapshot: () => ({}),
    isOrchestratorTarget: () => false,
    isRelayTarget: () => false,
    isHermesCliTarget: () => false,
    _relayDesktopTarget: { clear() {}, bind: () => record("bind") },
    parseDiscordMessageCommand,
    openApprovedDiscordContact: async (_, alias) => {
      record("contact", alias);
      return { success: alias === "buddy", contact: { alias }, openResult: {} };
    },
    blockedContactResult: () => ({ success: false, blocked: true }),
    applyAutoSubmitCommand: ({ action, target }) => record(action, target?.label),
    clipboardManager: {
      focusWindowsConfiguredCodexComposer: () => record("focus", "vscode-codex-chat"),
      focusWindowsConfiguredChatComposer: (_, mode) => record("focus", mode),
      focusWindowsNotepad: () => {
        record("focus", "Notepad");
        return true;
      },
      focusWindowsAntigravity: () => {
        record("focus", "Antigravity desktop");
        return true;
      },
      focusWindowsCodexQuestion: () => {
        record("question");
        return { success: true };
      },
    },
  };
  const declarations = main.slice(
    main.indexOf("const VSCODE_AUTO_SUBMIT_EXES"),
    main.indexOf("function getOpenWhisprUserEnvPath")
  );
  vm.runInNewContext(
    declarations +
      "\nconst isStartupGreetingSender = " +
      extractFunctionSource(main, "isStartupGreetingSender") +
      ";\n" +
      registrations.join(";\n"),
    context
  );
  assert.deepEqual(new Set(handlers.keys()), channels);
  const world = {};
  vm.runInNewContext(preload, {
    require(id) {
      assert.equal(id, "electron");
      return {
        contextBridge: {
          exposeInMainWorld: (name, api) => {
            world[name] = api;
          },
        },
        ipcRenderer: {
          on() {},
          async invoke(channel, ...args) {
            if (channel === "stop-discord-contact-readback") return;
            invocations.push(structuredClone([channel, ...args]));
            return handlers.get(channel)(event, ...args);
          },
        },
      };
    },
  });
  const store = {
    setAudioProfile: (profile) => record("profile", profile),
    setQuestionReadbackEnabled: (on) => record("questions", on),
    setAutoFocusQuestions: (on) => record("focusQuestions", on),
    setResponseReadbackEnabled: (on) => record("readback", on),
    setDiscordReadbackEnabled: (on) => record("discord", on),
  };
  const renderer = {
    ...parser,
    window: world,
    useSettingsStore: { getState: () => store },
    logger: context.debugLogger,
    pendingSpokenCommandRef: { current: null },
    handsFreePausedRef: { current: false },
    getSettings: () => settings,
    setIsHandsFreePaused: (paused) => record("pause", paused),
    invalidateResponseReadback() {},
    clearHandsFreeAutoStop() {},
    clearAlwaysListeningRestart() {},
    syncDiscordContactReadback() {},
    speakFeedback: async (text) => feedback.push(text),
  };
  for (const name of [
    "setHandsFreePaused",
    "setResponseReadbackActive",
    "handleSpokenTranscriptCommand",
  ]) {
    renderer[name] = vm.runInNewContext("(" + extractFunctionSource(hook, name) + ")", renderer);
  }
  return {
    effects,
    invocations,
    feedback,
    handlers,
    event,
    api: world.electronAPI,
    handle: (text, rawText) => renderer.handleSpokenTranscriptCommand(text, settings, rawText),
  };
}

const workspace = (id) => [
  "open",
  "vscode://local-openwhispr.openwhispr-voice-visualizer/workspace/" + id,
];
const expected = {
  "show commands": [["readback-visualizer-commands", true]],
  "hide commands": [["readback-visualizer-commands", false]],
  "where am i": [["status"]],
  pause: [["pause", true]],
  resume: [["pause", false]],
  "send now": [],
  "clear target": [["off", undefined]],
  "home audio": [["profile", "home"]],
  "away audio": [["profile", "away"]],
  "open tasks": [workspace("tasks")],
  "open video skills": [workspace("skills-video")],
  "open blender skills": [workspace("skills-modeling")],
  "open coding skills": [workspace("skills-engineering")],
  "open memory": [workspace("brain")],
  "open orchestrator": [workspace("orchestrator")],
  "open mission control": [["mission-command", "open", "Overview"]],
  "open workshop": [["mission-command", "open", "Workshop"]],
  "open goals": [["mission-command", "open", "Goals"]],
  "show me unproven goals": [["mission-command", "goals", "unproven"]],
  "open workflows": [["mission-command", "open", "Workflows"]],
  "run workflow project delivery": [["mission-command", "workflow", "project delivery"]],
  "open prompts": [["mission-command", "open", "Prompts"]],
  "pin this prompt to the map": [["mission-command", "pin", "map"]],
  "draft prompt check the results": [["mission-command", "draft", "Check the results"]],
  "focus pinned window": [["mission-command", "focusPin", ""]],
  "review pinned prompt": [["mission-command", "reviewPin", ""]],
  "send pinned prompt": [["mission-command", "sendPin", ""]],
  "search workspace routing": [["mission-command", "search", "routing"]],
  "run routine coding session": [["mission-command", "routine", "coding session"]],
  "what did i miss": [["mission-command", "brief", ""]],
  "switch to codex": [
    ["target", "Codex chat"],
    ["focus", "vscode-codex-chat"],
  ],
  "switch to claude code": [
    ["target", "Claude Code"],
    ["focus", "vscode-claude-code"],
  ],
  "switch to antigravity": [
    ["target", "Antigravity in VS Code"],
    ["focus", "vscode-antigravity"],
  ],
  "switch to antigravity desktop": [
    ["target", "Antigravity desktop"],
    ["focus", "Antigravity desktop"],
  ],
  "switch to notepad": [
    ["target", "Notepad"],
    ["focus", "Notepad"],
  ],
  cogo: [["bind"], ["target", "Cogo"]],
  "switch to buddy": [["contact", "buddy"]],
  "message buddy are you free": [["contact", "buddy"]],
  "give me the short version": [["navigate", "short", "reply"]],
  "go back two sentences": [["navigate", "back", "reply"]],
  "skip the code": [["navigate", "skip-code", "reply"]],
  "continue where you stopped": [["navigate", "continue", "reply"]],
  "answer question": [["question"]],
  busy: [["notify", "message"]],
  "call when done": [["notify", "call"]],
  "notifications off": [["notify", "off"]],
  "what is playing on spotify": [["spotify", "status"]],
  "resume spotify": [["spotify", "play"]],
  "pause spotify": [["spotify", "pause"]],
  "next track on spotify": [["spotify", "next"]],
  "previous track on spotify": [["spotify", "previous"]],
};
expected["send to vs code"] = expected["switch to codex"];
// Desktop actions require a capture ID and a confirmed raw final. This
// fallback must discard every one. desktopVoiceIpc tests the live route.
for (const command of ["show controls", "click number two", "point to options", "focus search",
  "type hello into search", "scroll down", "hide controls", "stop"]) {
  expected["desktop " + command] = [];
}
for (const label of [
  "Cursor",
  "Windsurf",
  "Hermes",
  "Orchestrator",
  "Discord",
  "Teams",
  "Chrome",
  "Browser",
  "Edge",
]) {
  expected["switch to " + label.toLowerCase()] = [["target", label]];
}
for (const [verb, on] of [
  ["start", true],
  ["stop", false],
]) {
  expected[verb + " readback"] = [["readback", on]];
  expected[verb + " discord readback"] = [["discord", on]];
  expected[verb + " all readback"] = [
    ["readback", on],
    ["discord", on],
    ["questions", on],
  ];
  expected[verb + " questions"] = [["questions", on]];
  expected[verb + " question focus"] = [["focusQuestions", on]];
}

test("every displayed phrase reaches its intended endpoint once through the real hook and preload", async () => {
  const h = harness();
  const checked = new Set();
  for (const [phrase] of voiceCommandSections(null).flatMap(([, , rows]) => rows)) {
    const key = phrase
      .toLowerCase()
      .split(/clanker,? /)
      .at(-1)
      .replace(/\?$/, "");
    const result = await h.handle(phrase);
    assert.deepEqual(h.effects.splice(0), expected[key], phrase);
    assert.equal(
      result.text,
      new Map([
        ["message buddy are you free", "Are you free"],
        ["send to vs code", "Here is my message"],
      ]).get(key),
      phrase
    );
    if (!result.text) assert.equal(result.discard, true, phrase);
    if (key === "send now") assert.equal(h.feedback.at(-1), "Nothing to send.");
    assert.ok(h.invocations.length <= 1, phrase);
    for (const [channel, , options] of h.invocations.splice(0)) {
      if (channel === "paste-text") assert.deepEqual(options, { spokenCommandOnly: true });
    }
    checked.add(key);
  }
  assert.deepEqual(checked, new Set(Object.keys(expected)));
  assert.equal((await h.handle("Hello there. Clanker send now")).text, "Hello there");
});

test("notification status must be acknowledged and ordinary words do not invoke a mode", async () => {
  const h = harness();
  assert.equal((await h.handle("constructor")).text, "constructor");
  assert.deepEqual(h.invocations, []);
  h.handlers.set("completion-mode", () => ({ settings: { mode: "off" } }));
  await h.handle("Clanker busy");
  assert.match(h.feedback.at(-1), /need setup/);
  delete h.api.setCompletionMode;
  await h.handle("Clanker call when done");
  assert.match(h.feedback.at(-1), /need setup/);
});

test("recognized target variations reach the same app instead of a contact lookup", async () => {
  const h = harness();
  for (const [target, aliases] of [
    ["codex", ["code", "v scode", "dex terminal", "VS Code terminal", "dex"]],
    [
      "claude code",
      ["claude", "claud code", "cloud in VS Code", "VS Code claw code", "CL code", "clot code"],
    ],
    ["cursor", ["cursors", "curser chat", "cursors composer", "curser ai"]],
    ["notepad", ["nopad", "note pad", "totepad"]],
    ["antigravity", ["anti gravity", "VS Code anti-gravity"]],
  ]) {
    for (const alias of aliases) {
      await h.handle("Clanker switch to " + alias);
      assert.deepEqual(h.effects.splice(0), expected["switch to " + target], alias);
    }
  }
  for (const verb of ["disable", "stop", "turn off"]) {
    await h.handle("Clanker " + verb + " autosend");
    assert.deepEqual(h.effects.splice(0), expected["clear target"]);
  }
});

test("near misses only speak a fixed hint and never release a body, even after cleanup", async () => {
  const h = harness();
  for (const [raw, hint] of [
    ["Clanker switch to codec", "switch to Codex"],
    ["Clanker swich to browser", "switch to browser"],
    ["Clanker shwo commands", "show commands"],
    ["Clanker go back to sentences", "go back two sentences"],
    ["Clanker give me a short version", "give me the short version"],
    ["Clanker stop reed back", "stop readback"],
    ["Clanker pause Spotfy", "pause Spotify"],
    ["Clanker serch workspace private", "search workspace"],
    ["Clanker run routin private", "run routine"],
    ["Clanker messag buddy private", "message"],
    ["Clanker swich to buddy", "switch to"],
    ["private. Clanker sen to VS Code", "send to VS Code"],
  ]) {
    const result = await h.handle("Clanker switch to Chrome", raw);
    assert.equal(result.discard, true, raw);
    assert.equal(result.text, undefined, raw);
    assert.equal(h.feedback.at(-1), "Did you mean Clanker " + hint + "? Please say it again.", raw);
  }
  await h.handle("Clanker all readback");
  assert.doesNotMatch(h.feedback.at(-1), /Did you mean/);
  assert.deepEqual(h.effects, []);
  assert.deepEqual(h.invocations, []);
});

test("Spotify rejects a non-dictation sender and never acts on cleanup alone", async () => {
  const h = harness();
  await assert.rejects(async () =>
    h.handlers.get("spotify-command")({ ...h.event, senderFrame: {} }, "next")
  );
  await assert.rejects(async () =>
    h.handlers.get("spotify-command")({ ...h.event, sender: {} }, "play")
  );
  assert.equal(
    (await h.handle("Clanker play Spotify", "ordinary speech")).text,
    "Clanker play Spotify"
  );
  assert.deepEqual(h.effects, []);
});

test("the Spotify helper accepts only fixed actions and never retries a failed skip", async () => {
  const { spotifyCommand } = require("../../src/helpers/spotifyCommand");
  const app = { isPackaged: false };
  const calls = [];
  const run = async (python, args, options) => {
    calls.push({ python, args, options });
    if (args.at(-1) === "next") throw new Error("timeout");
    return { stdout: "Ready\n" };
  };
  await assert.rejects(spotifyCommand("next track", app, run), /Unknown Spotify action/);
  assert.equal(calls.length, 0);
  if (process.platform !== "win32" || !process.env.LOCALAPPDATA) {
    assert.match(await spotifyCommand("play", app, run), /Windows/);
    return;
  }
  for (const action of ["status", "play", "pause", "previous", "next"]) {
    const result = await spotifyCommand(action, app, run);
    if (action === "next") assert.match(result, /could not confirm/);
    else assert.equal(result, "Ready");
    const { python, args, options } = calls.at(-1);
    assert.match(python, /spotify-mcp-venv\\Scripts\\python\.exe$/);
    assert.ok(fs.existsSync(args.at(-3)));
    assert.deepEqual(args.slice(-2), ["--voice", action]);
    assert.equal(options.windowsHide, true);
  }
  assert.equal(calls.length, 5);
});
