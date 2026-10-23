"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  buildWebviewHtml,
  buildErrorHtml,
  CSP,
} = require("../../tools/vscode-voice-visualizer/src/webviewHtml");
const manifest = require("../../tools/vscode-voice-visualizer/api-manifest.json");

const extensionDir = path.join(__dirname, "../../tools/vscode-voice-visualizer");
const shimSource = fs.readFileSync(path.join(extensionDir, "webview/shim.js"), "utf8");
const realPageDir = path.join(__dirname, "../../src/public/readback-visualizer");

function makePage(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "visualizer-page-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = {
    "index.html":
      `<!doctype html><html lang="en"><head>` +
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'">` +
      `<style>@font-face{font-family:X;src:url('./JetBrainsMono.woff2') format('woff2');}</style>` +
      `<link rel="icon" href="data:,"></head><body><script src="./three.min.js"></script>` +
      `<script>window.pageBooted = true;</script></body></html>`,
    "three.min.js": "window.THREE = { price: '$&', group: '$1', tail: \"$'\" };",
    "JetBrainsMono.woff2": Buffer.from([0, 1, 2, 3, 250, 251]),
    ...overrides,
  };
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

const build = (pageDir) => buildWebviewHtml({ pageDir, manifest, shimSource });

test("the page's own CSP is replaced, assets are inlined and the shim comes first", (t) => {
  const html = build(makePage(t));
  assert.equal((html.match(/Content-Security-Policy/g) || []).length, 1);
  assert.ok(html.includes(CSP));
  assert.ok(!html.includes("script-src 'self'"), "the page's original policy is gone");
  assert.ok(!html.includes("./three.min.js") && !html.includes("./JetBrainsMono"));
  assert.ok(html.includes("data:font/woff2;base64,AAECA/r7"), "the font is inlined as base64");
  const shim = html.indexOf("openWhisprVisualizerShim");
  assert.ok(shim > 0);
  assert.ok(shim < html.indexOf("window.THREE"), "shim runs before Three.js");
  assert.ok(shim < html.indexOf("window.pageBooted"), "shim runs before the page's own script");
  assert.ok(html.indexOf("Content-Security-Policy") < shim, "CSP is the first thing in <head>");
});

test("replacement patterns inside inlined code are not interpreted", (t) => {
  const html = build(makePage(t));
  assert.ok(html.includes("window.THREE = { price: '$&', group: '$1', tail: \"$'\" };"));
});

test("the embedded bridge manifest lists exactly the page-facing members", (t) => {
  const html = build(makePage(t));
  const match = html.match(
    /<script type="application\/json" id="openwhispr-bridge-manifest">(.*?)<\/script>/
  );
  assert.ok(match);
  assert.deepEqual(JSON.parse(match[1]), {
    methods: manifest.methods,
    subscriptions: manifest.subscriptions,
  });
});

test("a manifest cannot close its own script element", (t) => {
  const html = buildWebviewHtml({
    pageDir: makePage(t),
    manifest: { methods: ["</script><b>x"], subscriptions: {} },
    shimSource,
  });
  assert.ok(!html.includes("</script><b>x"));
  assert.ok(html.includes("\\u003c/script>"));
});

test("a missing page file is reported by path", (t) => {
  const dir = makePage(t);
  fs.rmSync(path.join(dir, "three.min.js"));
  assert.throws(() => build(dir), /three\.min\.js/);
});

test("a changed page fails loudly instead of loading half-broken", (t) => {
  assert.throws(
    () => build(makePage(t, { "index.html": "<html><head></head><body></body></html>" })),
    /no Content-Security-Policy meta tag.*page changed/s
  );
  const external = makePage(t, {
    "index.html":
      `<html><head><meta http-equiv="Content-Security-Policy" content="x">` +
      `<link rel="stylesheet" href="https://example.com/a.css">` +
      `<script src="./three.min.js"></script>` +
      `<style>@font-face{src:url('./JetBrainsMono.woff2')}</style></head></html>`,
  });
  assert.throws(() => build(external), /Unexpected external reference/);
  const remoteImage = makePage(t, {
    "index.html":
      `<html><head><meta http-equiv="Content-Security-Policy" content="x">` +
      `<style>@font-face{src:url('./JetBrainsMono.woff2')} b{background:url(sky.png)}</style>` +
      `<script src="./three.min.js"></script></head></html>`,
  });
  assert.throws(() => build(remoteImage), /Unexpected external reference/);
  const unknownScript = makePage(t, {
    "index.html":
      `<html><head><meta http-equiv="Content-Security-Policy" content="x">` +
      `<style>@font-face{src:url('./JetBrainsMono.woff2')}</style>` +
      `<script src="./other.js"></script></head></html>`,
  });
  assert.throws(() => build(unknownScript), /does not load \.\/three\.min\.js/);
});

test("Three.js text that could end the script element is refused", (t) => {
  const dir = makePage(t, { "three.min.js": "var a = '</script><script>alert(1)</script>';" });
  assert.throws(() => build(dir), /closing script tag/);
});

test("the shim itself is safe to inline", () => {
  assert.ok(!/<\/script/i.test(shimSource));
});

test("error pages escape their message", () => {
  const html = buildErrorHtml('<img src=x onerror="alert(1)"> & more');
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&#60;img"));
  assert.ok(html.includes("&#38; more"));
});

test(
  "the real visualizer page can be turned into a webview document",
  { skip: !fs.existsSync(path.join(realPageDir, "index.html")) },
  () => {
    const html = build(realPageDir);
    assert.equal((html.match(/http-equiv="Content-Security-Policy"/g) || []).length, 1);
    assert.ok(!/<script[^>]*\ssrc=/i.test(html), "no script is loaded from a file or the network");
    assert.ok(!/<link[^>]*href=["'](?!data:)/i.test(html));
    assert.ok(html.includes("openWhisprVisualizer"), "the page still reads the bridge");
    assert.ok(html.length < 4 * 1024 * 1024, "the document stays small enough for a webview");
    // Every member the preload exposes must be reachable through the shim.
    const preload = fs.readFileSync(
      path.join(__dirname, "../../src/helpers/readbackVisualizerPreload.js"),
      "utf8"
    );
    const bodyStart = preload.indexOf('exposeInMainWorld("openWhisprVisualizer"');
    const names = [...preload.slice(bodyStart).matchAll(/^ {2}([A-Za-z]+):/gm)].map((m) => m[1]);
    const shimNames = [...manifest.methods, ...Object.keys(manifest.subscriptions)];
    assert.deepEqual([...names].sort(), [...shimNames].sort());
  }
);
