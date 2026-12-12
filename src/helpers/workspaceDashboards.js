const os = require("node:os");
const path = require("node:path");
const WorkspaceService = require("./workspaceService");
const { controlPanelContentSize } = require("./controlPanelContentSize");

const routes = new Map(
  Object.entries({
    orchestrator: "/",
    brain: "/memory",
    tasks: "/tasks",
    usage: "/usage",
    contributions: "/contributions",
    experiments: "/experiments",
    "system-map": "/system-map",
    skills: "/skills",
    jev: "/jev",
    "team-mix": "/#team-mix",
  })
);
const hostEvents = ["show", "hide", "minimize", "restore"];
const dockedPages = new Set(["tasks", "brain", "orchestrator"]);

function isWorkspacePage(url, origin) {
  try {
    const page = new URL(url);
    return page.protocol === "http:" && page.origin === origin && !page.username && !page.password;
  } catch {
    return false;
  }
}

function matchesSelection(contents, selection, origin) {
  const url = contents.getURL();
  return isWorkspacePage(url, origin) && new URL(url).pathname === routes.get(selection.id);
}

class WorkspaceDashboards {
  constructor({
    windowManager,
    service,
    createView,
    createHiddenHost,
    openPath,
    logger = {},
  } = {}) {
    this.manager = windowManager;
    this.openPath = openPath || ((file) => require("electron").shell.openPath(file));
    this.service = service || new WorkspaceService({ pidFile: require("./sidecarPidFile") });
    this.createView =
      createView ||
      (() => {
        const { WebContentsView } = require("electron");
        return new WebContentsView({
          webPreferences: {
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            webSecurity: true,
            backgroundThrottling: false,
            partition: "openwhispr-workspace",
            navigateOnDragDrop: false,
          },
        });
      });
    this.createHiddenHost =
      createHiddenHost ||
      ((options) => {
        const { BaseWindow } = require("electron");
        return new BaseWindow(options);
      });
    this.hiddenHost = null;
    this.updateViewHost = this.updateViewHost.bind(this);
    this.logger = logger;
    this.generation = 0;
    this.pending = null;
    this.dockedView = null;
    this.dockRevision = 0;
    this.documentReady = false;
  }

  takeSelection() {
    const id = this.pending;
    // A cold renderer can remount before it applies the result of its first pull.
    // Keep a docked selection available until the requested page has loaded.
    if (this.dockedSelection) this.dockedSelection.requestedByRenderer = true;
    else this.pending = null;
    return id;
  }

  finishSelection(selection, error) {
    if (!selection || selection !== this.dockedSelection) return;
    clearTimeout(selection.timer);
    this.dockedSelection = null;
    this.pending = null;
    selection.resolve(error ? { success: false, error } : { success: true });
  }

  async notifyPanel(show) {
    await this.manager.createControlPanelWindow({ show });
    const win = this.manager.controlPanelWindow;
    if (this.pending && win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send("workspace-selected");
    }
  }

  openDocked(id) {
    if (!dockedPages.has(id)) return { success: false, error: "Unknown docked dashboard." };
    this.finishSelection(this.dockedSelection, "A newer dashboard was selected.");
    this.pending = id;
    return new Promise((resolve) => {
      const selection = { id, resolve, requestedByRenderer: false };
      this.dockedSelection = selection;
      selection.timer = setTimeout(() => {
        this.finishSelection(selection, "The selected dashboard did not finish opening.");
      }, 25000);
      selection.timer.unref?.();
      void this.notifyPanel(false).catch(() => {
        this.finishSelection(selection, "OpenWhispr could not open the docked control panel.");
      });
    });
  }

  async open(id, ...extra) {
    if (extra.length) return { success: false };
    try {
      if (id === "boise-drone-map") {
        const launcher = path.join(
          os.homedir(),
          "Boise",
          "Drone Leads",
          "Start Boise Drone Leads.cmd"
        );
        const error = await this.openPath(launcher);
        return error
          ? {
              success: false,
              error: "Could not open Start Boise Drone Leads.cmd in the Boise/Drone Leads folder.",
            }
          : { success: true, message: "Launched the Boise Drone Leads Command Center." };
      }
      if (!routes.has(id)) return { success: false };
      this.finishSelection(this.dockedSelection, "A newer dashboard was selected.");
      this.pending = id;
      await this.notifyPanel(true);
      return { success: true };
    } catch {
      return { success: false };
    }
  }

  updateViewHost() {
    const { owner, view } = this;
    if (!owner || !view || owner.isDestroyed()) return;
    if (this.hiddenHost?.isDestroyed()) this.hiddenHost = null;
    if (process.platform === "win32" && (!owner.isVisible() || owner.isMinimized())) {
      const [width, height] = controlPanelContentSize(owner);
      if (!this.hiddenHost) {
        // A child loaded or reloaded after its Windows host has been hidden can
        // stop producing frames. A never-shown BaseWindow has no extra renderer.
        this.hiddenHost = this.createHiddenHost({
          width,
          height,
          show: false,
          frame: false,
          focusable: false,
          skipTaskbar: true,
        });
        if (owner.contentView.children.includes(view)) owner.contentView.removeChildView(view);
        this.hiddenHost.contentView.addChildView(view);
      } else if (width > 0 && height > 0) {
        this.hiddenHost.setContentSize?.(width, height);
      }
    } else {
      if (this.hiddenHost) {
        this.hiddenHost.contentView.removeChildView(view);
        this.hiddenHost.destroy();
        owner.contentView.addChildView(view);
        this.hiddenHost = null;
      } else if (!owner.contentView.children.includes(view)) {
        owner.contentView.addChildView(view);
      }
    }
  }

  detach() {
    this.generation++;
    this.loading = null;
    this.dockedView = null;
    this.documentReady = false;
    if (!this.view) return;
    const host = this.hiddenHost || this.owner;
    if (host && !host.isDestroyed()) host.contentView.removeChildView(this.view);
    if (this.owner && !this.owner.isDestroyed()) {
      for (const event of hostEvents) {
        this.owner.removeListener(event, this.updateViewHost);
      }
    }
    if (this.hiddenHost && !this.hiddenHost.isDestroyed()) this.hiddenHost.destroy();
    this.hiddenHost = null;
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close();
    if (this.ownerContents && !this.ownerContents.isDestroyed()) {
      this.ownerContents.removeListener("destroyed", this.onDestroyed);
      this.ownerContents.removeListener("render-process-gone", this.onDestroyed);
    }
    this.view = this.owner = this.page = this.ownerContents = null;
  }

  getDockedView(owner) {
    const view = this.view;
    if (!view || this.owner !== owner || owner.isDestroyed()) return null;
    const contents = view.webContents;
    if (
      this.manager.controlPanelWindow !== owner ||
      !this.documentReady ||
      contents.isDestroyed() ||
      contents.isCrashed() ||
      contents.isLoadingMainFrame() ||
      !view.getVisible() ||
      this.hiddenHost?.isDestroyed() ||
      !(this.hiddenHost || owner).contentView.children.includes(view) ||
      contents.mainFrame.origin !== this.origin ||
      !isWorkspacePage(contents.getURL(), this.origin)
    ) {
      this.dockedView = null;
      return null;
    }
    const bounds = view.getBounds();
    if (bounds.width < 1 || bounds.height < 1) {
      this.dockedView = null;
      return null;
    }
    const zoom = contents.getZoomFactor();
    const prior = this.dockedView;
    if (
      prior &&
      prior.zoom === zoom &&
      prior.bounds.x === bounds.x &&
      prior.bounds.y === bounds.y &&
      prior.bounds.width === bounds.width &&
      prior.bounds.height === bounds.height
    )
      return prior;
    this.dockedView = { contents, bounds, zoom, documentId: ++this.dockRevision };
    return this.dockedView;
  }

  async sync(owner, request) {
    if (request === null) {
      this.detach();
      return true;
    }
    if (
      !owner ||
      owner.isDestroyed() ||
      owner.webContents.isDestroyed() ||
      !request ||
      !routes.has(request.id) ||
      !Array.isArray(request.bounds) ||
      request.bounds.length !== 4 ||
      !request.bounds.every(Number.isFinite)
    )
      return false;
    const selection =
      this.dockedSelection?.requestedByRenderer && this.dockedSelection.id === request.id
        ? this.dockedSelection
        : null;
    const [x, y, width, height] = request.bounds.map((value) =>
      Math.round(value * owner.webContents.getZoomFactor())
    );
    const [maxW, maxH] = controlPanelContentSize(owner);
    const left = Math.max(0, x),
      top = Math.max(0, y);
    const bounds = {
      x: left,
      y: top,
      width: Math.min(maxW, x + width) - left,
      height: Math.min(maxH, y + height) - top,
    };
    if (this.owner !== owner) this.detach();
    let generation = ++this.generation;
    const empty = bounds.width < 1 || bounds.height < 1;
    if (empty || request.hidden || request.id !== this.page) {
      this.dockedView = null;
      this.view?.setVisible(false);
    }
    if (empty) return true;
    try {
      const origin = await this.service.origin();
      if (generation !== this.generation || owner.isDestroyed() || owner.webContents.isDestroyed())
        return true;
      // A restarted service can reuse the port with a different page token.
      if (
        !this.view ||
        this.view.webContents.isDestroyed() ||
        this.origin !== origin ||
        this.instanceId !== this.service.instanceId
      ) {
        if (this.view) {
          this.detach();
          generation = this.generation;
        }
        this.origin = origin;
        this.instanceId = this.service.instanceId;
        this.owner = owner;
        const view = this.createView();
        this.view = view;
        this.onDestroyed = () => this.detach();
        this.ownerContents = owner.webContents;
        this.ownerContents.once("destroyed", this.onDestroyed);
        this.ownerContents.once("render-process-gone", this.onDestroyed);
        const wc = view.webContents;
        let committed = false;
        // The workspace can navigate or reload inside the child without a new
        // renderer layout request. A previously displayed frame then expires.
        wc.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
          if (this.view !== view || !isMainFrame) return;
          this.dockedView = null;
          if (!isSameDocument) this.documentReady = false;
        });
        wc.on("did-navigate", (_event, _url, status) => {
          if (this.view !== view) return;
          this.dockedView = null;
          committed = status >= 200 && status < 400;
          if (!committed) this.page = null;
          this.documentReady = committed;
        });
        // A policy-blocked navigation stops without committing another
        // document. Resume the current page once that navigation settles.
        wc.on("did-stop-loading", () => {
          if (this.view === view) this.documentReady = committed;
        });
        const invalidatePage = () => {
          if (this.view === view) {
            committed = false;
            this.page = null;
            this.dockedView = null;
            this.documentReady = false;
          }
        };
        wc.on("did-fail-load", (_event, code, _message, _url, mainFrame) => {
          if (mainFrame && code !== -3) invalidatePage();
        });
        wc.on("render-process-gone", invalidatePage);
        // The hidden native child needs its renderer compositor awake after
        // each page load, including reloads initiated inside the dashboard.
        wc.on("did-finish-load", () => {
          wc.backgroundThrottling = false;
        });
        const applyTheme = () => {
          if (!wc.isDestroyed())
            wc.executeJavaScript(
              "document.documentElement.dataset.workspaceTheme = " +
                JSON.stringify(this.theme) +
                '; document.documentElement.dataset.workspaceEmbed = "1";'
            ).catch(() => {});
        };
        wc.on("dom-ready", applyTheme);
        this.applyTheme = applyTheme;
        this.theme = null;
        for (const event of ["will-navigate", "will-redirect"]) {
          wc.on(event, (e, url) => {
            if (!isWorkspacePage(url, origin)) e.preventDefault();
          });
        }
        wc.setWindowOpenHandler(() => ({ action: "deny" }));
        wc.session.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
        wc.session.setPermissionCheckHandler(() => false);
        if (process.platform === "win32") {
          for (const event of hostEvents) {
            owner.on(event, this.updateViewHost);
          }
        }
        this.updateViewHost();
      } else if (this.hiddenHost?.isDestroyed()) this.updateViewHost();
      const theme = request.theme === "dark" ? "dark" : "light";
      if (this.theme !== theme) {
        this.theme = theme;
        this.applyTheme();
      }
      if (this.hiddenHost && !this.hiddenHost.isDestroyed() && maxW > 0 && maxH > 0) {
        this.hiddenHost.setContentSize?.(maxW, maxH);
      }
      this.view.setBounds(bounds);
      this.view.setVisible(!request.hidden);
      const contents = this.view.webContents;
      if (
        this.page !== request.id ||
        (selection && !this.loading && !matchesSelection(contents, selection, origin))
      ) {
        this.page = request.id;
        this.loading = contents.loadURL(origin + routes.get(request.id));
      }
      // A resize supersedes the previous sync, but still depends on its navigation.
      if (this.loading) {
        await this.loading;
        if (generation !== this.generation) return true;
        this.loading = null;
        if (!this.documentReady) throw new Error("Workspace page did not load");
      }
      if (selection && !request.hidden) {
        const layer = this.getDockedView(owner);
        if (layer && matchesSelection(layer.contents, selection, origin)) {
          this.finishSelection(selection);
        }
      }
      return true;
    } catch (error) {
      if (generation !== this.generation) return true;
      this.finishSelection(selection, "OpenWhispr could not load the selected dashboard.");
      this.detach();
      this.logger.warn?.("Workspace view could not open", { code: error.code });
      return false;
    }
  }

  stop() {
    this.finishSelection(this.dockedSelection, "OpenWhispr is shutting down.");
    this.detach();
    return this.service.stop();
  }
}
module.exports = WorkspaceDashboards;
