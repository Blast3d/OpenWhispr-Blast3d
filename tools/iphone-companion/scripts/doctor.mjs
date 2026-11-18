import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));
let failed = false;
console.log(`Platform: ${process.platform}; Node: ${process.version}`);
if (Number(process.versions.node.split(".")[0]) < 24) {
  failed = true;
  console.error("Node 24 or newer is required by this workspace.");
}
for (const name of ["@capacitor/core", "@capacitor/cli", "@capacitor/ios", "vite", "typescript"]) {
  try {
    const pkg = JSON.parse(readFileSync(require.resolve(`${name}/package.json`), "utf8"));
    console.log(`${name}: ${pkg.version}`);
  } catch {
    failed = true;
    console.error(`${name}: missing; run npm ci`);
  }
}
console.log(
  `Web build: ${existsSync(`${root}/dist/index.html`) ? "present (run build to refresh)" : "not built yet"}`
);
console.log(
  `Native project: ${existsSync(`${root}/ios/App/App.xcodeproj`) ? "present; compilation not checked" : "not generated; run ios:add on Mac"}`
);
try {
  const tail = JSON.parse(
    execFileSync("tailscale", ["status", "--json"], {
      encoding: "utf8",
      timeout: 7000,
      windowsHide: true,
    })
  );
  console.log(`Tailscale: ${tail.BackendState}; online=${Boolean(tail.Self?.Online)}`);
  if (tail.BackendState !== "Running" || !tail.Self?.Online)
    console.log("Phone connectivity needs Tailscale signed in and connected on both devices.");
} catch {
  console.log("Tailscale status unavailable; open Tailscale and check sign-in.");
}
console.log(
  process.platform === "darwin"
    ? "Native build: verify Xcode, signing and physical-device installation separately."
    : "Native build unavailable here: macOS + Xcode required; Windows Swift does not supply the iOS SDK."
);
console.log(
  "Companion source: gateway, pairing, visualizer, browser audio and native iOS plugin present. Assistant submission and background audio are not implemented."
);
process.exitCode = failed ? 1 : 0;
