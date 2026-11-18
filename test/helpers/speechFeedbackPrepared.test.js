const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const os = require("node:os");
const { spawn, spawnSync } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { toSpokenText } = require("../../src/helpers/speechTextSanitizer");

const flush = () => new Promise((resolve) => setImmediate(resolve));
// Results are created inside the VM realm; compare their plain data.
const plain = (value) => JSON.parse(JSON.stringify(value));
const GREETING = "Hey, are you busy?";

function pcmWave(durationMs) {
  const buffer = Buffer.alloc(44);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + durationMs * 32, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16000, 24);
  buffer.writeUInt32LE(32000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(durationMs * 32, 40);
  return buffer;
}

function harness({ env = {}, existsSync = () => true, platform = "win32" } = {}) {
  const children = [];
  const timers = new Map();
  const logs = [];
  const unlinked = [];
  let timerId = 0;
  const mocks = {
    "node:crypto": require("node:crypto"),
    fs: {
      existsSync,
      unlinkSync: (file) => unlinked.push(file),
    },
    os: { tmpdir: () => "test-temp" },
    path,
    child_process: {
      spawn: (_executable, args) => {
        const child = new EventEmitter();
        child.script = args.at(-1);
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.stdinWrites = [];
        child.stdinEnded = false;
        child.stdin = {
          write: (text) => {
            child.stdinWrites.push(text);
            return true;
          },
          end: (text) => {
            if (text !== undefined && text !== null) child.stdinWrites.push(text);
            child.stdinEnded = true;
            child.text = text;
          },
        };
        child.exitCode = null;
        child.finish = (code = 0) => {
          child.exitCode = code;
          child.emit("close", code);
        };
        children.push(child);
        return child;
      },
    },
    "../utils/process": {
      killProcess: (child) => {
        child.killed = true;
      },
    },
    "./debugLogger": {
      debug: (message, data) => logs.push({ message, ...data }),
      info: (message, data) => logs.push({ message, ...data }),
      warn: (message, data) => logs.push({ message, ...data }),
    },
    "./speechTextSanitizer": { toSpokenText },
  };
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../../src/helpers/speechFeedback.js"), "utf8"),
    {
      module,
      __dirname,
      Buffer,
      process: { platform, env, pid: 1 },
      require: (id) => {
        assert.ok(mocks[id], `Unexpected dependency ${id}`);
        return mocks[id];
      },
      setTimeout: (fn, delay) => {
        timers.set(++timerId, { fn, delay });
        return timerId;
      },
      clearTimeout: (id) => timers.delete(id),
    }
  );
  return { speech: module.exports, children, timers, logs, env, unlinked };
}

function encodedLine(text) {
  return `${Buffer.from(toSpokenText(text).replace(/\s+/g, " ").trim(), "utf8").toString("base64")}\n`;
}

function wavPathFromScript(script) {
  const match = /\$wavPath = '([^']*)'/.exec(script);
  assert.ok(match, "armed script must assign wavPath");
  return match[1];
}

test("prepare spawns one armed child with a base64 first line and open stdin", () => {
  const h = harness();
  const result = h.speech.preparePiperSpeech(GREETING);
  assert.deepEqual(plain(result), { prepared: true });
  assert.equal(h.children.length, 1);
  const child = h.children[0];
  assert.match(child.script, /OPENWHISPR_PIPER_ARMED:/);
  assert.match(child.script, /OpenStandardInput\(\)/);
  assert.match(child.script, /\$stdin\.ReadLineAsync\(\)/);
  assert.doesNotMatch(child.script, /\[Console\]::In\./);
  assert.match(child.script, /\[OpenWhisprWaveOut\]::Play/);
  assert.equal(child.stdinWrites.length, 1);
  assert.equal(child.stdinWrites[0], encodedLine(GREETING));
  assert.equal(child.stdinEnded, false);
  assert.ok(!child.killed);
  assert.ok(wavPathFromScript(child.script).includes("openwhispr-piper-1-"));
  assert.ok(h.logs.every((entry) => !String(entry.message || "").includes(GREETING)));
  assert.ok(h.logs.some((entry) => entry.textLength === GREETING.length));
});

test("stopSpeech does not kill a prepared child", () => {
  const h = harness();
  h.speech.preparePiperSpeech(GREETING);
  const stopped = h.speech.stopSpeech();
  assert.equal(stopped.stopped, false);
  assert.equal(h.children.length, 1);
  assert.ok(!h.children[0].killed);
  assert.equal(h.children[0].stdinEnded, false);
});

test("matching speakText consumes the prepared child without a new spawn", async () => {
  const h = harness();
  const events = [];
  h.speech.onSpeechPlayback((event) => events.push(event));
  h.speech.preparePiperSpeech(GREETING);
  const child = h.children[0];
  const wavPath = wavPathFromScript(child.script);

  const resultPromise = h.speech.speakText(GREETING);
  await flush();
  assert.equal(h.children.length, 1);
  assert.equal(child.stdinWrites.at(-1), "play\n");
  assert.equal(child.stdinEnded, true);
  assert.ok(!child.killed);

  child.stdout.emit("data", Buffer.from(`\nOPENWHISPR_PIPER_READY:250\n`));
  await flush();
  child.stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_PLAYING\n"));
  await flush();
  child.finish(0);
  const result = await resultPromise;
  assert.deepEqual(plain(result), { success: true, backend: "piper" });
  assert.equal(events[0].type, "reset");
  const ready = events.find((event) => event.type === "ready");
  assert.ok(ready);
  assert.equal(ready.wavPath, wavPath);
  assert.equal(ready.durationMs, 250);
  assert.ok(events.some((event) => event.type === "playing" && event.id === ready.id));
  assert.ok(events.some((event) => event.type === "ended" && event.id === ready.id));
  assert.ok(h.unlinked.includes(wavPath));
});

test("mismatched text, device, volume, and voice spawn normally and leave the prepared child", async () => {
  async function mismatch(prepareOptions, speakOptions) {
    const h = harness();
    h.speech.preparePiperSpeech(GREETING, prepareOptions);
    const prepared = h.children[0];
    const resultPromise = h.speech.speakText(GREETING, speakOptions);
    await flush();
    assert.equal(h.children.length, 2);
    assert.ok(!prepared.killed);
    assert.equal(prepared.stdinEnded, false);
    assert.ok(!String(prepared.stdinWrites.join("")).includes("play"));
    const spawned = h.children[1];
    assert.equal(spawned.text, GREETING);
    assert.match(spawned.script, /OPENWHISPR_PIPER_READY:/);
    assert.doesNotMatch(spawned.script, /OPENWHISPR_PIPER_ARMED:/);
    spawned.finish(0);
    await resultPromise;
    return h;
  }

  // Interrupt mode is not part of the key; a different speaker voice is.
  await mismatch({}, { speakerKind: "claude-code" });
  const textHarness = harness();
  textHarness.speech.preparePiperSpeech(GREETING);
  const textPromise = textHarness.speech.speakText("Something else entirely");
  await flush();
  assert.equal(textHarness.children.length, 2);
  assert.ok(!textHarness.children[0].killed);
  textHarness.children[1].finish(0);
  await textPromise;

  await mismatch({ piperOutputDevice: "Speakers" }, { piperOutputDevice: "Headphones" });
  await mismatch({ volume: 40 }, { volume: 90 });
  await mismatch(
    { piperVoice: "C:\\\\voices\\\\a.onnx" },
    { piperVoice: "C:\\\\voices\\\\b.onnx" }
  );
});

test("discard kills the prepared child, cleans the wav, and is idempotent", () => {
  const h = harness();
  h.speech.preparePiperSpeech(GREETING);
  const child = h.children[0];
  const wavPath = wavPathFromScript(child.script);
  assert.equal(h.speech.discardPreparedSpeech(), true);
  assert.equal(child.killed, true);
  assert.ok(h.unlinked.includes(wavPath));
  assert.equal(h.speech.discardPreparedSpeech(), false);
  assert.equal(h.timers.size, 0);
});

test("TTL timer discards the prepared child and wav", () => {
  const h = harness();
  h.speech.preparePiperSpeech(GREETING, { armTimeoutMs: 8000 });
  assert.equal(h.timers.size, 1);
  const timer = [...h.timers.values()][0];
  assert.equal(timer.delay, 8000);
  const child = h.children[0];
  const wavPath = wavPathFromScript(child.script);
  timer.fn();
  assert.equal(child.killed, true);
  assert.ok(h.unlinked.includes(wavPath));
  assert.equal(h.speech.discardPreparedSpeech(), false);
});

test("an exited prepared child is not consumed", async () => {
  const h = harness();
  h.speech.preparePiperSpeech(GREETING);
  const prepared = h.children[0];
  prepared.finish(0);
  await flush();
  const resultPromise = h.speech.speakText(GREETING);
  await flush();
  assert.equal(h.children.length, 2);
  assert.ok(!String(prepared.stdinWrites.join("")).includes("play"));
  const spawned = h.children[1];
  assert.equal(spawned.text, GREETING);
  spawned.finish(0);
  await resultPromise;
});

test("same-key prepare spawns once; a different key discards the first", () => {
  const h = harness();
  assert.deepEqual(plain(h.speech.preparePiperSpeech(GREETING)), { prepared: true });
  assert.deepEqual(plain(h.speech.preparePiperSpeech(GREETING)), { prepared: true });
  assert.equal(h.children.length, 1);
  assert.ok(!h.children[0].killed);

  assert.deepEqual(plain(h.speech.preparePiperSpeech("A different greeting")), { prepared: true });
  assert.equal(h.children.length, 2);
  assert.equal(h.children[0].killed, true);
  assert.ok(!h.children[1].killed);
  assert.equal(h.children[1].stdinWrites[0], encodedLine("A different greeting"));
});

test("helper, sapi, missing Piper, non-win32, empty text, and oversize text refuse without spawning", () => {
  const helper = harness();
  assert.deepEqual(plain(helper.speech.preparePiperSpeech(GREETING, { speakerRole: "helper" })), {
    prepared: false,
    reason: "helper_speaker",
  });
  assert.equal(helper.children.length, 0);

  const sapi = harness();
  assert.deepEqual(plain(sapi.speech.preparePiperSpeech(GREETING, { backend: "sapi" })), {
    prepared: false,
    reason: "sapi_backend",
  });
  assert.equal(sapi.children.length, 0);

  const missing = harness({ existsSync: () => false });
  assert.deepEqual(plain(missing.speech.preparePiperSpeech(GREETING)), {
    prepared: false,
    reason: "piper_unavailable",
  });
  assert.equal(missing.children.length, 0);

  const unix = harness({ platform: "linux" });
  assert.deepEqual(plain(unix.speech.preparePiperSpeech(GREETING)), {
    prepared: false,
    reason: "unsupported_platform",
  });
  assert.equal(unix.children.length, 0);

  const empty = harness();
  assert.deepEqual(plain(empty.speech.preparePiperSpeech("   ")), {
    prepared: false,
    reason: "empty_text",
  });
  assert.equal(empty.children.length, 0);

  const oversize = harness();
  const longText = "word ".repeat(600);
  assert.deepEqual(plain(oversize.speech.preparePiperSpeech(longText)), {
    prepared: false,
    reason: "text_too_long",
  });
  assert.equal(oversize.children.length, 0);
});

test("unprepared Piper still spawns the cold script and ends stdin with the message", async () => {
  const h = harness();
  const resultPromise = h.speech.speakText(GREETING);
  await flush();
  assert.equal(h.children.length, 1);
  assert.equal(h.children[0].text, GREETING);
  assert.match(h.children[0].script, /OPENWHISPR_PIPER_READY:/);
  assert.doesNotMatch(h.children[0].script, /OPENWHISPR_PIPER_ARMED:/);
  h.children[0].finish(0);
  assert.deepEqual(plain(await resultPromise), { success: true, backend: "piper" });
});

// A stub "piper" copies a silent PCM WAV, so the real armed script can run.
// These tests never send "play": that would open an audio device.
function armedScriptFixture(durationMs = 250) {
  const h = harness();
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-armed-piper-"));
  const templateWav = path.join(fixtureDir, "src.wav");
  const wavPath = path.join(fixtureDir, "armed-out.wav");
  const voicePath = path.join(fixtureDir, "voice.onnx");
  const stubJs = path.join(fixtureDir, "piper-stub.js");
  const stubCmd = path.join(fixtureDir, "piper.cmd");
  // Header plus its declared (silent) PCM data; a bare header is incomplete.
  fs.writeFileSync(
    templateWav,
    Buffer.concat([pcmWave(durationMs), Buffer.alloc(durationMs * 32)])
  );
  fs.writeFileSync(voicePath, "");
  fs.writeFileSync(
    stubJs,
    [
      "const fs = require('fs');",
      "const out = process.argv.find((value, index, argv) => argv[index - 1] === '--output_file');",
      "if (!out) process.exit(1);",
      `fs.copyFileSync(${JSON.stringify(templateWav)}, out);`,
    ].join("\n")
  );
  fs.writeFileSync(stubCmd, `@echo off\r\n"${process.execPath}" "${stubJs}" %*\r\n`);
  return {
    wavPath,
    encoded: Buffer.from(GREETING, "utf8").toString("base64"),
    script: h.speech.buildArmedPiperSpeechScript({
      piperPath: stubCmd,
      voicePath,
      wavPath,
      volume: 85,
      parentPid: process.pid,
      outputDevice: "",
      armTimeoutMs: 5000,
    }),
    cleanup() {
      for (const file of [wavPath, templateWav, voicePath, stubJs, stubCmd]) {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      }
      fs.rmdirSync(fixtureDir);
    },
  };
}

test(
  "armed PowerShell script synthesizes then waits; EOF does not play",
  { skip: process.platform !== "win32" },
  () => {
    const fixture = armedScriptFixture();
    try {
      const output = spawnSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", fixture.script],
        {
          encoding: "utf8",
          windowsHide: true,
          timeout: 30000,
          input: `${fixture.encoded}\n`,
        }
      );
      assert.equal(
        output.status,
        0,
        output.stderr || output.error?.message || "armed script should exit 0"
      );
      assert.match(output.stdout, /OPENWHISPR_PIPER_ARMED:250\b/);
      assert.doesNotMatch(output.stdout, /OPENWHISPR_PIPER_READY/);
      assert.doesNotMatch(output.stdout, /OPENWHISPR_PIPER_PLAYING/);
      assert.equal(fs.existsSync(fixture.wavPath), false);
    } finally {
      fixture.cleanup();
    }
  }
);

test(
  "armed PowerShell script stops waiting at its arm timeout while stdin stays open",
  { skip: process.platform !== "win32" },
  async () => {
    const fixture = armedScriptFixture();
    try {
      let armedAt = null;
      const started = Date.now();
      const { code, stdout } = await new Promise((resolve) => {
        const child = spawn(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", fixture.script],
          {
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"],
          }
        );
        let text = "";
        child.stdout.on("data", (data) => {
          text += data.toString("utf8");
          if (armedAt === null && text.includes("OPENWHISPR_PIPER_ARMED:")) armedAt = Date.now();
        });
        child.on("close", (exitCode) => resolve({ code: exitCode, stdout: text }));
        // A stalled parent: send the text, then neither "play" nor EOF.
        child.stdin.write(`${fixture.encoded}\n`);
        setTimeout(() => child.stdin.end(), 20000).unref();
      });
      const finished = Date.now();
      assert.equal(code, 0);
      assert.match(stdout, /OPENWHISPR_PIPER_ARMED:250\b/);
      assert.doesNotMatch(stdout, /OPENWHISPR_PIPER_READY/);
      assert.ok(armedAt !== null);
      const waited = finished - armedAt;
      assert.ok(
        waited >= 4000 && waited < 9000,
        `arm wait lasted ${waited} ms (started ${armedAt - started} ms in)`
      );
      assert.equal(fs.existsSync(fixture.wavPath), false);
    } finally {
      fixture.cleanup();
    }
  }
);
