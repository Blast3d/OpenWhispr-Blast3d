"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const OPEN_VR_ERROR = "VR could not open. Check the OpenWhispr project root and installed Node.js, then try Open VR again.";

function resolveLaunch({ projectRoot, pagePath, extensionPath, home = os.homedir(), env = process.env, files = fs, platform = process.platform } = {}) {
  if (platform !== "win32") throw new Error(OPEN_VR_ERROR);
  let candidate = projectRoot;
  if (!candidate && pagePath && path.isAbsolute(pagePath)) {
    const page = path.resolve(pagePath);
    if (path.basename(page) === "readback-visualizer" && path.basename(path.dirname(page)) === "public" && path.basename(path.dirname(path.dirname(page))) === "src") {
      candidate = path.resolve(page, "../../..");
    }
  }
  if (!candidate && extensionPath) {
    const development = path.resolve(extensionPath, "../..");
    if (files.existsSync(path.join(development, "tools", "vr-visualizer", "run.cjs"))) candidate = development;
  }
  candidate ||= path.join(home, "openwhispr");
  try {
    if (typeof candidate !== "string" || !path.isAbsolute(candidate)) throw new Error();
    const root = files.realpathSync(candidate);
    const packageFile = path.join(root, "package.json");
    if (!files.statSync(packageFile).isFile() || files.statSync(packageFile).size > 65536 || JSON.parse(files.readFileSync(packageFile, "utf8")).name !== "open-whispr") throw new Error();
    const script = path.join(root, "tools", "vr-visualizer", "run.cjs");
    if (!files.statSync(script).isFile() || files.realpathSync(script).toLowerCase() !== script.toLowerCase()) throw new Error();
    const node = path.join(env.ProgramFiles || "C:\\Program Files", "nodejs", "node.exe");
    if (!files.statSync(node).isFile()) throw new Error();
    return { root, script, node };
  } catch { throw new Error(OPEN_VR_ERROR); }
}

function createOpenVRLauncher(options = {}) {
  const run = options.spawn || spawn, now = options.now || Date.now;
  let opening = null, previous = null, requestedAt = -Infinity, disposed = false;
  function open() {
    if (disposed) return Promise.reject(new Error(OPEN_VR_ERROR));
    if (opening) return opening;
    if (previous && now() - requestedAt >= 0 && now() - requestedAt < 2000) return Promise.resolve(previous);
    opening = new Promise((resolve, reject) => {
      let configuration;
      try { configuration = resolveLaunch({ ...options, ...options.getConfiguration?.() }); }
      catch { reject(new Error(OPEN_VR_ERROR)); return; }
      let child, spawned = false;
      const notify = () => { if (!disposed) { try { options.onError?.(OPEN_VR_ERROR); } catch {} } };
      try {
        child = run(configuration.node, [configuration.script, "--edge"], {
          cwd: configuration.root, windowsHide: true, shell: false, detached: true, stdio: "ignore",
        });
        child.once("error", () => { previous = null; if (!spawned) reject(new Error(OPEN_VR_ERROR)); else notify(); });
        child.once("spawn", () => {
          spawned = true; child.unref(); requestedAt = now();
          previous = { success: true, state: "launch-requested" }; resolve(previous);
        });
        child.once("exit", code => { if (code !== 0 && code !== null) { previous = null; if (spawned) notify(); else reject(new Error(OPEN_VR_ERROR)); } });
      } catch { reject(new Error(OPEN_VR_ERROR)); }
    }).finally(() => { opening = null; });
    return opening;
  }
  // The launched VR host belongs to the user and continues across extension reloads.
  return { open, dispose() { disposed = true; } };
}

module.exports = { createOpenVRLauncher, resolveLaunch, OPEN_VR_ERROR };
