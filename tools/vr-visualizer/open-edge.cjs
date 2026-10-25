"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const fail = (code, message) => Object.assign(new Error(message), { code });

function validateLaunchURL(value) {
  let url;
  try { if (typeof value !== "string" || value.length > 2048) throw Error(); url = new URL(value); }
  catch { throw fail("invalid_edge_url", "The VR launch URL is invalid."); }
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port ||
      Number(url.port) < 1 || Number(url.port) > 65535 || url.pathname !== "/" || url.search ||
      url.username || url.password || !/^#bootstrap=[A-Za-z0-9_-]{43}$/u.test(url.hash) || value !== url.href)
    throw fail("invalid_edge_url", "The VR launch URL is invalid.");
  return url.href;
}

async function openEdge(value, options = {}) {
  const url = validateLaunchURL(value), platform = options.platform ?? process.platform;
  if (platform !== "win32") throw fail("edge_platform_unavailable", "External Edge launch is available on Windows.");
  const env = options.env ?? process.env;
  const candidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    ...[env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean)
      .map(directory => path.win32.join(directory, "Microsoft", "Edge", "Application", "msedge.exe")),
  ];
  const isFile = options.isFile ?? (file => { try { return fs.statSync(file).isFile(); } catch { return false; } });
  const binary = [...new Set(candidates)].find(isFile);
  if (!binary) throw fail("edge_not_found", "Microsoft Edge was not found in the supported Windows install locations.");
  const launch = options.execFile ?? execFile;
  return new Promise((resolve, reject) => {
    const failed = () => reject(fail("edge_launch_failed", "Microsoft Edge could not be opened."));
    try {
      const child = launch(binary, ["--new-window", url], { windowsHide: true }, error => {
        if (error) failed(); else resolve({ success: true });
      });
      child.once("error", failed);
      child.once("spawn", () => resolve({ success: true }));
    } catch { failed(); }
  });
}

module.exports = { openEdge, validateLaunchURL };
