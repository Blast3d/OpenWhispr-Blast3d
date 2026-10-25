const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough, Writable } = require("node:stream");
const { createFirefox } = require("../../tools/vr-visualizer/firefox.cjs");

function harness(t, settings = {}) {
  const base = fs.realpathSync.native(os.tmpdir()), directory = fs.mkdtempSync(path.join(base, "openwhispr-firefox-test-"));
  const children = [], commands = [];
  let clock = 0;
  const fake = { autoReady: true, autoFrame: true, autoInput: true, quit: true, frameError: null, ...settings.fake };
  const api = createFirefox({ tempRoot: directory, now: () => clock, requestTimeoutMs: 1000, stopTimeoutMs: 20, ...settings.options,
    spawn(binary, args, options) {
      const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
      child.binary = binary; child.args = args; child.options = options; child.kills = 0; child.sequence = 0;
      child.send = event => child.stdout.write(JSON.stringify(event) + "\n");
      child.exit = () => { if (!child.exited) { child.exited = true; child.emit("close", 0); } };
      child.kill = () => { child.kills++; child.exit(); return true; };
      let buffer = "";
      child.stdin = new Writable({ write(chunk, encoding, callback) {
        buffer += String(chunk);
        while (buffer.includes("\n")) {
          const index = buffer.indexOf("\n"), line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
          const parts = line.split("\t"), id = Number(parts[0]); commands.push(parts);
          if (parts[1] === "quit") { if (fake.quit) queueMicrotask(child.exit); }
          else if (parts[1] === "frame" && fake.autoFrame) queueMicrotask(() => {
            if (fake.frameError) child.send({ type: "error", id, code: fake.frameError });
            else {
              fs.writeFileSync(args[0], fake.jpeg || Buffer.from([0xff, 0xd8, 1, 2, 0xff, 0xd9]));
              child.send({ type: "frame", id, width: 1200, height: 800, sequence: ++child.sequence, method: "printwindow", ...fake.frameMetadata });
            }
          });
          else if (parts[1] !== "frame" && fake.autoInput) queueMicrotask(() => child.send({ type: "ok", id }));
        }
        callback();
      } });
      children.push(child);
      if (fake.autoReady) queueMicrotask(() => child.send({ type: "ready", width: 1800, height: 1200 }));
      return child;
    } });
  t.after(async () => {
    await api.dispose();
    const resolved = fs.realpathSync.native(directory);
    assert.equal(path.dirname(resolved), base); assert.ok(path.basename(resolved).startsWith("openwhispr-firefox-test-"));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return { api, children, commands, fake, directory, advance: amount => { clock += amount; } };
}

test("Firefox is inert until explicit open; a verified first JPEG establishes open state", async t => {
  const { api, children, commands } = harness(t);
  assert.deepEqual(api.status(), { state: "closed", width: 0, height: 0, error: null, frameSequence: 0 });
  assert.equal(children.length, 0);
  const first = api.open(), second = api.open(); assert.equal(first, second);
  assert.equal((await first).state, "open"); assert.equal(children.length, 1);
  const child = children[0];
  assert.equal(child.options.windowsHide, true); assert.equal(child.options.shell, false);
  assert.ok(child.binary.endsWith("firefox-window.exe")); assert.equal(child.args.length, 1);
  const frame = await api.frame();
  assert.ok(Buffer.isBuffer(frame.bytes)); assert.deepEqual({ ...frame, bytes: null }, { bytes: null, width: 1200, height: 800, sequence: 1 });
  assert.equal(commands.filter(command => command[1] === "frame").length, 1);
});

test("Firefox frames share in-flight work and retain an 8 fps cache", async t => {
  const { api, commands, advance } = harness(t); await api.open();
  advance(124); assert.equal((await api.frame()).sequence, 1);
  advance(1);
  const [a, b] = await Promise.all([api.frame(), api.frame()]);
  assert.equal(a, b); assert.equal(a.sequence, 2);
  assert.equal(commands.filter(command => command[1] === "frame").length, 2);
});

test("Firefox accepts only normalized typed input and never accepts native targets or commands", async t => {
  const { api, commands } = harness(t); await api.open();
  for (const value of [
    null, {}, { type: "click", x: -0.1, y: 0 }, { type: "click", x: 0, y: Infinity }, { type: "click", x: 0, y: 0, hwnd: 123 },
    { type: "scroll", delta: 721 }, { type: "scroll", delta: 1.1 }, { type: "scroll", delta: "120" },
    { type: "text", text: "x".repeat(257) }, { type: "text", text: "hello\nquit" }, { type: "text", text: "\ud800" },
    { type: "key", key: "Control" }, { type: "open", url: "https://example.com" }, { type: "frame", path: "C:\\private" },
  ]) await assert.rejects(api.input(value), { code: "firefox_input_invalid" });
  const before = commands.length;
  for (const value of [{ type: "click", x: 0, y: 1 }, { type: "scroll", delta: -360 }, { type: "text", text: "Hi 🦊" }, { type: "key", key: "Enter" }]) {
    assert.deepEqual(await api.input(value), { accepted: true });
  }
  assert.deepEqual(commands.slice(before).map(command => command.slice(1)), [
    ["click", "0", "1"], ["scroll", "-360"], ["text", "004800690020d83edd8a"], ["key", "Enter"],
  ]);
});

test("Firefox input queue is capped without replaying uncertain input", async t => {
  const { api, fake, children, commands } = harness(t); await api.open(); fake.autoInput = false;
  const pending = Array.from({ length: 8 }, () => api.input({ type: "key", key: "Tab" }));
  await assert.rejects(api.input({ type: "key", key: "Enter" }), { code: "firefox_busy" });
  for (const command of commands.filter(command => command[1] === "key")) children[0].send({ type: "ok", id: Number(command[0]) });
  await Promise.all(pending); assert.equal(commands.filter(command => command[1] === "key").length, 8);
});

test("Firefox close releases only its helper and its own temporary directory", async t => {
  const { api, children, directory, commands } = harness(t); await api.open();
  const sibling = path.join(directory, "keep.txt"); fs.writeFileSync(sibling, "leave alone");
  assert.equal((await api.close()).state, "closed"); assert.equal(children[0].kills, 0);
  assert.equal(commands.at(-1)[1], "quit"); assert.equal(fs.readFileSync(sibling, "utf8"), "leave alone");
  assert.deepEqual(fs.readdirSync(directory), ["keep.txt"]);
  await assert.rejects(api.frame(), { code: "firefox_closed" });
  await api.open(); assert.equal(children.length, 2);
  await api.dispose(); await assert.rejects(api.open(), { code: "disposed" });
});

test("closing during startup cancels open and removes capture files", async t => {
  const { api, children, fake, directory } = harness(t, { fake: { autoReady: false } });
  const opening = api.open(); const rejected = assert.rejects(opening, { code: "firefox_closed" });
  while (!children.length) await new Promise(resolve => setImmediate(resolve));
  await api.close(); await rejected;
  assert.equal(api.status().state, "closed"); assert.deepEqual(fs.readdirSync(directory), []);
  fake.autoReady = true; await api.open(); assert.equal(api.status().state, "open");
});

test("closing a stuck helper is bounded and never launches or terminates Firefox itself", async t => {
  const { api, children } = harness(t, { fake: { quit: false } }); await api.open();
  await api.close(); assert.equal(children.length, 1); assert.equal(children[0].kills, 1);
  assert.ok(children[0].binary.endsWith("firefox-window.exe")); assert.equal(api.status().state, "closed");
});

test("window loss and helper protocol failure expose only a fixed safe error", async t => {
  const { api, fake, children, advance } = harness(t); await api.open();
  fake.frameError = "firefox_minimized"; advance(125);
  await assert.rejects(api.frame(), { code: "firefox_minimized" });
  assert.equal(api.status().state, "error"); assert.match(api.status().error, /Keep its window open and restored/u);
  assert.equal(children[0].kills, 1);
  fake.frameError = null; await api.open();
  children[1].stdout.write("not JSON and no private detail should escape\n");
  assert.equal(api.status().state, "error"); assert.doesNotMatch(api.status().error, /private/u);
});

test("malformed or oversized JPEG metadata never reaches the bridge", async t => {
  for (const fake of [{ jpeg: Buffer.from("not JPEG") }, { frameMetadata: { width: 1281 } }, { frameMetadata: { sequence: 0 } }]) {
    const { api, directory } = harness(t, { fake });
    await assert.rejects(api.open(), { code: "firefox_capture_unavailable" });
    assert.equal(api.status().state, "error"); assert.deepEqual(fs.readdirSync(directory), []);
  }
});

test("helper requests time out and terminate only the capture helper", async t => {
  const { api, children, directory } = harness(t, { fake: { autoFrame: false }, options: { requestTimeoutMs: 20 } });
  await assert.rejects(api.open(), { code: "firefox_capture_unavailable" });
  assert.equal(children.length, 1); assert.equal(children[0].kills, 1); assert.equal(api.status().state, "error");
  assert.deepEqual(fs.readdirSync(directory), []);
});

test("close before helper creation leaves the API closed and never starts a process", async t => {
  const { api, children, directory } = harness(t);
  const opening = api.open(); const rejected = assert.rejects(opening, { code: "firefox_closed" });
  await api.close(); await rejected;
  assert.equal(children.length, 0); assert.equal(api.status().state, "closed");
  assert.deepEqual(fs.readdirSync(directory), []);
});

test("a helper crash releases capture files and reopening creates a fresh helper", async t => {
  const { api, children, directory } = harness(t); await api.open();
  children[0].exit(); assert.equal(api.status().state, "error");
  await api.close(); assert.deepEqual(fs.readdirSync(directory), []);
  await api.open(); assert.equal(children.length, 2); assert.equal((await api.frame()).sequence, 1);
});

test("oversized helper protocol lines fail safely without forwarding content", async t => {
  const { api, children } = harness(t); await api.open();
  children[0].stdout.write("x".repeat(16385));
  assert.equal(api.status().state, "error"); assert.equal(children[0].kills, 1);
  assert.ok(api.status().error.length < 200);
  await api.close();
});
