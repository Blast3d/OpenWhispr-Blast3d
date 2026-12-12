"use strict";

const vscode = require("vscode");
const { Runtime, PANEL_VIEW_TYPE, SIDEBAR_VIEW_ID, CONTROL_PANEL_VIEW_TYPE } = require("./src/runtime");

let runtime;

function activate(context) {
  runtime = new Runtime(vscode, context);
  context.subscriptions.push(
    { dispose: () => runtime?.dispose() },
    vscode.window.registerUriHandler({ handleUri: (uri) => runtime.handleWorkspaceUri(uri) }),
    vscode.commands.registerCommand("openwhispr.voiceVisualizer.openControlPanel", () => {
      runtime.openControlPanel();
    }),
    vscode.commands.registerCommand("openwhispr.voiceVisualizer.floatControlPanel", () =>
      runtime.moveControlPanel("float")
    ),
    vscode.commands.registerCommand("openwhispr.voiceVisualizer.dockControlPanel", () =>
      runtime.moveControlPanel("dock")
    ),
    vscode.commands.registerCommand("openwhispr.voiceVisualizer.open", () => runtime.openPanel()),
    vscode.commands.registerCommand("openwhispr.voiceVisualizer.openVR", () => runtime.openVR()),
    vscode.commands.registerCommand("openwhispr.voiceVisualizer.openToSide", () =>
      runtime.openPanel({ column: "beside" })
    ),
    vscode.commands.registerCommand("openwhispr.voiceVisualizer.showSideBarView", () =>
      runtime.showSideBarView()
    ),
    vscode.commands.registerCommand("openwhispr.voiceVisualizer.reconnect", () =>
      runtime.reconnect()
    ),
    vscode.commands.registerCommand("openwhispr.voiceVisualizer.diagnostics", () =>
      runtime.diagnostics()
    ),
    vscode.window.registerWebviewPanelSerializer(PANEL_VIEW_TYPE, {
      deserializeWebviewPanel: async (panel) => runtime.adoptPanel(panel),
    }),
    vscode.window.registerWebviewPanelSerializer(CONTROL_PANEL_VIEW_TYPE, {
      deserializeWebviewPanel: async (panel) => runtime.adoptControlPanel(panel),
    }),
    vscode.window.registerWebviewViewProvider(
      SIDEBAR_VIEW_ID,
      { resolveWebviewView: (view) => runtime.resolveSideBarView(view) },
      { webviewOptions: { retainContextWhenHidden: true } }
    ),
    vscode.workspace.onDidChangeConfiguration((event) => runtime.configurationChanged(event))
  );
  if (runtime.config().get("openOnStartup")) runtime.openPanel({ preserveFocus: true });
  return { diagnostics: () => runtime.diagnostics() };
}

function deactivate() {
  runtime?.dispose();
  runtime = undefined;
}

module.exports = { activate, deactivate };
