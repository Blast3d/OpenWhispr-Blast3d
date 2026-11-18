const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { EventEmitter } = require("node:events");

function load(name, mocks) {
  const filename = path.resolve(__dirname, "../../src/helpers", name);
  const sourceRequire = createRequire(filename),
    module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(filename, "utf8"),
    {
      module,
      exports: module.exports,
      Buffer,
      process,
      URL,
      setImmediate,
      setTimeout,
      clearTimeout,
      require: (id) =>
        id in mocks
          ? mocks[id]
          : id === "./debugLogger"
            ? { debug() {}, info() {}, error() {} }
            : sourceRequire(id),
    },
    { filename }
  );
  return module.exports;
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-audit-cleanup-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

for (const name of ["Error", "AbortError"]) {
  test(`failed provider preparation removes its partial MP3 (${name})`, async (t) => {
    const dir = tempDir(t),
      source = path.join(dir, "synthetic.aiff");
    fs.writeFileSync(source, "original synthetic input");
    const { prepareProviderUpload } = load("providerUploadAudio.js", {
      "./safeTempDir": { getSafeTempDir: () => dir },
      "./ffmpegUtils": {
        async convertToMp3(input, output) {
          fs.writeFileSync(output, "partial");
          throw Object.assign(new Error("conversion failed"), { name });
        },
      },
    });
    await assert.rejects(prepareProviderUpload(source), { name });
    assert.deepEqual(fs.readdirSync(dir), ["synthetic.aiff"]);
    assert.equal(fs.readFileSync(source, "utf8"), "original synthetic input");
  });
}

test("conversion cancellation waits for child close before caller cleanup", async () => {
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => true;
  const { convertToMp3 } = load("ffmpegUtils.js", {
    child_process: { spawn: () => child },
    "ffmpeg-static": "synthetic-ffmpeg.exe",
    fs: { existsSync: () => true, statSync: () => ({ size: 10 }) },
  });
  const controller = new AbortController();
  let settled = false;
  const result = convertToMp3("input.aiff", "output.mp3", { signal: controller.signal }).then(
    () => {
      settled = true;
    },
    (error) => {
      settled = true;
      return error;
    }
  );
  controller.abort();
  await new Promise((r) => setImmediate(r));
  const beforeClose = settled;
  child.emit("close", null);
  const error = await result;
  assert.equal(beforeClose, false);
  assert.equal(error.name, "AbortError");
});

test("stale upload conversion artifacts are swept while fresh and unrelated files survive", (t) => {
  const dir = tempDir(t);
  for (const name of ["ow-upload-old.mp3", "ow-upload-fresh.mp3", "original.mp3"])
    fs.writeFileSync(path.join(dir, name), "synthetic");
  fs.utimesSync(path.join(dir, "ow-upload-old.mp3"), 0, 0);
  fs.utimesSync(path.join(dir, "original.mp3"), 0, 0);
  const { sweepStaleTempArtifacts } = load("urlAudioDownloader.js", {
    "./safeTempDir": { getSafeTempDir: () => dir },
    "./ffmpegUtils": {},
  });
  sweepStaleTempArtifacts();
  assert.deepEqual(fs.readdirSync(dir).sort(), ["original.mp3", "ow-upload-fresh.mp3"]);
});

for (const phase of ["descriptor", "watcher", "claude-watcher"]) {
  test(`bridge rolls back ${phase} startup failure and can retry`, async (t) => {
    const dir = tempDir(t),
      servers = [];
    let fail = true,
      runningWatchers = 0;
    const watcher = () => ({
      start() {
        runningWatchers++;
      },
      stop() {
        runningWatchers--;
      },
    });
    const codex = watcher(),
      cursor = watcher(),
      claude = watcher(),
      antigravity = watcher(),
      grok = watcher();
    cursor.start = () => {
      if (phase === "watcher" && fail) throw new Error("synthetic watcher failure");
      runningWatchers++;
    };
    claude.start = () => {
      if (phase === "claude-watcher" && fail) throw new Error("synthetic Claude watcher failure");
      runningWatchers++;
    };
    // Stops must be idempotent, as the production watchers are.
    for (const w of [codex, cursor, claude, antigravity, grok]) {
      const start = w.start;
      let active = false;
      w.start = () => {
        start();
        active = true;
      };
      w.stop = () => {
        if (active) {
          runningWatchers--;
          active = false;
        }
      };
    }
    const CliBridge = load("cliBridge.js", {
      http: {
        createServer() {
          const server = new EventEmitter();
          server.listening = false;
          server.listen = (port, host, cb) => {
            server.listening = true;
            cb();
          };
          server.close = (cb) => {
            server.listening = false;
            cb();
          };
          servers.push(server);
          return server;
        },
      },
      "../utils/serverUtils": { isPortAvailable: async () => true },
      "./windowBroadcast": {},
      "./responseReadback": {},
      "./codexReadbackWatcher": codex,
      "./cursorReadbackWatcher": cursor,
      "./claudeActivityWatcher": claude,
      "./antigravityActivityWatcher": antigravity,
      "./grokActivityWatcher": grok,
    });
    const bridge = new CliBridge({});
    bridge.bridgeFilePath = path.join(dir, "bridge.json");
    const write = bridge._writeBridgeFile.bind(bridge);
    bridge._writeBridgeFile = () => {
      write();
      if (phase === "descriptor" && fail) throw new Error("synthetic descriptor failure");
    };
    await assert.rejects(bridge.start(), /synthetic/);
    const leaked = servers.some((server) => server.listening);
    const leftWatchers = runningWatchers;
    const fileExists = fs.existsSync(bridge.bridgeFilePath);
    fail = false;
    await bridge.start();
    const retried = servers.length;
    await bridge.stop();
    assert.equal(leaked, false);
    assert.equal(leftWatchers, 0);
    assert.equal(fileExists, false);
    assert.equal(retried, 2);
    assert.equal(bridge.server, null);
    assert.equal(bridge.port, null);
    assert.equal(bridge.token, null);
  });
}
