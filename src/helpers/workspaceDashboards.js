const WorkspaceService = require("./workspaceService");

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

class WorkspaceDashboards {
  constructor({ windowManager, service, createView, logger = {} } = {}) {
    this.manager = windowManager;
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
            partition: "openwhispr-workspace",
            navigateOnDragDrop: false,
          },
        });
      });
    this.logger = logger;
    this.generation = 0;
    this.pending = null;
  }

  takeSelection() {
    const id = this.pending;
    this.pending = null;
    return id;
  }

  async open(id, ...extra) {
    if (extra.length || !routes.has(id)) return { success: false };
    try {
      this.pending = id;
      await this.manager.createControlPanelWindow();
      this.manager.controlPanelWindow.webContents.send("workspace-selected");
      return { success: true };
    } catch {
      return { success: false };
    }
  }

  detach() {
    this.generation++;
    if (!this.view) return;
    if (!this.owner.isDestroyed()) this.owner.contentView.removeChildView(this.view);
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close();
    this.ownerContents.removeListener("destroyed", this.onDestroyed);
    this.ownerContents.removeListener("render-process-gone", this.onDestroyed);
    this.view = this.owner = this.page = this.ownerContents = null;
  }

  async sync(owner, request) {
    if (request === null) {
      this.detach();
      return true;
    }
    if (
      !request ||
      !routes.has(request.id) ||
      !Array.isArray(request.bounds) ||
      request.bounds.length !== 4 ||
      !request.bounds.every(Number.isFinite)
    )
      return false;
    const [x, y, width, height] = request.bounds.map((value) =>
      Math.round(value * owner.webContents.getZoomFactor())
    );
    const [maxW, maxH] = owner.getContentSize();
    const left = Math.max(0, x),
      top = Math.max(0, y);
    const bounds = {
      x: left,
      y: top,
      width: Math.min(maxW, x + width) - left,
      height: Math.min(maxH, y + height) - top,
    };
    if (bounds.width < 1 || bounds.height < 1) {
      this.generation++;
      this.view?.setVisible(false);
      return true;
    }
    if (this.owner !== owner) this.detach();
    const generation = ++this.generation;
    try {
      const origin = await this.service.origin();
      if (generation !== this.generation || owner.isDestroyed()) return true;
      if (!this.view || this.origin !== origin) {
        if (this.view) this.detach();
        this.origin = origin;
        this.owner = owner;
        const view = this.createView();
        this.view = view;
        this.onDestroyed = () => this.detach();
        this.ownerContents = owner.webContents;
        this.ownerContents.once("destroyed", this.onDestroyed);
        this.ownerContents.once("render-process-gone", this.onDestroyed);
        const wc = view.webContents;
        const applyTheme = () => {
          if (!wc.isDestroyed())
            wc.executeJavaScript(
              "document.documentElement.dataset.workspaceTheme = " + JSON.stringify(this.theme)
            ).catch(() => {});
        };
        wc.on("dom-ready", applyTheme);
        this.applyTheme = applyTheme;
        this.theme = null;
        const permitted = (url) => {
          try {
            return new URL(url).origin === origin;
          } catch {
            return false;
          }
        };
        for (const event of ["will-navigate", "will-redirect"]) {
          wc.on(event, (e, url) => {
            if (!permitted(url)) e.preventDefault();
          });
        }
        wc.setWindowOpenHandler(() => ({ action: "deny" }));
        wc.session.setPermissionRequestHandler((_wc, _permission, respond) => respond(false));
        wc.session.setPermissionCheckHandler(() => false);
        owner.contentView.addChildView(view);
      }
      const theme = request.theme === "dark" ? "dark" : "light";
      if (this.theme !== theme) {
        this.theme = theme;
        this.applyTheme();
      }
      this.view.setBounds(bounds);
      this.view.setVisible(!request.hidden);
      if (this.page !== request.id) {
        this.page = request.id;
        await this.view.webContents.loadURL(origin + routes.get(request.id));
      }
      return true;
    } catch (error) {
      if (generation !== this.generation) return true;
      this.detach();
      this.logger.warn?.("Workspace view could not open", { code: error.code });
      return false;
    }
  }

  stop() {
    this.detach();
    return this.service.stop();
  }
}
module.exports = WorkspaceDashboards;
