const { execFile } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { orchestratorRoot } = require("./relayTarget");

// Small bounded cache shared by the extension, control panel and the visualizer.
// Search terms stay on the pipe and are never retained after the request.
function createMissionReader({ root = orchestratorRoot(), exec = execFile, now = Date.now } = {}) {
  const script = path.join(root, "app", "mission_snapshot.py");
  const bundled = path.join(root, "python", "python.exe");
  const pending = new Map();
  const cache = new Map();
  return async function read({ run = "", search = "", patterns = false } = {}) {
    if (
      typeof run !== "string" ||
      run.length > 180 ||
      !/^[a-zA-Z0-9_.-]*$/.test(run) ||
      run === "." ||
      run === ".." ||
      typeof search !== "string" ||
      search.length > 240
    ) {
      throw new Error("Invalid dashboard request.");
    }
    const key = JSON.stringify({
      run: run || undefined,
      search: search || undefined,
      patterns: patterns === true || undefined,
    });
    const entry = cache.get(key);
    if (entry && now() < entry.until) return entry.value;
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 4) throw new Error("Workspace busy. Try again shortly.");
    const job = new Promise((resolve, reject) => {
      const child = exec(
        existsSync(bundled) ? bundled : "python",
        ["-B", "-X", "utf8", script, "--stdin"],
        {
          cwd: root,
          windowsHide: true,
          timeout: 15000,
          encoding: "utf8",
          maxBuffer: 8 * 1024 * 1024,
        },
        (err, out) => {
          try {
            if (err) throw err;
            const value = JSON.parse(out);
            if (
              !Array.isArray(value.tasks) ||
              !Array.isArray(value.runs) ||
              (run && value.run?.id !== run)
            )
              throw new Error("Scope changed");
            if (!search) {
              if (cache.size >= 3) cache.delete(cache.keys().next().value);
              cache.set(key, { value, until: now() + 7000 });
            }
            resolve(value);
          } catch {
            reject(new Error("The requested workspace snapshot is unavailable."));
          }
        }
      );
      child.stdin.on("error", () => {});
      child.stdin.end(key, "utf8");
    }).finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  };
}
module.exports = { createMissionReader, getMissionSnapshot: createMissionReader() };
