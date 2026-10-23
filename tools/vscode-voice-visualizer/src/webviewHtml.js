"use strict";

const fs = require("node:fs");
const path = require("node:path");

const REQUIRED_FILES = ["index.html", "three.min.js", "JetBrainsMono.woff2"];
const THREE_TAG = '<script src="./three.min.js"></script>';
const CSP_META = /<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>/i;
const FONT_URL = /url\((['"]?)\.\/JetBrainsMono\.woff2\1\)/;
const HEAD_OPEN = /<head(\s[^>]*)?>/i;

// Same policy as the Electron window, minus 'self' (everything is inlined) and plus data: fonts.
const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "font-src data:",
  "img-src data:",
  "media-src blob: data:",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

// Anything that would still try to load from a file or the network after inlining.
const EXTERNAL_REFERENCES = [
  /<script[^>]*\ssrc\s*=/i,
  /<link[^>]*\shref\s*=\s*["'](?!data:)/i,
  /@import/i,
  /url\(\s*(?!["']?data:)/i,
  /\s(?:src|href)\s*=\s*["'](?:https?:)?\/\//i,
];

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function expect(condition, message) {
  if (!condition) {
    throw new Error(
      `${message}. The visualizer page changed; update tools/vscode-voice-visualizer/src/webviewHtml.js.`
    );
  }
}

// Builds the document the extension assigns to `webview.html`: the unchanged visualizer page with
// its own CSP replaced, Three.js and the font inlined, and the bridge shim installed first.
function buildWebviewHtml({ pageDir, manifest, shimSource }) {
  for (const name of REQUIRED_FILES) {
    if (!fs.existsSync(path.join(pageDir, name))) {
      throw new Error(`Visualizer page file missing: ${path.join(pageDir, name)}`);
    }
  }
  let html = fs.readFileSync(path.join(pageDir, "index.html"), "utf8");
  const three = fs.readFileSync(path.join(pageDir, "three.min.js"), "utf8");
  const font = fs.readFileSync(path.join(pageDir, "JetBrainsMono.woff2"));
  expect(!/<\/script/i.test(three), "three.min.js contains a closing script tag");

  expect(CSP_META.test(html), "The page has no Content-Security-Policy meta tag");
  html = html.replace(CSP_META, () => "");
  expect(html.includes(THREE_TAG), "The page does not load ./three.min.js the expected way");
  expect(FONT_URL.test(html), "The page does not reference ./JetBrainsMono.woff2 the expected way");
  html = html.replace(FONT_URL, () => `url("data:font/woff2;base64,${font.toString("base64")}")`);
  for (const pattern of EXTERNAL_REFERENCES) {
    expect(!pattern.test(html.replace(THREE_TAG, "")), `Unexpected external reference ${pattern}`);
  }
  html = html.replace(THREE_TAG, () => `<script>${three}</script>`);

  expect(HEAD_OPEN.test(html), "The page has no <head>");
  const bridge = JSON.stringify({
    methods: manifest.methods,
    subscriptions: manifest.subscriptions,
  }).replace(/</g, "\\u003c");
  const injected =
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">` +
    `<script type="application/json" id="openwhispr-bridge-manifest">${bridge}</script>` +
    `<script>${shimSource}</script>`;
  return html.replace(HEAD_OPEN, (open) => open + injected);
}

function buildErrorHtml(message) {
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">` +
    `</head><body style="font-family:var(--vscode-font-family);padding:1.5rem;` +
    `color:var(--vscode-foreground)"><h3>OpenWhispr Voice Visualizer</h3>` +
    `<p>${escapeHtml(message)}</p></body></html>`
  );
}

module.exports = { buildWebviewHtml, buildErrorHtml, escapeHtml, CSP };
