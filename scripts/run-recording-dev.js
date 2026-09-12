#!/usr/bin/env node
const { spawn, spawnSync } = require("node:child_process");
const path = require("node:path");
const { finished } = require("node:stream/promises");
const { createRecordingOutput } = require("./recording-output");

async function runRecordingCommand(command, args, options = {}) {
  const output = options.output || process.stdout;
  const errorOutput = options.errorOutput || process.stderr;
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env, NO_COLOR: "1", FORCE_COLOR: "0" },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
    windowsHide: true,
  });
  const stdout = createRecordingOutput();
  const stderr = createRecordingOutput();
  child.stdout.pipe(stdout).pipe(output, { end: false });
  child.stderr.pipe(stderr).pipe(errorOutput, { end: false });

  let stopRequested = false;
  const stop = () => {
    if (stopRequested || !child.pid) return;
    stopRequested = true;
    if (process.platform === "win32") {
      // The PID belongs to this launcher. Include npm's shell and grandchildren.
      const result = spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "pipe",
        windowsHide: true,
      });
      if (result.error || result.status !== 0) {
        errorOutput.write("[recording] Could not confirm that every development process stopped\n");
      }
    } else {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch (error) {
        if (error.code !== "ESRCH") {
          errorOutput.write("[recording] Could not stop the development process group\n");
        }
      }
    }
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const code = await new Promise((resolve) => {
      child.once("error", () => {
        errorOutput.write(
          "[recording] Could not start development command; error details hidden\n"
        );
      });
      child.once("close", (exitCode) => resolve(stopRequested ? 130 : (exitCode ?? 1)));
    });
    await Promise.all([finished(stdout), finished(stderr)]);
    return code;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

async function main() {
  const npmCli = process.env.npm_execpath;
  if (!npmCli) {
    process.stderr.write("Start this mode with: npm.cmd run dev:record\n");
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    "[recording] Filtered terminal output enabled: event names and audio counters only\n" +
      "[recording] Other details hidden. Existing scrollback, app UI and saved logs are unchanged.\n"
  );
  process.exitCode = await runRecordingCommand(process.execPath, [npmCli, "run", "dev"], {
    cwd: path.resolve(__dirname, ".."),
  });
}

if (require.main === module) {
  main().catch(() => {
    process.stderr.write("[recording] Launcher failed; error details hidden\n");
    process.exitCode = 1;
  });
}

module.exports = { runRecordingCommand };
