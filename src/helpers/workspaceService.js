const { spawn } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { orchestratorRoot } = require("./relayTarget");

const SERVICE = "orchestrator-unified-workspace";

class WorkspaceService {
  constructor({ root = orchestratorRoot(), pidFile } = {}) {
    this.root = root;
    this.pidFile = pidFile;
    this.child = null;
    this.ready = null;
    this.stopping = false;
  }

  async origin() {
    if (this.stopping) throw new Error("Workspace is shutting down");
    if (!this.ready) this.ready = this.start();
    const state = await this.ready;
    if (!state.owned) {
      try {
        const reply = await fetch(state.origin + "/health", {
          redirect: "error",
          signal: AbortSignal.timeout(1500),
        });
        const health = await reply.json();
        if (health.service !== SERVICE || health.instance_id !== state.instance_id)
          throw new Error();
      } catch {
        this.ready = null;
        throw new Error("The shared workspace closed");
      }
    }
    return state.origin;
  }

  start() {
    const script = path.join(this.root, "app", "workspace_desktop.py");
    const bundled = path.join(this.root, "python", "python.exe");
    const child = spawn(
      existsSync(bundled) ? bundled : "python",
      ["-u", script, "--root", this.root],
      {
        cwd: this.root,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "ignore"],
      }
    );
    this.child = child;
    this.pidFile?.write("workspace", child.pid);
    return new Promise((resolve, reject) => {
      let buffer = "",
        state;
      let failed = false;
      const fail = () => {
        if (failed || state) return;
        failed = true;
        clearTimeout(timeout);
        reject(new Error("Could not connect to the local workspace"));
        child.stdin.end();
        if (child.pid) child.kill();
      };
      const timeout = setTimeout(fail, 20000);
      child.once("error", fail);
      child.stdin.on("error", () => {});
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        if (state || failed) return;
        buffer += chunk;
        if (buffer.length > 4096) return fail();
        if (!buffer.includes("\n")) return;
        try {
          const value = JSON.parse(buffer.trim());
          const url = new URL(value.origin);
          if (
            value.service !== SERVICE ||
            value.version !== 1 ||
            typeof value.owned !== "boolean" ||
            !/^[0-9a-f]{32}$/.test(value.instance_id) ||
            url.protocol !== "http:" ||
            url.hostname !== "127.0.0.1" ||
            !url.port ||
            url.origin !== value.origin ||
            (value.owned && value.pid !== child.pid)
          )
            throw new Error();
          clearTimeout(timeout);
          state = value;
          resolve(value);
        } catch {
          fail();
        }
      });
      child.once("close", () => {
        clearTimeout(timeout);
        if (this.child === child) {
          this.child = null;
          this.pidFile?.clear("workspace");
          if (!state || state.owned) this.ready = null;
        }
        if (!state) reject(new Error("Workspace closed before it was ready"));
      });
    });
  }

  async stop() {
    this.stopping = true;
    this.ready = null;
    const child = this.child;
    if (!child) return;
    await new Promise((resolve) => {
      const timer = setTimeout(() => child.kill(), 3000);
      child.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      child.stdin.end();
    });
  }
}

module.exports = WorkspaceService;
