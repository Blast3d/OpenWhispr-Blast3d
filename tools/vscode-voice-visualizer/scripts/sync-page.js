"use strict";

// Copies the built visualizer page (and its licenses) next to the extension so the .vsix is
// self-contained. Run `node examples/readback-avatar/build.cjs` first when the visualizer changed.
const fs = require("node:fs");
const path = require("node:path");

const extensionDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(extensionDir, "..", "..");
const sourceDir = path.join(repoRoot, "src", "public", "readback-visualizer");
const targetDir = path.join(extensionDir, "media", "page");
const FILES = [
  "index.html",
  "three.min.js",
  "JetBrainsMono.woff2",
  "THREE-LICENSE.txt",
  "FONT-LICENSE.txt",
];

fs.mkdirSync(targetDir, { recursive: true });
for (const name of FILES) {
  const source = path.join(sourceDir, name);
  if (!fs.existsSync(source)) {
    console.error(
      `Missing ${source}. Build the visualizer first (node examples/readback-avatar/build.cjs).`
    );
    process.exit(1);
  }
  fs.copyFileSync(source, path.join(targetDir, name));
}
fs.copyFileSync(path.join(repoRoot, "LICENSE"), path.join(extensionDir, "LICENSE"));
console.log(`Copied ${FILES.length} page files into ${path.relative(repoRoot, targetDir)}`);
