"use strict";

const test = require("node:test");
const { execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");

const noDisplay =
  process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

test(
  "the real webview fills a resized pane, pans a desktop frame, fits, and preserves native size",
  {
    skip: noDisplay && "Electron needs a display server",
  },
  async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "openwhispr-panel-webview-"));
    const fixture = path.join(__dirname, "../fixtures/controlPanelWebview.cjs");
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    try {
      await promisify(execFile)(require("electron"), [fixture, "--user-data-dir=" + directory], {
        env,
        windowsHide: true,
        timeout: 20000,
      });
    } finally {
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
);
