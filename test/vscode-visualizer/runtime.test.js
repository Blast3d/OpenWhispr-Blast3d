"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { Runtime } = require("../../tools/vscode-voice-visualizer/src/runtime");

const extensionDir = path.join(__dirname, "../../tools/vscode-voice-visualizer");

function fakeWebview() {
  return {
    html: "",
    options: null,
    messages: [],
    postMessage(message) {
      this.messages.push(message);
      return Promise.resolve(true);
    },
    onDidReceiveMessage() {
      return { dispose() {} };
    },
  };
}

function makeVscode(settings = {}) {
  const created = {
    panels: [],
    outputs: [],
    statusBars: [],
    commands: new Map(),
    executed: [],
    serializers: new Map(),
    viewProviders: new Map(),
    configListeners: [],
    configUpdates: [],
  };
  const values = {
    openOnStartup: false,
    viewColumn: "active",
    sideBarView: false,
    linkFile: "",
    pagePath: "",
    ...settings,
  };
  const ViewColumn = { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 };
  const vscode = {
    ViewColumn,
    StatusBarAlignment: { Right: 2 },
    ConfigurationTarget: { Global: 1 },
    Uri: { joinPath: (base, ...parts) => ({ fsPath: path.join(base.fsPath, ...parts) }) },
    window: {
      registerUriHandler: (handler) => {
        created.uriHandler = handler;
        return { dispose() {} };
      },
      createOutputChannel: (name) => {
        const channel = {
          name,
          lines: [],
          appendLine: (line) => channel.lines.push(line),
          show: () => (channel.shown = true),
          dispose: () => (channel.disposed = true),
        };
        created.outputs.push(channel);
        return channel;
      },
      createStatusBarItem: () => {
        const item = {
          text: "",
          tooltip: "",
          visible: false,
          show: () => (item.visible = true),
          hide: () => (item.visible = false),
          dispose: () => (item.disposed = true),
        };
        created.statusBars.push(item);
        return item;
      },
      createWebviewPanel: (viewType, title, showOptions, options) => {
        const disposers = [];
        const panel = {
          viewType,
          title,
          showOptions,
          options,
          webview: fakeWebview(),
          visible: true,
          active: true,
          onDidChangeViewState: () => ({ dispose() {} }),
          revealed: [],
          reveal: (column, preserveFocus) => panel.revealed.push([column, preserveFocus]),
          onDidDispose: (callback) => {
            disposers.push(callback);
            return { dispose() {} };
          },
          close: () => disposers.forEach((callback) => callback()),
          dispose: () => {
            panel.disposed = true;
            disposers.forEach((callback) => callback());
          },
        };
        created.panels.push(panel);
        return panel;
      },
      registerWebviewPanelSerializer: (type, serializer) => {
        created.serializers.set(type, serializer);
        return { dispose() {} };
      },
      registerWebviewViewProvider: (id, provider, options) => {
        created.viewProviders.set(id, { provider, options });
        return { dispose() {} };
      },
    },
    workspace: {
      getConfiguration: () => ({
        get: (key) => values[key],
        update: async (key, value, target) => {
          values[key] = value;
          created.configUpdates.push([key, value, target]);
        },
      }),
      onDidChangeConfiguration: (callback) => {
        created.configListeners.push(callback);
        return { dispose() {} };
      },
    },
    commands: {
      registerCommand: (id, callback) => {
        created.commands.set(id, callback);
        return { dispose() {} };
      },
      executeCommand: async (...args) => {
        created.executed.push(args);
      },
    },
  };
  return { vscode, created, values };
}

class FakeClient extends EventEmitter {
  constructor(options) {
    super();
    this.linkFile = options.linkFile;
    this.state = "disconnected";
    this.instance = null;
    this.running = false;
    this.starts = 0;
    this.stops = 0;
  }

  async start() {
    if (!this.running) this.starts += 1;
    this.running = true;
  }

  async stop() {
    if (this.running) this.stops += 1;
    this.running = false;
  }
}

class FakeHost {
  constructor(options) {
    this.options = options;
    this.attached = [];
    this.disposed = false;
  }

  attach(webview, options) {
    const entry = { webview, options, disposed: false };
    this.attached.push(entry);
    return { dispose: () => (entry.disposed = true) };
  }

  async diagnostics() {
    return [{ canvases: 4, ready: true }];
  }

  dispose() {
    this.disposed = true;
  }
}

function setup(settings, overrides = {}) {
  const { vscode, created, values } = makeVscode(settings);
  const context = {
    extensionPath: extensionDir,
    extensionUri: { fsPath: extensionDir },
    subscriptions: [],
  };
  const runtime = new Runtime(vscode, context, {
    FeedClient: FakeClient,
    BridgeHost: FakeHost,
    buildWebviewHtml: () => "<html>page</html>",
    ...overrides,
  });
  return { runtime, created, values, vscode, context };
}

const pageFilesIn = (dir) => {
  for (const name of ["index.html", "three.min.js", "JetBrainsMono.woff2"]) {
    fs.writeFileSync(path.join(dir, name), "x");
  }
};

test("opening the visualizer makes one retained tab and starts the link client", () => {
  const { runtime, created } = setup();
  const panel = runtime.openPanel();
  assert.equal(panel.viewType, "openwhispr.voiceVisualizer");
  assert.equal(panel.title, "Voice Visualizer");
  assert.deepEqual(panel.showOptions, { viewColumn: -1, preserveFocus: false });
  assert.deepEqual(panel.options, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: [],
  });
  assert.equal(panel.webview.html, "<html>page</html>");
  assert.equal(runtime.client.starts, 1);
  assert.equal(created.statusBars[0].visible, true);

  assert.equal(runtime.openPanel(), panel, "a second open reveals the same tab");
  assert.equal(created.panels.length, 1);
  assert.deepEqual(panel.revealed, [[-1, false]]);
});

test("the editor group comes from the setting unless the command says otherwise", () => {
  const configured = setup({ viewColumn: "two" });
  assert.equal(configured.runtime.openPanel().showOptions.viewColumn, 2);
  const beside = setup({ viewColumn: "two" });
  assert.equal(beside.runtime.openPanel({ column: "beside" }).showOptions.viewColumn, -2);
  const unknown = setup({ viewColumn: "sideways" });
  assert.equal(unknown.runtime.openPanel({ preserveFocus: true }).showOptions.viewColumn, -1);
  assert.equal(unknown.created.panels[0].showOptions.preserveFocus, true);
});

test("closing the last visualizer stops the client; reopening starts it again", async () => {
  const { runtime, created } = setup();
  runtime.openPanel().close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runtime.client.running, false);
  assert.equal(created.statusBars[0].visible, false);

  runtime.openPanel();
  assert.equal(runtime.client.running, true, "the reopened tab must be connected again");
  assert.equal(runtime.client.starts, 2);
  assert.equal(created.panels.length, 2);
  assert.equal(created.statusBars[0].visible, true);
});

test("a tab and a side-bar view share one client; it stops only after both close", async () => {
  const { runtime } = setup();
  const panel = runtime.openPanel();
  let closeView;
  const view = {
    webview: fakeWebview(),
    onDidDispose: (callback) => {
      closeView = callback;
      return { dispose() {} };
    },
  };
  runtime.resolveSideBarView(view);
  assert.deepEqual(view.webview.options, { enableScripts: true, localResourceRoots: [] });
  assert.equal(view.webview.html, "<html>page</html>");
  assert.equal(runtime.client.starts, 1);

  panel.close();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runtime.client.running, true);
  closeView();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runtime.client.running, false);
});

test("a tab restored after a window reload is adopted like a new one", () => {
  const { runtime, created, context } = setup();
  const restored = {
    webview: fakeWebview(),
    onDidDispose: () => ({ dispose() {} }),
    iconPath: null,
  };
  runtime.adoptPanel(restored);
  assert.deepEqual(restored.webview.options, { enableScripts: true, localResourceRoots: [] });
  assert.equal(
    restored.iconPath.fsPath,
    path.join(context.extensionUri.fsPath, "media", "icon.svg")
  );
  assert.equal(restored.webview.html, "<html>page</html>");
  assert.equal(runtime.panel, restored);
  assert.equal(created.panels.length, 0);
});

test("a page that cannot be prepared shows an explanation instead of a blank tab", (t) => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "visualizer-empty-"));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  const { runtime } = setup(
    { pagePath: empty },
    {
      buildWebviewHtml: () => {
        throw new Error("Visualizer page file missing");
      },
    }
  );
  const html = runtime.openPanel().webview.html;
  assert.match(html, /Visualizer page file missing/);
  assert.match(html, /sync-page/);
  assert.match(html, /openwhisprVisualizer\.pagePath/);
});

test("the page document is set once and never replaced, so its audio unlock survives reconnects", () => {
  const { runtime } = setup();
  const panel = runtime.openPanel();
  let assignments = 0;
  let html = panel.webview.html;
  Object.defineProperty(panel.webview, "html", {
    get: () => html,
    set: (value) => {
      assignments += 1;
      html = value;
    },
  });
  assert.equal(runtime.host.attached[0].options, undefined, "no reload callback is registered");
  runtime.reconnect();
  runtime.openPanel();
  assert.equal(assignments, 0);
  assert.equal(html, "<html>page</html>");
});

test("status bar follows the link state", () => {
  const { runtime, created } = setup();
  runtime.openPanel();
  const bar = created.statusBars[0];
  assert.match(bar.text, /debug-disconnect/);
  assert.match(bar.tooltip, /not running/);
  runtime.client.state = "connecting";
  runtime.client.emit("state", "connecting");
  assert.match(bar.text, /sync~spin/);
  runtime.client.state = "connected";
  runtime.client.emit("state", "connected");
  assert.equal(bar.text, "$(pulse) OpenWhispr");
  assert.equal(bar.visible, true);
});

test("reconnect and setting changes use the current link file", async () => {
  const { runtime, values } = setup();
  runtime.openPanel();
  values.linkFile = "C:/elsewhere/link.json";
  await runtime.reconnect();
  assert.equal(runtime.client.linkFile, "C:/elsewhere/link.json");
  assert.equal(runtime.client.stops, 1);
  assert.equal(runtime.client.starts, 2);

  values.linkFile = "C:/third/link.json";
  runtime.configurationChanged({
    affectsConfiguration: (key) => key === "openwhisprVisualizer.viewColumn",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runtime.client.linkFile, "C:/elsewhere/link.json", "unrelated settings do nothing");
  runtime.configurationChanged({
    affectsConfiguration: (key) => key === "openwhisprVisualizer.linkFile",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runtime.client.linkFile, "C:/third/link.json");
});

test("reconnect before anything is open is a harmless no-op", async () => {
  const { runtime } = setup();
  await assert.doesNotReject(runtime.reconnect());
});

test("diagnostics report the link and page files without reading the token", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "visualizer-diag-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const linkFile = path.join(dir, "visualizer-link.json");
  fs.writeFileSync(linkFile, JSON.stringify({ port: 1, token: "SECRET-TOKEN-VALUE" }));
  const pageDir = path.join(dir, "page");
  fs.mkdirSync(pageDir);
  pageFilesIn(pageDir);
  fs.rmSync(path.join(pageDir, "three.min.js"));
  const { runtime, created } = setup({ linkFile, pagePath: pageDir });
  runtime.openPanel();
  const report = await runtime.diagnostics();
  assert.equal(report.link.file, linkFile);
  assert.equal(report.link.fileExists, true);
  assert.equal(report.link.state, "disconnected");
  assert.deepEqual(report.page.files, {
    "index.html": true,
    "three.min.js": false,
    "JetBrainsMono.woff2": true,
  });
  assert.deepEqual(report.pages, [{ canvases: 4, ready: true }]);
  const logged = created.outputs[0].lines.join("\n");
  assert.ok(!logged.includes("SECRET-TOKEN-VALUE") && !JSON.stringify(report).includes("SECRET"));
  assert.equal(created.outputs[0].shown, true);
});

test("showing the side-bar view turns the setting on and focuses the view", async () => {
  const { runtime, created, values } = setup();
  await runtime.showSideBarView();
  assert.equal(values.sideBarView, true);
  assert.deepEqual(created.configUpdates[0], ["sideBarView", true, 1]);
  assert.deepEqual(created.executed, [["openwhispr.voiceVisualizer.view.focus"]]);
});

test("focusing the view is retried once while VS Code applies the new setting", async () => {
  const { runtime, vscode } = setup();
  let attempts = 0;
  vscode.commands.executeCommand = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("command not found");
  };
  await runtime.showSideBarView();
  assert.equal(attempts, 2);
});

test("the extension registers its commands, serializer, view and settings listener", async (t) => {
  // Uses the real client, so keep it away from the user's real link file and bundled page.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "visualizer-activate-"));
  const { vscode, created } = makeVscode({
    openOnStartup: true,
    linkFile: path.join(scratch, "no-link-here.json"),
    pagePath: path.join(__dirname, "../../src/public/readback-visualizer"),
  });
  const original = Module._load;
  Module._load = function (request, ...rest) {
    return request === "vscode" ? vscode : original.call(this, request, ...rest);
  };
  const extension = require("../../tools/vscode-voice-visualizer/extension.js");
  const context = {
    extensionPath: extensionDir,
    extensionUri: { fsPath: extensionDir },
    subscriptions: [],
  };
  t.after(() => {
    extension.deactivate();
    Module._load = original;
    delete require.cache[require.resolve("../../tools/vscode-voice-visualizer/extension.js")];
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  const api = extension.activate(context);
  assert.deepEqual(
    [...created.commands.keys()].sort(),
    [
      "openwhispr.voiceVisualizer.diagnostics",
      "openwhispr.voiceVisualizer.dockControlPanel",
      "openwhispr.voiceVisualizer.floatControlPanel",
      "openwhispr.voiceVisualizer.open",
      "openwhispr.voiceVisualizer.openControlPanel",
      "openwhispr.voiceVisualizer.openToSide",
      "openwhispr.voiceVisualizer.openVR",
      "openwhispr.voiceVisualizer.reconnect",
      "openwhispr.voiceVisualizer.showSideBarView",
    ].sort()
  );
  assert.ok(created.serializers.has("openwhispr.voiceVisualizer"));
  assert.ok(created.serializers.has("openwhispr.controlPanel"));
  assert.equal(typeof created.uriHandler.handleUri, "function");
  const view = created.viewProviders.get("openwhispr.voiceVisualizer.view");
  assert.deepEqual(view.options, { webviewOptions: { retainContextWhenHidden: true } });
  assert.equal(created.configListeners.length, 1);
  assert.equal(typeof api.diagnostics, "function");

  assert.equal(created.panels.length, 1, "openOnStartup opens the tab");
  assert.equal(created.panels[0].showOptions.preserveFocus, true, "without taking focus");

  const restored = { webview: fakeWebview(), onDidDispose: () => ({ dispose() {} }) };
  await created.serializers.get("openwhispr.voiceVisualizer").deserializeWebviewPanel(restored);
  assert.ok(restored.webview.html.includes("openWhisprVisualizerShim"));

  extension.deactivate();
  assert.equal(created.outputs[0].disposed, true);
  for (const subscription of context.subscriptions) subscription.dispose?.();
});

test("deactivating releases the link client", async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "visualizer-deactivate-"));
  const { vscode } = makeVscode({ linkFile: path.join(scratch, "none.json") });
  const original = Module._load;
  Module._load = function (request, ...rest) {
    return request === "vscode" ? vscode : original.call(this, request, ...rest);
  };
  const extension = require("../../tools/vscode-voice-visualizer/extension.js");
  t.after(() => {
    Module._load = original;
    delete require.cache[require.resolve("../../tools/vscode-voice-visualizer/extension.js")];
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  const context = {
    extensionPath: extensionDir,
    extensionUri: { fsPath: extensionDir },
    subscriptions: [],
  };
  extension.activate(context);
  await context.subscriptions.find((s) => typeof s.dispose === "function").dispose();
  extension.deactivate();
  extension.deactivate();
});

test("the extension manifest declares every command, setting and view it uses", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, "package.json"), "utf8"));
  const declared = manifest.contributes.commands.map((c) => c.command).sort();
  const registered = [
    "openwhispr.voiceVisualizer.diagnostics",
    "openwhispr.voiceVisualizer.dockControlPanel",
    "openwhispr.voiceVisualizer.floatControlPanel",
    "openwhispr.voiceVisualizer.open",
    "openwhispr.voiceVisualizer.openControlPanel",
    "openwhispr.voiceVisualizer.openToSide",
    "openwhispr.voiceVisualizer.openVR",
    "openwhispr.voiceVisualizer.reconnect",
    "openwhispr.voiceVisualizer.showSideBarView",
  ];
  assert.deepEqual(declared, registered);
  const settings = Object.keys(manifest.contributes.configuration.properties).map((key) =>
    key.replace("openwhisprVisualizer.", "")
  );
  assert.deepEqual(settings.sort(), [
    "linkFile",
    "openOnStartup",
    "pagePath",
    "projectRoot",
    "sideBarView",
    "viewColumn",
  ]);
  assert.ok(manifest.activationEvents.includes("onWebviewPanel:openwhispr.voiceVisualizer"));
  assert.ok(manifest.activationEvents.includes("onUri"));
  const [view] = manifest.contributes.views.openwhisprVisualizer;
  assert.equal(view.id, "openwhispr.voiceVisualizer.view");
  assert.equal(view.when, "config.openwhisprVisualizer.sideBarView");
  assert.deepEqual(manifest.extensionKind, ["ui"]);
  assert.ok(
    fs.existsSync(path.join(extensionDir, manifest.contributes.viewsContainers.activitybar[0].icon))
  );
});

test("a tab restored after reload replaces the fresh startup tab without dropping the link", () => {
  const { runtime, created } = setup();
  const fresh = runtime.openPanel({ preserveFocus: true });
  const restored = {
    webview: fakeWebview(),
    onDidDispose: () => ({ dispose() {} }),
  };
  runtime.adoptPanel(restored);
  assert.equal(fresh.disposed, true, "the fresh tab is closed");
  assert.equal(runtime.panel, restored, "the restored tab is the managed one");
  assert.equal(created.panels.length, 1);
  assert.equal(runtime.client.stops, 0, "the client never went idle in between");
  assert.equal(runtime.client.running, true);
});

test("reconnect while no visualizer is open does not restart the client", async () => {
  const { runtime } = setup();
  runtime.openPanel().close();
  await new Promise((resolve) => setImmediate(resolve));
  const starts = runtime.client.starts;
  await runtime.reconnect();
  runtime.configurationChanged({ affectsConfiguration: () => true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runtime.client.running, false);
  assert.equal(runtime.client.starts, starts);
});

test("the page and link-file settings cannot come from a workspace", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, "package.json"), "utf8"));
  const properties = manifest.contributes.configuration.properties;
  assert.equal(properties["openwhisprVisualizer.pagePath"].scope, "application");
  assert.equal(properties["openwhisprVisualizer.linkFile"].scope, "application");
  assert.equal(properties["openwhisprVisualizer.projectRoot"].scope, "application");
});

test("Open VR invokes the local launcher without creating a feed client", async () => {
  let calls = 0, disposed = false, options;
  const { runtime } = setup({ projectRoot: "C:/OpenWhispr", pagePath: "C:/OpenWhispr/src/public/readback-visualizer" }, {
    createOpenVRLauncher(value) { options = value; return { open: async () => { calls++; return { success: true, state: "launch-requested" }; }, dispose: () => { disposed = true; } }; },
  });
  assert.deepEqual(await runtime.openVR(), { success: true, state: "launch-requested" });
  assert.equal(runtime.client, null); assert.equal(calls, 1);
  assert.deepEqual(options.getConfiguration(), { projectRoot: "C:/OpenWhispr", pagePath: "C:/OpenWhispr/src/public/readback-visualizer" });
  runtime.openPanel(); assert.equal(typeof runtime.host.options.openVR, "function");
  await runtime.host.options.openVR(); assert.equal(calls, 2);
  runtime.dispose(); assert.equal(disposed, true);
});

test("Open VR failures return only the fixed safe message", async () => {
  const { runtime, vscode } = setup({}, { createOpenVRLauncher: () => ({ open: async () => { throw new Error("secret bootstrap / private path"); }, dispose() {} }) });
  const messages=[];vscode.window.showErrorMessage=message=>messages.push(message);
  const result = await runtime.openVR();
  assert.equal(result.success,false);assert.equal(messages.length,1);assert.equal(result.error,messages[0]);
  assert.doesNotMatch(JSON.stringify(result),/secret|bootstrap|private/u);runtime.dispose();
});

test("the control panel offers a single tab move in each window and guards multi-selection", () => {
  const { contributes } = require("../../tools/vscode-voice-visualizer/package.json");
  const actions = contributes.menus["editor/title"];
  for (const [name, context] of [["float", "!isAuxiliaryWindow"], ["dock", "isAuxiliaryWindow"]]) {
    const id = "openwhispr.voiceVisualizer." + name + "ControlPanel";
    const button = actions.find(({ command }) => command === id);
    const command = contributes.commands.find(({ command }) => command === id);
    assert.equal(button.when, "activeWebviewPanelId == openwhispr.controlPanel && " + context);
    assert.match(button.group, /^navigation/);
    assert.ok(command.icon);
    assert.match(command.enablement, /!multipleEditorsSelectedInGroup/);
  }
});

test("floating, revealing and docking reuse the exact same control panel", async (t) => {
  const { runtime, vscode, created } = setup();
  t.after(() => runtime.dispose());
  runtime.openControlPanel();
  const tab = runtime.controlPanel;
  const { panel } = tab;
  const group = { viewColumn: 2, activeTab: { input: { viewType: "mainThreadWebview-openwhispr.controlPanel" } } };
  vscode.window.tabGroups = { activeTabGroup: group };
  panel.viewColumn = 2;
  await runtime.moveControlPanel("float");
  group.viewColumn = panel.viewColumn = 3;
  runtime.openControlPanel();
  assert.deepEqual(panel.revealed, [[3, undefined]]);
  group.activeTab.input.viewType = panel.viewType;
  await runtime.moveControlPanel("dock");
  assert.deepEqual(created.executed, [
    ["workbench.action.moveEditorToNewWindow"],
    ["workbench.action.moveEditorToFirstGroup"],
  ]);
  assert.equal(created.panels.length, 1);
  assert.equal(runtime.controlPanel, tab);
});

test("move commands ignore a different editor, stale group or hidden panel", async (t) => {
  const { runtime, vscode, created } = setup();
  t.after(() => runtime.dispose());
  const group = { viewColumn: 1, activeTab: { input: { viewType: "openwhispr.voiceVisualizer" } } };
  vscode.window.tabGroups = { activeTabGroup: group };
  await runtime.moveControlPanel("dock");
  runtime.openControlPanel();
  const { panel } = runtime.controlPanel;
  panel.viewColumn = 1;
  await runtime.moveControlPanel("float");
  group.activeTab.input.viewType = panel.viewType;
  group.viewColumn = 2;
  await runtime.moveControlPanel("dock");
  panel.viewColumn = 2;
  panel.active = false;
  await runtime.moveControlPanel("float");
  panel.active = true;
  panel.visible = false;
  await runtime.moveControlPanel("dock");
  assert.deepEqual(created.executed, []);
});

test("a later docked shortcut reaches the panel immediately during a cold launch", async (t) => {
  const calls = [];
  let finishFirst;
  class Client extends FakeClient {
    readLink() {
      assert.equal(this.linkFile, path.join("private", "control-panel-link.json"));
      return { port: 1234, token: "panel-only" };
    }
    request(link, method, route, { body, timeoutMs }) {
      calls.push({ link, method, route, body, timeoutMs, signal: this.controller.signal });
      if (calls.length === 1) return new Promise((resolve) => { finishFirst = resolve; });
      return Promise.resolve({ success: true });
    }
  }
  const { runtime, created, vscode } = setup({ linkFile: path.join("private", "visualizer-link.json") }, { FeedClient: Client });
  t.after(() => runtime.dispose());
  runtime.openPanel();
  const first = runtime.host.options.openDockedWorkspace("tasks");
  const second = runtime.handleWorkspaceUri({
    scheme: "vscode", authority: "local-openwhispr.openwhispr-voice-visualizer", path: "/workspace/brain",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
  assert.equal(created.panels.length, 2);
  assert.equal(created.panels[1].showOptions, vscode.ViewColumn.Beside);
  assert.equal(created.panels[1].revealed.length, 1);
  assert.equal(runtime.controlPanel.ready, false);
  await second;
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[1].signal.aborted, false);
  finishFirst({ success: true });
  assert.deepEqual(await first, { success: false });
  for (const [i, id] of ["tasks", "brain"].entries()) {
    const { signal: _signal, ...request } = calls[i];
    assert.deepEqual(request, { link: { port: 1234, token: "panel-only" }, method: "POST",
      route: "/v1/control-panel/workspace", body: { id }, timeoutMs: 30000 });
  }
});

test("a rejected navigation or a missing acknowledgement cannot report a dashboard opened", async (t) => {
  let result;
  class Client extends FakeClient {
    readLink() { return {}; }
    async request() { return result; }
  }
  const { runtime } = setup({}, { FeedClient: Client });
  t.after(() => runtime.dispose());
  for (result of [null, { ok: true }, { success: false, error: "refused" }]) {
    await assert.rejects(runtime.openDockedWorkspace("tasks"), /could not open/);
  }
  result = { success: true };
  assert.deepEqual(await runtime.openDockedWorkspace("brain"), result);
});

test("workspace URIs accept only the registered destination and exact dashboard paths", async () => {
  const { runtime, vscode, created } = setup();
  const opened = [];
  runtime.openDockedWorkspace = async (id) => { opened.push(id); };
  const base = { scheme: "vscode", authority: "local-openwhispr.openwhispr-voice-visualizer", path: "/workspace/tasks" };
  for (const change of [
    { scheme: "https" }, { authority: "another.extension" }, { path: "/workspace/usage" },
    { path: "/workspace/tasks/" }, { path: "/workspace/tasks/extra" }, { query: "id=tasks" },
    { fragment: "orchestrator" }, { path: "/workspace/Tasks" }, { path: "/workspace/../tasks" },
  ]) await runtime.handleWorkspaceUri({ ...base, ...change });
  assert.deepEqual(opened, []);
  assert.equal(created.panels.length, 0);
  for (const id of ["tasks", "brain", "orchestrator", "skills-video", "skills-modeling", "skills-engineering"]) {
    await runtime.handleWorkspaceUri({ ...base, path: "/workspace/" + id });
  }
  assert.deepEqual(opened, ["tasks", "brain", "orchestrator", "skills-video", "skills-modeling", "skills-engineering"]);
  let errorMessage;
  vscode.window.showErrorMessage = (message) => { errorMessage = message; };
  runtime.openDockedWorkspace = async () => { throw new Error("private data"); };
  await runtime.handleWorkspaceUri(base);
  assert.match(errorMessage, /could not open/);
  assert.doesNotMatch(errorMessage, /private/);
  runtime.dispose();
});
