const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { EventEmitter } = require("node:events");
const { createWorkspaceFiles, LIMITS } = require("../../tools/vr-visualizer/workspace-files.cjs");
const { createHost, LIMITS: HOST_LIMITS } = require("../../tools/vr-visualizer/host.cjs");

function root(t) {
  const base = fs.realpathSync(os.tmpdir()), directory = fs.mkdtempSync(path.join(base, "ow-vr-workspace-"));
  t.after(() => {
    assert.equal(path.dirname(directory), base);
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}
function write(directory, relative, text = "fixture text") {
  const file = path.join(directory, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text);
}

test("workspace excludes .local names and backups but permits ordinary local names", async (t) => {
  const directory = root(t);
  const denied = [
    "contacts.local.json",
    "contacts.local.json.bak-20260910-00000000-0000-4000-8000-000000000000",
    "CONTACTS.LOCAL.JSON",
    "settings.local",
    "private.local/notes.md",
  ];
  for (const relative of denied) write(directory, relative);
  for (const relative of ["local.json", "localization.md"]) write(directory, relative, relative);

  const workspace = createWorkspaceFiles({ root: directory });
  const listed = await workspace.list({ path: "" });
  assert.deepEqual(listed.entries.map(entry => entry.name).sort(), ["local.json", "localization.md"]);

  for (const relative of denied) {
    await assert.rejects(workspace.read({ path: relative }), {
      code: "workspace_denied", status: 403,
    });
  }
  await assert.rejects(workspace.list({ path: "private.local" }), {
    code: "workspace_denied", status: 403,
  });
  for (const relative of ["local.json", "localization.md"]) {
    assert.equal((await workspace.read({ path: relative })).text, relative);
  }
});

test("workspace denies an ordinary alias whose canonical target contains .local", async (t) => {
  const directory = root(t);
  write(directory, "private.local/notes.md");
  try {
    fs.symlinkSync(path.join(directory, "private.local"), path.join(directory, "public"), "junction");
  } catch (error) {
    if (["EPERM", "EACCES", "ENOSYS"].includes(error.code)) {
      t.skip("Directory links are unavailable in this test environment.");
      return;
    }
    throw error;
  }

  const workspace = createWorkspaceFiles({ root: directory });
  assert.deepEqual((await workspace.list({ path: "" })).entries, []);
  await assert.rejects(workspace.read({ path: "public/notes.md" }), {
    code: "workspace_denied", status: 403,
  });
  await assert.rejects(workspace.list({ path: "public" }), {
    code: "workspace_denied", status: 403,
  });
});

test("workspace listing is one directory, folders first and paged without duplicate entries", async t => {
  const directory = root(t), workspace = createWorkspaceFiles({ root: directory });
  for (let i = 0; i < 205; i++) write(directory, `file${i}.js`);
  write(directory, "zFolder/child.md"); write(directory, "aFolder/child.md");
  const first = await workspace.list({ path: "" });
  assert.equal(first.path, ""); assert.equal(first.entries.length, 200);
  assert.deepEqual(first.entries.slice(0, 2).map(x => x.name), ["aFolder", "zFolder"]);
  assert.deepEqual(first.entries.slice(2, 5).map(x => x.name), ["file0.js", "file1.js", "file2.js"]);
  assert.equal(first.entries.some(x => x.path.includes("/")), false, "children are not recursively scanned");
  const last = await workspace.list({ path: "", cursor: first.nextCursor });
  assert.equal(last.entries.length, 7); assert.equal(last.nextCursor, null);
  assert.equal(new Set([...first.entries, ...last.entries].map(x => x.path)).size, 207);
  assert.deepEqual((await workspace.list({ path: "aFolder" })).entries,
    [{ name: "child.md", path: "aFolder/child.md", type: "file" }]);
});

test("workspace text reads preserve UTF8 bytes and reject binary, invalid encoding, directories and oversize", async t => {
  const directory = root(t), workspace = createWorkspaceFiles({ root: directory }), text = "const message = 'héllo 🌍';\n";
  write(directory, "src/test.ts", text);
  assert.deepEqual(await workspace.read({ path: "src/test.ts" }), { path: "src/test.ts", text, byteLength: Buffer.byteLength(text), language: "typescript" });
  write(directory, "boundary.txt", Buffer.alloc(LIMITS.text, 65));
  assert.equal((await workspace.read({ path: "boundary.txt" })).byteLength, LIMITS.text);
  write(directory, "large.txt", Buffer.alloc(LIMITS.text + 1, 65));
  await assert.rejects(workspace.read({ path: "large.txt" }), { code: "workspace_file_too_large" });
  for (const [name, bytes] of [["zero-byte.txt", Buffer.from([65, 0, 66])], ["invalid.txt", Buffer.from([0xc3, 0x28])]]) {
    write(directory, name, bytes); await assert.rejects(workspace.read({ path: name }), { code: "workspace_binary_file" });
  }
  await assert.rejects(workspace.read({ path: "src" }), { code: "workspace_not_file" });
  await assert.rejects(workspace.read({ path: "" }), { code: "workspace_not_file" });
  await assert.rejects(workspace.list({ path: "src/test.ts" }), { code: "workspace_not_directory" });
});

test("workspace policy hides and denies credential, maintenance and generated paths without blocking ordinary source", async t => {
  const directory = root(t), workspace = createWorkspaceFiles({ root: directory });
  const denied = [".git/config", "node_modules/pkg/index.js", ".orchestration/private.json", "output/private.txt", "dist/bundle.js", "build/bundle.js", ".env", ".env.local", ".npmrc", "server.key", "cert.pem", "credentials.json", "debug.log"];
  for (const file of denied) write(directory, file);
  write(directory, "docs/readme.md"); write(directory, ".gitignore"); write(directory, "src/main.js");
  assert.deepEqual((await workspace.list({ path: "" })).entries.map(x => x.name), ["docs", "src", ".gitignore"]);
  for (const file of denied) {
    await assert.rejects(workspace.read({ path: file }), { code: "workspace_denied" });
    await assert.rejects(workspace.list({ path: file }), { code: "workspace_denied" });
  }
  assert.equal((await workspace.read({ path: "docs/readme.md" })).text, "fixture text");
});

test("workspace arguments reject traversal, alternate Windows paths, roots, oversized paths and forged cursors", async t => {
  const directory = root(t), workspace = createWorkspaceFiles({ root: directory });
  for (const value of ["../outside", "src/../x", "src/./x", "src//x", "C:/Windows", "C:relative", "\\\\server\\share", "\\\\?\\C:\\Windows", "/absolute", "src\\file", "file:stream", "src. /x", "src/file.", "bad\0name", "NUL", "src/CON.txt", "COM¹", "CONOUT$", "x".repeat(2049)]) {
    await assert.rejects(workspace.read({ path: value }), { code: "workspace_invalid_path" });
    await assert.rejects(workspace.list({ path: value }), { code: "workspace_invalid_path" });
  }
  for (const cursor of [null, 2, "-1", "1.5", "0001", "10001", "9".repeat(1000)])
    await assert.rejects(workspace.list({ path: "", cursor }), { code: "workspace_invalid_cursor" });
  for (const value of [{ path: "", root: directory }, { path: "", url: "https://private.invalid" }, {}, []])
    await assert.rejects(workspace.list(value), { code: "invalid_call" });
});

test("canonical confinement rejects outside junctions and aliases into denied directories", async t => {
  const directory = root(t), outside = root(t), workspace = createWorkspaceFiles({ root: directory });
  write(outside, "outside.txt"); write(directory, ".git/private.txt"); write(directory, "docs/inside.md");
  try {
    fs.symlinkSync(outside, path.join(directory, "outside"), process.platform === "win32" ? "junction" : "dir");
    fs.symlinkSync(path.join(directory, ".git"), path.join(directory, "private-alias"), process.platform === "win32" ? "junction" : "dir");
    fs.symlinkSync(path.join(directory, "docs"), path.join(directory, "inside-alias"), process.platform === "win32" ? "junction" : "dir");
  } catch (error) { if (error.code === "EPERM") return t.skip("directory symlink creation unavailable"); throw error; }
  const entries = (await workspace.list({ path: "" })).entries;
  assert.equal(entries.some(x => x.name === "outside" || x.name === "private-alias"), false);
  await assert.rejects(workspace.read({ path: "outside/outside.txt" }), { code: "workspace_denied" });
  await assert.rejects(workspace.list({ path: "outside" }), { code: "workspace_denied" });
  await assert.rejects(workspace.read({ path: "private-alias/private.txt" }), { code: "workspace_denied" });
  assert.equal((await workspace.read({ path: "inside-alias/inside.md" })).text, "fixture text");
});

class Client extends EventEmitter {
  constructor() { super(); this.state = "disconnected"; }
  async start() { this.state = "connected"; this.emit("state", this.state); }
  async stop() {}
}
test("workspace HTTP endpoints require v2 pairing and exact origin and never accept a browser root", async t => {
  const directory = root(t), assets = root(t), records = [];
  for (const file of ["index.html", "three.min.js", "JetBrainsMono.woff2"]) write(assets, file);
  write(directory, "src/demo.js", "const value = 3;\n"); write(directory, ".env", "synthetic secret");
  const host = createHost({ workspaceRoot: directory, pageDir: assets, client: new Client(), onDiagnostic: record => records.push(record) });
  const info = await host.start(); t.after(() => host.stop());
  async function request(route, { headers = {}, method = "POST", body } = {}) {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const req = http.request(info.origin + route, { method, headers: { ...headers,
        ...(payload ? { "Content-Type": "application/json", "Content-Length": payload.length } : {}) } }, res => {
        let text = ""; res.on("data", bytes => { text += bytes; });
        res.on("end", () => resolve({ status: res.statusCode, value: JSON.parse(text) }));
      }); req.on("error", reject); req.end(payload);
    });
  }
  const origin = { Origin: info.origin, "Sec-Fetch-Site": "same-origin" };
  const login = await request("/session", { headers: origin, body: { bootstrap: new URL(info.url).hash.slice(11) } });
  assert.equal(login.status, 200);
  const auth = { ...origin, "X-OpenWhispr-VR-Session": login.value.token, "X-OpenWhispr-VR-Proof": login.value.proof };
  for (const route of ["/api/workspace/list", "/api/workspace/read"]) {
    assert.equal((await request(route, { headers: origin, body: { path: "" } })).status, 401);
    assert.equal((await request(route, { headers: { ...auth, Origin: "https://private.invalid" }, body: { path: "" } })).status, 403);
  }
  const listing = await request("/api/workspace/list", { headers: auth, body: { path: "" } });
  assert.equal(listing.status, 200); assert.deepEqual(listing.value.result.entries, [{ name: "src", path: "src", type: "directory" }]);
  const file = await request("/api/workspace/read", { headers: auth, body: { path: "src/demo.js" } });
  assert.equal(file.status, 200); assert.equal(file.value.result.text, "const value = 3;\n");
  assert.equal((await request("/api/workspace/read", { headers: auth, body: { path: ".env" } })).status, 403);
  assert.equal((await request("/api/workspace/list", { headers: auth, body: { path: "", root: "C:/not-a-browser-selected-root" } })).status, 400);
  assert.equal((await request("/api/workspace/list", { headers: auth, body: { path: "", cursor: 4 } })).status, 400);
  assert.equal((await request("/api/workspace/read", { headers: auth, body: { path: "../outside" } })).status, 400);
  const diagnostics = JSON.stringify(records);
  assert.equal(diagnostics.includes("synthetic secret"), false); assert.equal(diagnostics.includes(directory), false);
  assert.equal(diagnostics.includes(login.value.token), false); assert.equal(diagnostics.includes(login.value.proof), false);
  assert.ok(records.some(x => x.route === "workspace-list")); assert.ok(records.some(x => x.route === "workspace-read"));
  const slow = Array.from({ length: HOST_LIMITS.calls }, () => {
    const req = http.request(info.origin + "/api/workspace/list", { method: "POST",
      headers: { ...auth, "Content-Type": "application/json", "Content-Length": 2 } });
    req.on("error", () => {}); req.flushHeaders(); return req;
  });
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal((await request("/api/workspace/list", { headers: auth, body: { path: "" } })).status, 429);
    assert.equal((await request("/api/call", { headers: auth, body: { method: "getPlayback", args: [] } })).status, 429,
      "workspace reads share the existing RPC concurrency budget");
  } finally { for (const req of slow) req.destroy(); }
});
