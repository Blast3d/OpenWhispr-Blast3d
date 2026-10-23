"use strict";

// Builds dist/openwhispr-voice-visualizer-<version>.vsix with the official packager.
// Install it with:  code --install-extension dist/openwhispr-voice-visualizer-<version>.vsix
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const extensionDir = path.resolve(__dirname, "..");
const { name, version } = require(path.join(extensionDir, "package.json"));
const outFile = path.join("dist", `${name}-${version}.vsix`);

const run = (command) => execSync(command, { cwd: extensionDir, stdio: "inherit" });

run(`"${process.execPath}" "${path.join(__dirname, "sync-page.js")}"`);
fs.mkdirSync(path.join(extensionDir, "dist"), { recursive: true });
run(
  `npx --yes @vscode/vsce package --out "${outFile}" --allow-missing-repository --no-dependencies`
);
console.log(`Built ${outFile}`);
