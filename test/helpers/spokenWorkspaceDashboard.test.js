const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const { extractFunctionSource } = require("./harness/functionSource");

const cases = [
  ["Clanker, open task.", "tasks", "Tasks"],
  ["Clanker open tasks", "tasks", "Tasks"],
  ["Clanker open memory", "brain", "Memory"],
  ["Clanker open brain", "brain", "Memory"],
  ["Clanker open orchestrator", "orchestrator", "Orchestrator"],
  ["Clanker open video skills", "skills-video", "video skills"],
  ["Clanker open Blender skills", "skills-modeling", "Blender skills"],
  ["Clanker open coding skills", "skills-engineering", "coding skills"],
];

test("dashboard navigation requires a complete command and a final transcript", async () => {
  const { resolveSpokenTranscriptCommand: parse, shouldStopForSpokenPreviewCommand: stop } =
    await import("../../src/helpers/spokenCommands.js");
  for (const [text, id] of cases) {
    const command = parse(text);
    assert.equal(command?.type, "openWorkspaceDashboard", text);
    assert.equal(command.id, id);
    assert.equal(command.prefixed, true);
    assert.equal(stop(command), false, "the utterance can still grow into a longer phrase");
  }
  for (const text of [
    "open tasks",
    "I need to open memory",
    "the command open tasks",
    "Clanker open task manager",
    "Clanker open tasks tomorrow",
    "Clanker Dax open memory",
    "cue open orchestrator",
    "Clanker open settings",
    "Clanker open video skills and start a run",
    "open coding skills",
    "Clanker open Blender settings",
  ]) {
    assert.notEqual(
      parse(text, { spokenCommandPrefixRequired: false })?.type,
      "openWorkspaceDashboard",
      text
    );
  }
});

test("only the raw final dashboard command sends the request and reports a launch failure", async () => {
  const source = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");
  const parser = await import("../../src/helpers/spokenCommands.js");
  const opens = [];
  const feedback = [];
  const paused = { current: false };
  const electronAPI = {
    openVscodeWorkspaceDashboard: async (id) => {
      opens.push(id);
      return true;
    },
  };
  const handle = vm.runInNewContext(
    "(" + extractFunctionSource(source, "handleSpokenTranscriptCommand") + ")",
    {
      ...parser,
      pendingSpokenCommandRef: { current: null },
      handsFreePausedRef: paused,
      speakFeedback: async (text) => feedback.push(text),
      window: { electronAPI },
      logger: { info() {} },
    }
  );
  const settings = { handsFreeSpokenCommands: true, spokenCommandPrefixRequired: false };
  for (const [text, id, name] of cases) {
    const result = await handle(text, settings);
    assert.equal(result.discard, true);
    assert.equal(opens.at(-1), id);
    assert.equal(feedback.at(-1), "Opening " + name + " in VS Code.");
  }
  assert.equal(
    (await handle("Clanker open tasks", settings, "I need to open tasks")).text,
    "Clanker open tasks"
  );
  assert.equal(
    (await handle("Clanker open tasks", { handsFreeSpokenCommands: false })).text,
    "Clanker open tasks"
  );
  paused.current = true;
  assert.equal((await handle("Clanker open memory", settings)).paused, true);
  assert.equal(opens.length, cases.length);
  paused.current = false;
  for (const failure of [
    async () => false,
    async () => {
      throw Error("IPC unavailable");
    },
    undefined,
  ]) {
    electronAPI.openVscodeWorkspaceDashboard = failure;
    assert.equal((await handle("Clanker open tasks", settings)).discard, true);
    assert.match(feedback.at(-1), /couldn't.*VS Code/i);
  }
});

test("the dictation window can request only fixed VS Code workspace URIs", async () => {
  const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
  const frame = {};
  const contents = { mainFrame: frame };
  const win = { isDestroyed: () => false, webContents: contents };
  const event = { sender: contents, senderFrame: frame };
  const opened = [];
  const shell = { openExternal: async (uri) => opened.push(uri) };
  const callback = source.match(
    /ipcMain\.handle\("open-vscode-workspace-dashboard", (async[\s\S]*?)\n {4}\}\);/
  );
  assert.ok(callback, "IPC dashboard handler is registered");
  const open = vm.runInNewContext("(" + callback[1] + "\n})", {
    windowManager: { mainWindow: win },
    shell,
  });
  const preload = fs.readFileSync(require.resolve("../../preload"), "utf8");
  const request = vm.runInNewContext(
    "(" + extractFunctionSource(preload, "openVscodeWorkspaceDashboard") + ")",
    {
      ipcRenderer: {
        invoke(channel, id) {
          assert.equal(channel, "open-vscode-workspace-dashboard");
          return open(event, id);
        },
      },
    }
  );
  const allowed = new Set(cases.map(([, id]) => id));
  for (const id of allowed) {
    assert.equal(await request(id), true);
    assert.equal(
      opened.at(-1),
      "vscode://local-openwhispr.openwhispr-voice-visualizer/workspace/" + id
    );
  }
  for (const id of [
    null,
    {},
    "memory",
    "settings",
    "../tasks",
    "tasks?target=history",
    "skills-video?run=test",
    "skills-random",
    "https://example.com",
  ]) {
    assert.equal(await open(event, id), false);
  }
  for (const denied of [
    { sender: {}, senderFrame: frame },
    { sender: contents, senderFrame: {} },
  ]) {
    assert.equal(await open(denied, "tasks"), false);
  }
  assert.equal(opened.length, allowed.size);
  shell.openExternal = async () => {
    throw Error("No VS Code protocol handler");
  };
  assert.equal(await open(event, "tasks"), false);
});
