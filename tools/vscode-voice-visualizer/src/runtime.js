"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FeedClient } = require("./feedClient");
const { FeedState } = require("./feedState");
const { BridgeHost } = require("./bridgeHost");
const { buildWebviewHtml, buildErrorHtml } = require("./webviewHtml");
const { createOpenVRLauncher, OPEN_VR_ERROR } = require("./openVR");
const { ControlPanelTab, CONTROL_PANEL_VIEW_TYPE, isDockedWorkspace } = require("./controlPanelTab");
const manifest = require("../api-manifest.json");

const PANEL_VIEW_TYPE = "openwhispr.voiceVisualizer";
const SIDEBAR_VIEW_ID = "openwhispr.voiceVisualizer.view";
const CONFIG_SECTION = "openwhisprVisualizer";
const PANEL_TITLE = "Voice Visualizer";
const PAGE_FILES = ["index.html", "three.min.js", "JetBrainsMono.woff2"];

// All the extension's behavior, with the `vscode` API passed in so it can be tested with a fake.
class Runtime {
  constructor(vscode, context, deps = {}) {
    this.vscode = vscode;
    this.context = context;
    this.deps = { FeedClient, FeedState, BridgeHost, buildWebviewHtml, buildErrorHtml, createOpenVRLauncher, ...deps };
    this.output = vscode.window.createOutputChannel("OpenWhispr Voice Visualizer");
    this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
    this.statusBar.command = "openwhispr.voiceVisualizer.open";
    this.client = null;
    this.state = null;
    this.host = null;
    this.panel = null;
    this.controlPanel = null;
    this.workspaceNavigation = null;
    this.attachments = new Set();
    this.shimSource = fs.readFileSync(
      path.join(context.extensionPath, "webview", "shim.js"),
      "utf8"
    );
    const write = (level) => (message, meta) =>
      this.output.appendLine(
        `${new Date().toISOString()} ${level} ${message}${meta ? ` ${JSON.stringify(meta)}` : ""}`
      );
    this.logger = { info: write("info"), warn: write("warn"), debug: write("debug") };
    this.vrLauncher = this.deps.createOpenVRLauncher({
      extensionPath: context.extensionPath,
      getConfiguration: () => ({ projectRoot: this.config().get("projectRoot"), pagePath: this.config().get("pagePath") }),
      onError: () => { void this.vscode.window.showErrorMessage?.(OPEN_VR_ERROR); },
    });
  }

  config() {
    return this.vscode.workspace.getConfiguration(CONFIG_SECTION);
  }

  linkFile() {
    return (
      this.config().get("linkFile") ||
      path.join(os.homedir(), ".openwhispr", "visualizer-link.json")
    );
  }

  pageDir() {
    return this.config().get("pagePath") || path.join(this.context.extensionPath, "media", "page");
  }

  columnFor(name) {
    const { ViewColumn } = this.vscode;
    const columns = {
      active: ViewColumn.Active,
      beside: ViewColumn.Beside,
      one: ViewColumn.One,
      two: ViewColumn.Two,
      three: ViewColumn.Three,
    };
    return columns[name] ?? ViewColumn.Active;
  }

  ensureHost() {
    if (this.host) {
      // The client is stopped whenever the last visualizer closes; reopening must restart it.
      this.client.linkFile = this.linkFile();
      void this.client.start();
      return this.host;
    }
    const { FeedClient: Client, FeedState: State, BridgeHost: Host } = this.deps;
    this.client = new Client({
      linkFile: this.linkFile(), logger: this.logger, channels: Object.values(manifest.subscriptions),
    });
    this.state = new State();
    this.host = new Host({
      client: this.client, state: this.state, manifest, logger: this.logger,
      openVR: () => this.openVR(),
      openDockedWorkspace: (id) => this.openDockedWorkspace(id),
      openDashboard: () => {
        this.openControlPanel();
        return { success: true };
      },
    });
    this.client.on("state", () => this.updateStatus());
    void this.client.start();
    return this.host;
  }

  html() {
    try {
      return this.deps.buildWebviewHtml({
        pageDir: this.pageDir(),
        manifest,
        shimSource: this.shimSource,
      });
    } catch (error) {
      this.logger.warn("Voice visualizer page could not be prepared", { error: error.message });
      return this.deps.buildErrorHtml(
        `${error.message} Run "npm run sync-page" in tools/vscode-voice-visualizer, or set ` +
          `${CONFIG_SECTION}.pagePath to the folder that holds the built page.`
      );
    }
  }

  attachWebview(webview) {
    const host = this.ensureHost();
    webview.html = this.html();
    const attachment = host.attach(webview);
    this.attachments.add(attachment);
    this.updateStatus();
    return {
      dispose: () => {
        attachment.dispose();
        this.attachments.delete(attachment);
        this.updateStatus();
        void this.releaseIfIdle();
      },
    };
  }

  async releaseIfIdle() {
    if (this.attachments.size > 0 || !this.client) return;
    await this.client.stop();
    this.state?.reset();
  }

  // --- editor tab ------------------------------------------------------------------------

  openPanel({ column, preserveFocus = false } = {}) {
    const viewColumn = this.columnFor(column || this.config().get("viewColumn"));
    if (this.panel) {
      this.panel.reveal(viewColumn, preserveFocus);
      return this.panel;
    }
    const panel = this.vscode.window.createWebviewPanel(
      PANEL_VIEW_TYPE,
      PANEL_TITLE,
      { viewColumn, preserveFocus },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] }
    );
    this.adoptPanel(panel);
    return panel;
  }

  // Used for new panels and for panels VS Code restores after a window reload. With openOnStartup a
  // fresh tab can exist before VS Code hands back the restored one: keep the restored tab (it is
  // where the user left it) and close the fresh one, after attaching so the client never idles.
  adoptPanel(panel) {
    panel.webview.options = { enableScripts: true, localResourceRoots: [] };
    panel.iconPath = this.vscode.Uri.joinPath(this.context.extensionUri, "media", "icon.svg");
    const attachment = this.attachWebview(panel.webview);
    const previous = this.panel;
    this.panel = panel;
    panel.onDidDispose(() => {
      attachment.dispose();
      if (this.panel === panel) this.panel = null;
    });
    if (previous && previous !== panel) previous.dispose();
  }

  openControlPanel() {
    if (this.controlPanel) {
      // Revealing in the active editor group could pull a floating tab off the other monitor.
      const { panel } = this.controlPanel;
      panel.reveal(panel.viewColumn);
      return;
    }
    const panel = this.vscode.window.createWebviewPanel(
      CONTROL_PANEL_VIEW_TYPE, "OpenWhispr Control Panel", this.vscode.ViewColumn.Beside,
      { enableScripts: true, localResourceRoots: [] }
    );
    this.adoptControlPanel(panel);
  }

  async moveControlPanel(destination) {
    // These VS Code commands act on the current selection. The manifest disables
    // multi-selection. Recheck the active tab here in case focus changed meanwhile.
    const panel = this.controlPanel?.panel;
    const group = this.vscode.window.tabGroups.activeTabGroup;
    const viewType = group.activeTab?.input?.viewType;
    if (!panel?.active || !panel.visible || panel.viewColumn !== group.viewColumn ||
        (viewType !== CONTROL_PANEL_VIEW_TYPE && viewType !== "mainThreadWebview-" + CONTROL_PANEL_VIEW_TYPE))
      return;
    // Restoring the entire auxiliary window would also move unrelated editors.
    const command = destination === "float"
      ? "workbench.action.moveEditorToNewWindow"
      : "workbench.action.moveEditorToFirstGroup";
    try {
      await this.vscode.commands.executeCommand(command);
    } catch {
      void this.vscode.window.showWarningMessage(
        "Could not move the OpenWhispr tab. Drag its title to another monitor or back into the main editor."
      );
    }
  }

  async openDockedWorkspace(id) {
    if (!isDockedWorkspace(id)) throw new Error("Unknown OpenWhispr workspace.");
    this.openControlPanel();
    // A cold Workspace load can take seconds. Send the newest selection immediately. Its
    // request must also survive the frame poll restarting when the webview initially reports ready.
    this.workspaceNavigation?.abort();
    const navigation = new AbortController();
    this.workspaceNavigation = navigation;
    const client = new this.deps.FeedClient({ linkFile: this.controlPanel.linkFile() });
    client.controller = navigation;
    try {
      const result = await client.request(client.readLink(), "POST", "/v1/control-panel/workspace", {
        body: { id }, timeoutMs: 30000,
      });
      if (result?.success !== true) throw new Error("OpenWhispr could not open the workspace.");
      return { success: !navigation.signal.aborted };
    } catch (error) {
      if (navigation.signal.aborted) return { success: false };
      throw error;
    } finally {
      if (this.workspaceNavigation === navigation) this.workspaceNavigation = null;
    }
  }

  async handleWorkspaceUri(uri) {
    const prefix = "/workspace/";
    if (uri.scheme !== "vscode" || uri.authority !== "local-openwhispr.openwhispr-voice-visualizer" ||
        uri.query || uri.fragment || !uri.path?.startsWith(prefix)) return;
    const id = uri.path.slice(prefix.length);
    if (!isDockedWorkspace(id)) return;
    try {
      await this.openDockedWorkspace(id);
    } catch (error) {
      this.logger.warn("Could not open the docked workspace", { id, code: error.code });
      void this.vscode.window.showErrorMessage("OpenWhispr could not open the requested workspace in VS Code.");
    }
  }

  adoptControlPanel(panel) {
    this.controlPanel?.panel.dispose();
    panel.iconPath = this.vscode.Uri.joinPath(this.context.extensionUri, "media", "icon.svg");
    const tab = new ControlPanelTab(panel, this.context.extensionPath, () => this.linkFile(),
      this.deps.FeedClient, this.logger, () => this.vscode.window.state?.focused === true);
    this.controlPanel = tab;
    panel.onDidDispose(() => {
      tab.dispose();
      if (this.controlPanel === tab) this.controlPanel = null;
    });
  }

  // --- side bar view ---------------------------------------------------------------------

  resolveSideBarView(view) {
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    const attachment = this.attachWebview(view.webview);
    view.onDidDispose(() => attachment.dispose());
  }

  async showSideBarView() {
    await this.config().update("sideBarView", true, this.vscode.ConfigurationTarget.Global);
    const focus = () =>
      this.vscode.commands.executeCommand("openwhispr.voiceVisualizer.view.focus");
    try {
      await focus();
    } catch {
      // The view's "when" clause needs a moment to see the new setting.
      await new Promise((resolve) => setTimeout(resolve, 400));
      await focus();
    }
  }

  // --- link control and status -----------------------------------------------------------

  // Nothing to reconnect while no visualizer is open; the next one re-reads the link file anyway.
  async reconnect() {
    if (!this.client || this.attachments.size === 0) return;
    this.client.linkFile = this.linkFile();
    await this.client.stop();
    await this.client.start();
  }

  async openVR() {
    try { return await this.vrLauncher.open(); }
    catch {
      void this.vscode.window.showErrorMessage?.(OPEN_VR_ERROR);
      return { success: false, error: OPEN_VR_ERROR };
    }
  }

  configurationChanged(event) {
    if (event.affectsConfiguration(`${CONFIG_SECTION}.linkFile`)) {
      this.controlPanel?.reconnect();
      void this.reconnect();
    }
  }

  updateStatus() {
    if (this.attachments.size === 0) {
      this.statusBar.hide();
      return;
    }
    const state = this.client?.state ?? "disconnected";
    if (state === "connected") {
      this.statusBar.text = "$(pulse) OpenWhispr";
      this.statusBar.tooltip = "Voice visualizer is connected to OpenWhispr";
    } else if (state === "connecting") {
      this.statusBar.text = "$(sync~spin) OpenWhispr";
      this.statusBar.tooltip = "Connecting to OpenWhispr...";
    } else {
      this.statusBar.text = "$(debug-disconnect) OpenWhispr";
      this.statusBar.tooltip =
        "OpenWhispr is not running, or has not been restarted since the visualizer link was " +
        "added. The visualizer reconnects by itself.";
    }
    this.statusBar.show();
  }

  async diagnostics() {
    const linkFile = this.linkFile();
    const pageDir = this.pageDir();
    const report = {
      link: {
        state: this.client?.state ?? "stopped",
        instance: this.client?.instance ?? null,
        file: linkFile,
        fileExists: fs.existsSync(linkFile),
      },
      page: {
        dir: pageDir,
        files: Object.fromEntries(
          PAGE_FILES.map((name) => [name, fs.existsSync(path.join(pageDir, name))])
        ),
      },
      pages: this.host ? await this.host.diagnostics() : [],
    };
    this.output.appendLine(JSON.stringify(report, null, 2));
    this.output.show(true);
    return report;
  }

  dispose() {
    this.workspaceNavigation?.abort();
    this.controlPanel?.dispose();
    this.vrLauncher.dispose();
    void this.client?.stop();
    this.host?.dispose();
    this.statusBar.dispose();
    this.output.dispose();
  }
}

module.exports = { Runtime, PANEL_VIEW_TYPE, SIDEBAR_VIEW_ID, CONTROL_PANEL_VIEW_TYPE, CONFIG_SECTION };
