const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const { openEdge, validateLaunchURL } = require("../../tools/vr-visualizer/open-edge.cjs");

const url = `http://127.0.0.1:54321/#bootstrap=${"a".repeat(43)}`;
test("external Edge launcher accepts only a canonical generated loopback bootstrap URL", () => {
  assert.equal(validateLaunchURL(url), url);
  for (const value of [null, "https://127.0.0.1:54321/#bootstrap=" + "a".repeat(43),
    "http://localhost:54321/#bootstrap=" + "a".repeat(43), "http://127.1:54321/#bootstrap=" + "a".repeat(43),
    "http://127.0.0.1/#bootstrap=" + "a".repeat(43), "http://user:pass@127.0.0.1:54321/#bootstrap=" + "a".repeat(43),
    "http://127.0.0.1:54321/world#bootstrap=" + "a".repeat(43), "http://127.0.0.1:54321/?other=1#bootstrap=" + "a".repeat(43),
    "http://127.0.0.1:54321/#bootstrap=short", "file:///C:/private.txt", "microsoft-edge:" + url,
    url + "&extra=1", url.replace("54321", "054321"), "x".repeat(2049)])
    assert.throws(() => validateLaunchURL(value), { code: "invalid_edge_url" });
});

test("Edge launches a known executable directly with one new-window URL argument and a hidden console", async () => {
  const seen = [];
  const result = await openEdge(url, { platform: "win32", env: {}, isFile: () => true,
    execFile(binary, args, options) {
      seen.push({ binary, args, options }); const child = new EventEmitter();
      queueMicrotask(() => child.emit("spawn")); return child;
    } });
  assert.deepEqual(result, { success: true });
  assert.deepEqual(seen, [{ binary: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    args: ["--new-window", url], options: { windowsHide: true } }]);
});

test("Edge searches standard install locations and reports only fixed failures without default-browser fallback", async () => {
  const target = "D:\\Apps\\Microsoft\\Edge\\Application\\msedge.exe", candidates = [];
  let launches = 0;
  await openEdge(url, { platform: "win32", env: { ProgramFiles: "D:\\Apps", LOCALAPPDATA: "D:\\Profile" },
    isFile(binary) { candidates.push(binary); return binary === target; },
    execFile(binary, args, options, callback) { assert.equal(binary, target); launches++; callback(null); return new EventEmitter(); } });
  assert.equal(launches, 1); assert.ok(candidates.includes(target));
  await assert.rejects(openEdge(url, { platform: "linux" }), { code: "edge_platform_unavailable" });
  await assert.rejects(openEdge(url, { platform: "win32", env: {}, isFile: () => false }), { code: "edge_not_found" });
  for (const throws of [true, false]) {
    await assert.rejects(openEdge(url, { platform: "win32", env: {}, isFile: () => true,
      execFile(_binary, _args, _options, callback) {
        const error = new Error("private path and URL " + url);
        if (throws) throw error;
        callback(error); return new EventEmitter();
      } }), error => error.code === "edge_launch_failed" && !error.message.includes(url));
  }
});

function runner({reusable=null,edgeError=false,buildError=false}={}) {
  const state = { built: 0, started: 0, stopped: 0, edge: [], defaults: [], printed: [], writes: [],locks:0,released:0,registered:0,cleared:0 };
  const info = { instance: "a".repeat(32), port: 54321, url };
  const context = { module: { exports: {} }, __dirname: "C:\\fixture\\tools\\vr-visualizer", process: {
    platform: "win32", env: { USERDOMAIN: "fixture", USERNAME: "owner" }, cwd: () => "C:\\fixture",
    stdout: { write: value => state.printed.push(value) }, once() {}, argv: [],
  } };
  context.require = name => {
    if (name === "node:fs") return { mkdirSync() {}, writeFileSync: (...args) => state.writes.push(args) };
    if (name === "node:path") return path;
    if (name === "node:child_process") return { execFileSync() {}, execFile: (...args) => state.defaults.push(args) };
    if (name === "./host.cjs") return { createHost: () => ({ start: async () => { state.started++; return info; }, stop: async () => { state.stopped++; } }) };
    if (name === "./open-edge.cjs") return { openEdge: async value => { state.edge.push(value);if(edgeError)throw new Error('fixed launch failure'); return { success: true }; } };
    if (name === "./edge-launch-registry.cjs") return {createEdgeLaunchRegistry:()=>({
      acquire:async()=>{state.locks++;return ()=>state.released++;},fingerprint:()=>"b".repeat(64),findReusable:async()=>reusable,
      register:()=>state.registered++,clear:async()=>state.cleared++,
    })};
    if (name === "../../examples/readback-avatar/build-vr.cjs") return { buildVR: () => { state.built++;if(buildError)throw new Error('fixed build failure'); } };
    if (name === "./build-recorder.cjs") return {ensureRecorderBuilt:()=>{}};
    throw new Error("Unexpected test import");
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../tools/vr-visualizer/run.cjs"), "utf8"), context);
  return { state, main: context.module.exports.main };
}

test("--edge launches only explicit Edge after host setup; conflicting flags fail before any work", async () => {
  const h = runner();const result=await h.main(["--no-build", "--edge"]);
  assert.equal(h.state.started, 1); assert.deepEqual(h.state.edge, [url]); assert.equal(h.state.defaults.length, 0);
  assert.equal(h.state.locks,1);assert.equal(h.state.released,1);assert.equal(h.state.registered,1);assert.equal(h.state.built,0);
  assert.equal(h.state.printed.join("").includes(url), false, "explicit Edge mode avoids printing another secret launch link");
  await result.host.stop();await result.stop();assert.equal(h.state.stopped,1);assert.equal(h.state.cleared,1);
  const conflict = runner(); await assert.rejects(conflict.main(["--edge", "--open"]), /Choose either/);
  assert.equal(conflict.state.started, 0); assert.equal(conflict.state.built, 0);
  const defaultBrowser = runner(); await defaultBrowser.main(["--no-build", "--open", "--quiet"]);
  assert.equal(defaultBrowser.state.edge.length, 0); assert.equal(defaultBrowser.state.defaults.length, 1);
  assert.equal(defaultBrowser.state.locks,0);assert.equal(defaultBrowser.state.registered,0);
});

test('reusing a matching Edge host creates no host, private launch or shutdown listener work',async()=>{
  const h=runner({reusable:{instance:'b'.repeat(32),port:54321,url}}),result=await h.main(['--no-build','--edge']);
  assert.equal(result.reused,true);assert.equal(result.host,null);assert.equal(h.state.started,0);assert.equal(h.state.writes.length,0);
  assert.equal(h.state.registered,0);assert.equal(h.state.released,1);assert.deepEqual(h.state.edge,[url]);
  assert.equal(h.state.printed.join('').includes(url),false);
});

test('Edge startup lock releases on build and browser failures, cleaning only a newly owned host',async()=>{
  const build=runner({buildError:true});await assert.rejects(build.main(['--edge']),/build failure/);
  assert.equal(build.state.released,1);assert.equal(build.state.started,0);
  const launch=runner({edgeError:true});await assert.rejects(launch.main(['--no-build','--edge']),/launch failure/);
  assert.equal(launch.state.released,1);assert.equal(launch.state.stopped,1);assert.equal(launch.state.cleared,1);
  const reuse=runner({edgeError:true,reusable:{instance:'b'.repeat(32),port:54321,url}});
  await assert.rejects(reuse.main(['--no-build','--edge']),/launch failure/);assert.equal(reuse.state.stopped,0);assert.equal(reuse.state.cleared,0);
});
