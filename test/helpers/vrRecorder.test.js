const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { spawn: realSpawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { createRecorder } = require("../../tools/vr-visualizer/recorder.cjs");

const flush = () => new Promise(setImmediate);
const baseTime = 1792875600000;
function mp4() { const value = Buffer.alloc(128); value.writeUInt32BE(24); value.write("ftyp", 4); value.write("isom", 8); return value; }
async function fixture(t, behavior = {}) {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "vr-recorder-test-"));
  const native = path.join(root, "output/vr-recorder-bin"), output = path.join(root, "output/vr-recordings");
  await fs.promises.mkdir(native, { recursive: true });
  for (const name of ["system-audio.exe", "microphone.exe", "headset-video.exe", "ffmpeg.exe"]) await fs.promises.writeFile(path.join(native, name), "fixture");
  const launched = [], pending = {}, diagnostics = []; let timestamp = baseTime;
  function spawn(binary, args, options) {
    const label = binary === behavior.ffmpegBinary ? "mux" : ({ "system-audio.exe": "system", "microphone.exe": "microphone", "headset-video.exe": "video", "ffmpeg.exe": "mux" })[path.basename(binary)];
    assert.ok(label, "known executable");
    if (behavior.spawnThrows === label) throw Error("private path and native failure");
    if (label === "mux" && behavior.ffmpegBinary) {
      const child = realSpawn(binary, args, options); launched.push({ label, binary, args, options, child }); return child;
    }
    const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    const record = { label, binary, args, options, child, killed: 0, closed: false }; launched.push(record);
    const close = (code = 0) => {
      if (record.closed) return; record.closed = true; child.stdout.end(); child.stderr.end(); child.emit("close", code, null);
    };
    const complete = () => {
      if (record.closed) return;
      if (label === "video" || label === "microphone") child.stdout.write(JSON.stringify({ type: "complete", frames: label === "video" ? 24 : 48000, durationMs: behavior.durationMs || 1000 }) + "\n");
      close(0);
    };
    record.complete = complete; record.close = close;
    child.kill = () => { record.killed++; close(1); return true; };
    child.stdin.on("finish", () => {
      if (label === "mux" || behavior.stopHangs === label) return;
      queueMicrotask(complete);
    });
    const begin = () => {
      if (record.closed) return;
      if (behavior.errorAtStart === label) { child.emit("error", Error("private native exception")); close(1); return; }
      if (label === "system") {
        child.stderr.write(JSON.stringify({ type: "start" }) + "\n");
        if (!behavior.emptySystem) child.stdout.write(behavior.systemFixture || Buffer.alloc(96000));
      } else if (label === "microphone") {
        fs.writeFileSync(args[0], behavior.microphoneFixture || Buffer.alloc(behavior.emptyMicrophone ? 44 : 96044));
        child.stdout.write(JSON.stringify({ type: "started", startedAtMs: baseTime + (behavior.micOffset ?? 100), sampleRate: 48000, channels: 1, device: "Synthetic microphone" }) + "\n");
      } else if (label === "video") {
        fs.writeFileSync(args[1], behavior.videoFixture || mp4()); fs.writeFileSync(args[2], "synthetic encoder log");
        child.stdout.write(JSON.stringify({ type: "started", startedAtMs: baseTime + 200, fps: 24, width: 1600, height: 1342 }) + "\n");
      } else {
        if (behavior.muxHangs) return;
        if (!behavior.muxFails) fs.writeFileSync(args.at(-1), behavior.badMux ? Buffer.alloc(128) : mp4());
        close(behavior.muxFails ? 1 : 0);
      }
    };
    if (behavior.holdStart === label) pending[label] = begin; else queueMicrotask(begin);
    return child;
  }
  const recorder = createRecorder({ rootDir: root, outputDir: output, ffmpegPath: behavior.ffmpegBinary || path.join(native, "ffmpeg.exe"),
    spawn, now: () => timestamp, pid: 8765, maxSeconds: behavior.maxSeconds || 60,
    startTimeoutMs: 100, stopTimeoutMs: 20, muxTimeoutMs: behavior.ffmpegBinary ? 10000 : 20, timers: behavior.timers,
    onDiagnostic: event => diagnostics.push(event) });
  t.after(async () => {
    await recorder.dispose();
    const resolved = path.resolve(root);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir())); assert.ok(path.basename(resolved).startsWith("vr-recorder-test-"));
    await fs.promises.rm(resolved, { recursive: true, force: true });
  });
  return { recorder, root, native, output, launched, pending, diagnostics, setTime: value => { timestamp = value; },
    list: async () => { try { return await fs.promises.readdir(output); } catch { return []; } } };
}

async function onlyFailure(h) {
  const files = await h.list(); assert.equal(files.length, 1); assert.match(files[0], /\.failure\.json$/);
  const receipt = JSON.parse(await fs.promises.readFile(path.join(h.output, files[0]), "utf8"));
  assert.equal(receipt.state, "error"); assert.ok(!JSON.stringify(receipt).includes(h.root)); return receipt;
}

test("capture starts only on request, coalesces starts and exposes no private paths", async t => {
  const h = await fixture(t); assert.equal(h.launched.length, 0); assert.equal(h.recorder.status().state, "idle");
  const first = h.recorder.start(), second = h.recorder.start(); assert.equal(first, second);
  const status = await first; assert.equal(status.state, "recording"); assert.equal(status.audio, "system-and-microphone");
  assert.equal(status.startedAt, new Date(baseTime + 200).toISOString()); assert.equal(status.filename, null);
  assert.equal(Object.isFrozen(status), true); assert.ok(!JSON.stringify(status).includes(h.root));
  assert.deepEqual(h.launched.map(record => record.label), ["system", "microphone", "video"]);
  assert.deepEqual(h.launched[0].args, ["start", "--exclude-pid", "8765", "--sample-rate", "48000"]);
  assert.ok(h.launched.every(record => record.options.shell === false && record.options.windowsHide === true));
  assert.ok(h.launched.every(record => record.options.stdio.join() === "pipe,pipe,pipe"));
  h.setTime(baseTime + 950); assert.equal(h.recorder.status().elapsedMs, 750);
  await h.recorder.start(); assert.equal(h.launched.length, 3);
});

test("stop flushes system PCM, aligns both audio clocks, muxes video plus AAC and publishes only final files", async t => {
  const h = await fixture(t, { micOffset: 450 }); await h.recorder.start(); h.setTime(baseTime + 1200);
  const one = h.recorder.stop(), two = h.recorder.stop(); assert.equal(one, two);
  const saved = await one; assert.equal(saved.state, "saved"); assert.equal(saved.error, null); assert.equal(saved.elapsedMs, 1000);
  assert.match(saved.filename, /^headset-[\dTZ-]+-[a-f\d]{16}\.mp4$/); assert.equal(path.basename(saved.filename), saved.filename);
  const mux = h.launched.find(record => record.label === "mux"), args = mux.args;
  assert.equal(args[args.indexOf("-ac") + 1], "1", "raw loopback is mono despite its internal stereo capture format");
  assert.equal(args[args.indexOf("-c:v") + 1], "copy"); assert.equal(args[args.indexOf("-c:a") + 1], "aac");
  assert.equal(args[args.indexOf("-t") + 1], "1.000000"); assert.ok(args.includes("+faststart"));
  const filter = args[args.indexOf("-filter_complex") + 1];
  assert.match(filter, /\[1:a\]atrim=start=0\.200000/); assert.match(filter, /\[2:a\]atrim=start=0\.000000/);
  assert.match(filter, /adelay=250:all=1/); assert.match(filter, /\[system\]\[microphone\]amix=inputs=2/);
  assert.match(filter, /alimiter=/); assert.deepEqual(args.filter((value, index) => args[index - 1] === "-map"), ["0:v:0", "[mixed]"]);
  const remaining = await h.list(); assert.equal(remaining.length, 2); assert.ok(remaining.includes(saved.filename));
  assert.ok(remaining.every(name => !name.includes(".tmp.")));
  const metadata = JSON.parse(await fs.promises.readFile(path.join(h.output, remaining.find(name => name.endsWith(".json"))), "utf8"));
  assert.equal(metadata.system.bytes, 96000); assert.equal(metadata.system.channels, 1); assert.equal(metadata.microphone.frames, 48000);
  assert.equal(metadata.audio, "system-and-microphone"); assert.ok(!JSON.stringify(metadata).includes("peak"));
});

test("stop during starting cancels pending capture without launching later helpers or publishing a partial file", async t => {
  const h = await fixture(t, { holdStart: "system" });
  const started = h.recorder.start(); while (!h.pending.system) await flush();
  const stopped = h.recorder.stop(); assert.equal(stopped, h.recorder.stop());
  assert.equal((await started).state, "idle"); assert.equal((await stopped).state, "idle");
  h.pending.system(); await flush(); assert.deepEqual(h.launched.map(record => record.label), ["system"]);
  assert.deepEqual(await h.list(), []);
});

test("dispose during dependency/start work prevents a later recording and blocks future starts", async t => {
  const h = await fixture(t); const started = h.recorder.start(), disposed = h.recorder.dispose();
  assert.equal(disposed, h.recorder.dispose()); await Promise.all([started, disposed]);
  assert.equal(h.launched.length, 0); assert.equal((await h.recorder.start()).error, "disposed");
  assert.deepEqual(await h.list(), []);
});

test("start during finalization joins the existing stop instead of launching another capture", async t => {
  const h = await fixture(t, { holdStart: "mux" }); await h.recorder.start();
  const stopped = h.recorder.stop(); while (!h.pending.mux) await flush();
  assert.equal(h.recorder.status().state, "stopping"); assert.equal(h.recorder.start(), stopped);
  h.pending.mux(); assert.equal((await stopped).state, "saved"); assert.equal(h.launched.filter(record => record.label === "video").length, 1);
});

test("missing dependencies fail before any capture and return only an actionable fixed code", async t => {
  const h = await fixture(t); await fs.promises.unlink(path.join(h.native, "microphone.exe"));
  const result = await h.recorder.start(); assert.equal(result.state, "error"); assert.equal(result.error, "dependency_missing");
  assert.equal(h.launched.length, 0); assert.equal(result.filename, null); assert.ok(!JSON.stringify(result).includes(h.root));
});

test("native startup failures stop previous captures, close the PCM file and never publish video alone", async t => {
  for (const label of ["system", "microphone", "video"]) {
    await t.test(label, async t => {
      const h = await fixture(t, { errorAtStart: label }); const result = await h.recorder.start();
      assert.equal(result.state, "error"); assert.equal(result.filename, null); assert.ok(h.launched.every(record => record.closed));
      const receipt = await onlyFailure(h); assert.equal(receipt.error, result.error); assert.ok(!JSON.stringify(result).includes("private"));
    });
  }
});

test("a synchronous spawn failure closes the unopened capture pipeline without waiting for timeout", async t => {
  const h = await fixture(t, { spawnThrows: "system" });
  const result = await h.recorder.start(); assert.equal(result.state, "error"); assert.equal(result.error, "recording_start_failed");
  await onlyFailure(h);
});

test("quiet but present audio is retained, while absent or header-only audio fails closed", async t => {
  for (const option of ["emptySystem", "emptyMicrophone"]) {
    await t.test(option, async t => {
      const h = await fixture(t, { [option]: true }); await h.recorder.start(); const result = await h.recorder.stop();
      assert.equal(result.state, "error"); assert.equal(result.error, "recording_audio_missing"); assert.equal(result.filename, null);
      assert.equal(h.launched.some(record => record.label === "mux"), false); await onlyFailure(h);
    });
  }
});

test("capture stop timeout kills only the owned helper and leaves no advertised or temporary output", async t => {
  const h = await fixture(t, { stopHangs: "microphone" }); await h.recorder.start(); const result = await h.recorder.stop();
  assert.equal(result.state, "error"); assert.equal(result.error, "recording_stop_failed");
  assert.equal(h.launched.find(record => record.label === "microphone").killed, 1);
  assert.equal(h.launched.find(record => record.label === "system").killed, 0); await onlyFailure(h);
});

test("mux failures and invalid output never publish a silent or unreadable MP4", async t => {
  for (const option of ["muxFails", "muxHangs", "badMux"]) {
    await t.test(option, async t => {
      const h = await fixture(t, { [option]: true }); await h.recorder.start(); const result = await h.recorder.stop();
      assert.equal(result.state, "error"); assert.equal(result.filename, null);
      assert.equal(result.error, option === "badMux" ? "recording_output_unavailable" : "recording_mux_failed");
      await onlyFailure(h);
    });
  }
});

test("an unexpected audio-process exit stops the remaining captures instead of continuing a video-only session", async t => {
  const h = await fixture(t); await h.recorder.start();
  h.launched.find(record => record.label === "system").close(2);
  const result = await h.recorder.stop(); assert.equal(result.state, "error"); assert.equal(result.error, "system_audio_unavailable");
  assert.ok(h.launched.every(record => record.closed)); await onlyFailure(h);
});

test("maximum duration triggers one graceful stop and accepts no caller-selected output paths", async t => {
  const active = new Set(), timers = { setTimeout(fn, ms) { const value = { fn, ms, unref() {} }; active.add(value); return value; }, clearTimeout(value) { active.delete(value); } };
  const h = await fixture(t, { timers, maxSeconds: 1801 }); await h.recorder.start();
  assert.ok(h.launched.filter(record => record.label === "video" || record.label === "microphone").every(record => record.args.at(-1) === "1800"));
  const cap = [...active].find(value => value.ms === 1800000); assert.ok(cap); cap.fn();
  const result = await h.recorder.stop(); assert.equal(result.state, "saved"); assert.equal(h.launched.filter(record => record.label === "mux").length, 1);
  assert.equal(active.size, 0); assert.ok((await h.list()).every(name => !name.includes("..")));
});

test("the real FFmpeg mux retains both aligned synthetic audio sources in a decodable MP4", async t => {
  const binary = require("ffmpeg-static"), behavior = { ffmpegBinary: binary };
  const h = await fixture(t, behavior), execute = promisify(execFile);
  const video = path.join(h.root, "synthetic-video.mp4"), microphone = path.join(h.root, "synthetic-microphone.wav"), system = path.join(h.root, "synthetic-system.pcm");
  const common = ["-hide_banner", "-loglevel", "error", "-y"];
  await Promise.all([
    execute(binary, [...common, "-f", "lavfi", "-i", "color=c=black:s=32x32:r=24:d=1", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", video], { windowsHide: true }),
    execute(binary, [...common, "-f", "lavfi", "-i", "sine=frequency=400:sample_rate=48000:duration=1", "-c:a", "pcm_f32le", microphone], { windowsHide: true }),
    execute(binary, [...common, "-f", "lavfi", "-i", "sine=frequency=1000:sample_rate=48000:duration=1", "-c:a", "pcm_s16le", "-f", "s16le", system], { windowsHide: true }),
  ]);
  behavior.videoFixture = await fs.promises.readFile(video); behavior.microphoneFixture = await fs.promises.readFile(microphone); behavior.systemFixture = await fs.promises.readFile(system);
  await h.recorder.start(); const result = await h.recorder.stop(); assert.equal(result.state, "saved");
  const decoded = await execute(binary, ["-hide_banner", "-loglevel", "error", "-ss", "0.2", "-i", path.join(h.output, result.filename),
    "-map", "0:a:0", "-t", "0.4", "-f", "s16le", "-ac", "1", "-ar", "48000", "pipe:1"], { windowsHide: true, encoding: "buffer", maxBuffer: 1024 * 1024 });
  const samples = Buffer.isBuffer(decoded) ? decoded : decoded.stdout, count = samples.length / 2; assert.ok(count > 10000);
  const magnitude = frequency => {
    let sine = 0, cosine = 0;
    for (let index = 0; index < count; index++) { const sample = samples.readInt16LE(index * 2), angle = index * 2 * Math.PI * frequency / 48000; sine += sample * Math.sin(angle); cosine += sample * Math.cos(angle); }
    return Math.hypot(sine, cosine) * 2 / count;
  };
  assert.ok(magnitude(400) > 1000, "microphone tone retained"); assert.ok(magnitude(1000) > 1000, "system-playback tone retained");
});
