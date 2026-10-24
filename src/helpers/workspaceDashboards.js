const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MAX_OUTPUT_BYTES = 256 * 1024;
const LAUNCH_TIMEOUT_MS = 25000;
const SERVICES = {
  brain: { script: "start_brain_dashboard.py", name: "orchestrator-brain-dashboard" },
  viewer: { script: "start_coordinator_viewer.py", name: "orchestrator-session-viewer" },
};
const DASHBOARDS = new Map([
  ["brain", { title: "Brain", service: "brain", route: "/" }],
  ["orchestrator", { title: "Orchestrator", service: "viewer", route: "/" }],
  ["usage", { title: "Usage", service: "viewer", route: "/usage", report: "usage_guard.py" }],
  ["tasks", { title: "Tasks", service: "viewer", route: "/tasks" }],
  [
    "contributions",
    {
      title: "Contributions",
      service: "viewer",
      route: "/contributions",
      report: "project_visuals.py",
    },
  ],
  ["experiments", { title: "Experiments", service: "viewer", route: "/experiments" }],
  ["system-map", { title: "System map", service: "viewer", route: "/system-map" }],
]);

class WorkspaceDashboards {
  constructor(options = {}) {
    this.root = options.root || path.join(os.homedir(), "Documents", "Agent-Orchestrator");
    this.execFile = options.execFile || execFile;
    this.existsSync = options.existsSync || fs.existsSync;
    this.openExternal =
      options.openExternal || ((url) => require("electron").shell.openExternal(url));
    this.logger = options.logger || { warn() {} };
    this.openings = new Map();
    this.services = new Map();
  }

  open(id, ...extra) {
    const entry = !extra.length && typeof id === "string" && DASHBOARDS.get(id);
    if (!entry) return Promise.resolve({ success: false, error: "Unknown dashboard." });
    if (this.openings.has(id)) return this.openings.get(id);
    const opening = this.launch(entry)
      .then(() => ({ success: true }))
      .catch((error) => {
        this.logger.warn("Workspace dashboard could not open", { dashboard: id, code: error.code });
        return {
          success: false,
          error: `Could not open ${entry.title}. Check Agent Orchestrator and try again.`,
        };
      })
      .finally(() => this.openings.delete(id));
    this.openings.set(id, opening);
    return opening;
  }

  async launch(entry) {
    if (entry.report) {
      const args =
        entry.report === "usage_guard.py"
          ? ["--root", path.join(this.root, "runtime"), "dashboard"]
          : [];
      await this.run(entry.report, args);
    }
    const origin = await this.service(entry.service);
    await this.openExternal(origin + entry.route);
  }

  service(id) {
    if (this.services.has(id)) return this.services.get(id);
    const entry = SERVICES[id];
    const launching = this.run(entry.script, ["--root", this.root, "--no-open"])
      .then((state) => {
        const match =
          typeof state.origin === "string" &&
          /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(state.origin);
        if (
          state.service !== entry.name ||
          state.version !== 1 ||
          !match ||
          Number(match[1]) > 65535
        ) {
          throw new Error("Invalid dashboard service response");
        }
        return state.origin;
      })
      .finally(() => this.services.delete(id));
    this.services.set(id, launching);
    return launching;
  }

  run(scriptName, args) {
    return new Promise((resolve, reject) => {
      const script = path.join(this.root, "app", scriptName);
      if (!this.existsSync(script)) {
        reject(new Error("Dashboard installation is unavailable"));
        return;
      }
      const bundledPython = path.join(this.root, "python", "python.exe");
      const python = this.existsSync(bundledPython) ? bundledPython : "python";
      this.execFile(
        python,
        [script, ...args],
        {
          cwd: this.root,
          windowsHide: true,
          shell: false,
          encoding: "utf8",
          timeout: LAUNCH_TIMEOUT_MS,
          maxBuffer: MAX_OUTPUT_BYTES,
        },
        (error, stdout) => {
          if (error) return reject(error);
          try {
            if (
              typeof stdout !== "string" ||
              Buffer.byteLength(stdout, "utf8") > MAX_OUTPUT_BYTES
            ) {
              throw new Error("Dashboard response exceeds its limit");
            }
            const state = JSON.parse(stdout);
            if (
              !state ||
              typeof state !== "object" ||
              Array.isArray(state) ||
              state.status === "error"
            ) {
              throw new Error("Invalid dashboard response");
            }
            resolve(state);
          } catch (failure) {
            reject(failure);
          }
        }
      );
    });
  }
}

module.exports = WorkspaceDashboards;
