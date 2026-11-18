import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { buildVisualizer } from "../scripts/build-visualizer.mjs";
import { createVisualizer } from "../src/visualizer.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");

test("mobile renderer reuses the desktop shape shader when desktop source is available", async (t) => {
  let desktop;
  try { desktop = await fs.readFile(path.join(repoRoot, "examples/readback-avatar/liquid.js"), "utf8"); }
  catch (error) {
    if (error.code === "ENOENT") { t.skip("Desktop source absent in companion-only Mac handoff"); return; }
    throw error;
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "iphone-visualizer-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await buildVisualizer({ repoRoot, outputDir: directory });
  const renderer = await fs.readFile(path.join(directory, "renderer.js"), "utf8");
  const shape = desktop.slice(desktop.indexOf("  const SHAPE ="), desktop.indexOf("  const VERT ="));
  assert.ok(renderer.includes(shape), "shared liquid shape must remain byte-identical");
});

test("standalone bundled renderer verifies all local assets and rejects modified assets", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "iphone-visualizer-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.cp(new URL("../public/visualizer/", import.meta.url), directory, { recursive: true });
  const manifest = await buildVisualizer({ repoRoot: path.join(directory, "no-desktop"), outputDir: directory });
  const renderer = await fs.readFile(path.join(directory, "renderer.js"), "utf8");
  new Function(renderer);
  assert.doesNotMatch(renderer, /getUserMedia|AudioContext|fetch\(|XMLHttpRequest|live-audio/);
  const html = await fs.readFile(path.join(directory, "index.html"), "utf8");
  assert.doesNotMatch(html, /(?:src|href)="https?:/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /THREE|three.min.js/);
  assert.equal(Object.keys(manifest.files).length, 6);
  assert.equal(manifest.source, "verified-vendored");
  await fs.appendFile(path.join(directory, "renderer.js"), "\n// modified\n");
  await assert.rejects(buildVisualizer({ repoRoot: path.join(directory, "no-desktop"), outputDir: directory }), /integrity check/);
});

test("parent bridge rejects foreign windows, origins and capabilities; bounds state and disposes", (t) => {
  const oldWindow = globalThis.window;
  const oldMatchMedia = globalThis.matchMedia;
  t.after(() => { globalThis.window = oldWindow; globalThis.matchMedia = oldMatchMedia; });
  const listeners = new Map();
  const frameListeners = new Map();
  const sent = [];
  const statuses = [];
  const frameWindow = { postMessage: (data, origin) => sent.push({ data, origin }) };
  const iframe = {
    src: "", contentWindow: frameWindow,
    addEventListener: (name, callback) => frameListeners.set(name, callback),
    removeEventListener: (name) => frameListeners.delete(name),
  };
  globalThis.window = {
    location: { origin: "http://127.0.0.1:5187", href: "http://127.0.0.1:5187/" },
    addEventListener: (name, callback) => listeners.set(name, callback),
    removeEventListener: (name) => listeners.delete(name),
  };
  globalThis.matchMedia = () => ({ matches: false });
  const bridge = createVisualizer(iframe, (status) => statuses.push(status));
  const nonce = new URL(iframe.src).hash.slice(1);
  const message = { channel: "openwhispr-phone-visualizer-v1", nonce, type: "ready" };
  const receive = (data, source = frameWindow, origin = window.location.origin) => listeners.get("message")({ data, source, origin });
  receive(message, {});
  receive(message, frameWindow, "https://untrusted.invalid");
  receive({ ...message, nonce: "other" });
  assert.equal(statuses.length, 0);
  bridge.setPlayback({ speaker: "claude", level: 9, currentTime: NaN, duration: -2, playing: true });
  assert.equal(sent.length, 0, "state stays queued until trusted renderer is ready");
  receive(message);
  assert.deepEqual(statuses, [{ ready: true }]);
  assert.equal(sent.at(-1).origin, window.location.origin);
  assert.equal(sent.at(-1).data.state.level, 1);
  assert.equal(sent.at(-1).data.state.currentTime, 0);
  assert.equal(sent.at(-1).data.state.duration, 0);
  const firstSequence = sent.at(-1).data.sequence;
  bridge.setLevel(Infinity);
  assert.equal(sent.at(-1).data.state.level, 0);
  assert.ok(sent.at(-1).data.sequence > firstSequence);
  bridge.setReducedMotion(true);
  assert.equal(sent.at(-1).data.state.reducedMotion, true);
  bridge.dispose();
  assert.equal(iframe.src, "about:blank");
  assert.equal(listeners.size, 0);
  assert.equal(frameListeners.size, 0);
  const count = sent.length;
  bridge.setLevel(1);
  assert.equal(sent.length, count);
});

test("opaque native origins retain exact frame and per-instance capability binding", (t) => {
  const oldWindow = globalThis.window;
  const oldMatchMedia = globalThis.matchMedia;
  t.after(() => { globalThis.window = oldWindow; globalThis.matchMedia = oldMatchMedia; });
  let receive;
  const sent = [];
  const frameWindow = { postMessage: (...args) => sent.push(args) };
  const iframe = { src: "", contentWindow: frameWindow, addEventListener() {}, removeEventListener() {} };
  globalThis.window = {
    location: { origin: "null", href: "capacitor://localhost/index.html" },
    addEventListener: (_name, callback) => { receive = callback; }, removeEventListener() {},
  };
  globalThis.matchMedia = () => ({ matches: true });
  const bridge = createVisualizer(iframe);
  const nonce = new URL(iframe.src).hash.slice(1);
  assert.equal(new URL(iframe.src).pathname, "/visualizer/index.html");
  receive({ source: {}, origin: "null", data: { channel: "openwhispr-phone-visualizer-v1", nonce, type: "ready" } });
  assert.equal(sent.length, 0);
  receive({ source: frameWindow, origin: "null", data: { channel: "openwhispr-phone-visualizer-v1", nonce, type: "ready" } });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1], "*");
  assert.equal(sent[0][0].state.reducedMotion, true);
  bridge.dispose();
});
