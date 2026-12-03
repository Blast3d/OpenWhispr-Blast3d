"use strict";

const test = require("node:test");
const { execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");

const noDisplay =
  process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
const checkMinimized =
  process.platform === "win32" && process.env.OPENWHISPR_TEST_MINIMIZED_WINDOW === "1";
const checkClose =
  process.platform === "win32" && process.env.OPENWHISPR_TEST_CLOSE_TO_TRAY === "1";

test(
  checkClose
    ? "closing the desktop panel keeps changed parent and Workspace pixels and input live"
    : checkMinimized
      ? "a hidden and then minimized native Workspace paints and receives docked input"
      : "the hidden control panel reflows to the editor and its native Workspace paints and receives input",
  {
    skip: noDisplay && "Electron needs a display server",
  },
  async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "openwhispr-workspace-render-"));
    const fixture = path.join(__dirname, "../fixtures/workspaceControlPanelRendering.cjs");
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    try {
      await promisify(execFile)(require("electron"), [fixture, "--user-data-dir=" + directory], {
        env,
        windowsHide: !checkClose,
        timeout: 20000,
      });
    } finally {
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
);
