"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFile, execFileSync } = require("node:child_process");
const { openEdge } = require("./open-edge.cjs");
const { createEdgeLaunchRegistry } = require("./edge-launch-registry.cjs");

function writePrivateLaunch(
  info,
  outputRoot = path.resolve(__dirname, "../../output/vr-visualizer")
) {
  if (!info || typeof info.instance !== "string" || !/^[a-f0-9]{32}$/.test(info.instance))
    throw new Error("Invalid VR host instance.");
  const directory = path.join(outputRoot, info.instance);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (process.platform === "win32") {
    const identity = [process.env.USERDOMAIN, process.env.USERNAME].filter(Boolean).join("\\");
    if (!identity) throw new Error("Could not identify the launch-file owner.");
    execFileSync("icacls.exe", [directory, "/inheritance:r", "/grant:r", `${identity}:(OI)(CI)F`], {
      windowsHide: true,
      stdio: "ignore",
    });
  }
  const file = path.join(directory, "launch.json");
  fs.writeFileSync(file, JSON.stringify(info, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  return file;
}

async function main(args = process.argv.slice(2)) {
  const allowed = new Set(["--no-build", "--quiet", "--open", "--edge"]);
  if (args.some((arg) => !allowed.has(arg))) throw new Error("Use --no-build, --quiet, --open or --edge.");
  if (args.includes("--edge") && args.includes("--open")) throw new Error("Choose either --edge or --open.");
  const registry = args.includes("--edge") ? createEdgeLaunchRegistry() : null;
  let release = registry ? await registry.acquire() : null;
  let host = null, info = null, stopPromise = null, rawStop = null;
  const stopOwnedHost = () => {
    if (!stopPromise) stopPromise = (async () => {
      try { if (rawStop) await rawStop(); }
      finally { if (registry && info) await registry.clear(info.instance, { lockHeld: !!release }); }
    })();
    return stopPromise;
  };
  try {
    if (!args.includes("--no-build")) {
      require("../../examples/readback-avatar/build-vr.cjs").buildVR();
      if (process.platform === "win32") require("./build-recorder.cjs").ensureRecorderBuilt();
    }
    release?.assertOwned?.();
    const runtimeHash = registry?.fingerprint();
    const previous = registry ? await registry.findReusable(runtimeHash) : null;
    release?.assertOwned?.();
    if (previous) {
      if (registry.fingerprint() !== runtimeHash) throw new Error("VR runtime changed during launch.");
      await openEdge(previous.url);
      process.stdout.write(`Reopened the existing OpenWhispr VR host on 127.0.0.1:${previous.port}\n`);
      return { host: null, reused: true, launchFile: path.resolve(__dirname, "../../output/vr-visualizer", previous.instance, "launch.json") };
    }
    host = require("./host.cjs").createHost({
      onDiagnostic: (record) => process.stdout.write(`VR bridge: ${JSON.stringify(record)}\n`),
    });
    rawStop = host.stop.bind(host); host.stop = stopOwnedHost;
    info = await host.start();
    release?.assertOwned?.();
    if (registry && registry.fingerprint() !== runtimeHash) throw new Error("VR runtime changed during startup.");
    const launchFile = writePrivateLaunch(info);
    if (registry) registry.register(info, runtimeHash);
    process.stdout.write(
      `OpenWhispr VR host ready on 127.0.0.1:${info.port}\nPrivate launch information: ${launchFile}\n`
    );
    if (!args.includes("--quiet") && !args.includes("--edge"))
      process.stdout.write(`Open this link in Chrome or Edge within five minutes:\n${info.url}\n`);
    if (args.includes("--edge")) await openEdge(info.url);
    if (args.includes("--open")) {
      if (process.platform !== "win32")
        throw new Error(
          "Automatic browser launch is supported only on Windows; open the private launch link manually."
        );
      execFile(
        "rundll32.exe",
        ["url.dll,FileProtocolHandler", info.url],
        { windowsHide: true },
        () => {}
      );
    }
    const stop = async () => {
      await stopOwnedHost();
      process.exitCode = 0;
    };
    const signalStop = () => { void stop().catch(() => { process.exitCode = 1; }); };
    process.once("SIGINT", signalStop);
    process.once("SIGTERM", signalStop);
    return { host, launchFile, stop, reused: false };
  } catch (error) {
    await stopOwnedHost();
    throw error;
  } finally { if (release) { release(); release = null; } }
}

if (require.main === module)
  void main().catch(() => {
    process.stderr.write(
      "OpenWhispr VR could not start. Build the VR page and check the local launch directory.\n"
    );
    process.exitCode = 1;
  });
module.exports = { main, writePrivateLaunch };
