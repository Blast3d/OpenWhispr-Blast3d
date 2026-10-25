"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { finished } = require("node:stream/promises");

const AUDIO = "system-and-microphone";
const SAFE_ERRORS = new Set([
  "dependency_missing", "recording_start_failed", "system_audio_unavailable", "microphone_unavailable",
  "headset_capture_unavailable", "recording_audio_missing", "recording_stop_failed", "recording_mux_failed",
  "recording_output_unavailable", "disposed",
]);
const failure = code => Object.assign(new Error(code), { code });
const safeCode = (error, fallback) => SAFE_ERRORS.has(error?.code) ? error.code : fallback;

function createRecorder(options = {}) {
  const rootDir = path.resolve(options.rootDir || path.join(__dirname, "../.."));
  const outputDir = path.resolve(options.outputDir || path.join(rootDir, "output/vr-recordings"));
  const nativeDir = path.join(rootDir, "output/vr-recorder-bin");
  const files = options.fs || fs, io = files.promises || files;
  const spawnProcess = options.spawn || spawn, now = options.now || Date.now;
  const timers = options.timers || { setTimeout, clearTimeout };
  const pid = options.pid || process.pid;
  const maxSeconds = Math.max(1, Math.min(1800, Number.isFinite(options.maxSeconds) ? Math.floor(options.maxSeconds) : 1800));
  const startTimeout = options.startTimeoutMs || 10000, stopTimeout = options.stopTimeoutMs || 20000;
  const muxTimeout = options.muxTimeoutMs || 60000;
  let ffmpegPath = options.ffmpegPath;
  if (ffmpegPath === undefined) {
    try { ffmpegPath = require("ffmpeg-static"); } catch { ffmpegPath = null; }
  }
  const binaries = {
    system: options.systemAudioPath || path.join(nativeDir, "system-audio.exe"),
    microphone: options.microphonePath || path.join(nativeDir, "microphone.exe"),
    video: options.videoPath || path.join(nativeDir, "headset-video.exe"),
  };
  let state = "idle", startedAt = null, elapsedMs = 0, filename = null, error = null;
  let job = null, starting = null, stopping = null, disposing = null, disposed = false;

  function status() {
    return Object.freeze({ state, startedAt, elapsedMs: state === "recording" && startedAt ? Math.max(0, now() - Date.parse(startedAt)) : elapsedMs,
      filename, error, audio: AUDIO });
  }
  function diagnostic(type, code) {
    try { options.onDiagnostic?.({ type, ...(code ? { code } : {}) }); } catch {}
  }
  const delay = (promise, milliseconds, code, onTimeout) => new Promise((resolve, reject) => {
    const timer = timers.setTimeout(() => {
      try { onTimeout?.(); } catch {}
      reject(failure(code));
    }, milliseconds);
    Promise.resolve(promise).then(value => { timers.clearTimeout(timer); resolve(value); }, cause => { timers.clearTimeout(timer); reject(cause); });
  });
  const helperError = label => ({ system: "system_audio_unavailable", microphone: "microphone_unavailable", video: "headset_capture_unavailable", mux: "recording_mux_failed" })[label];
  function failJob(current, code) {
    if (!current.failure) current.failure = code;
    if (current === job && state === "recording" && !current.stopRequested) void stop();
  }
  function managed(current, label, binary, args, eventChannel = "stdout") {
    let resolveReady, rejectReady, resolveClosed;
    const record = { label, child: null, closed: false, result: null, started: null, complete: null, stderr: "", pending: "" };
    record.ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    record.ready.catch(() => {});
    record.closedPromise = new Promise(resolve => { resolveClosed = resolve; });
    const child = spawnProcess(binary, args, { windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"] });
    record.child = child; current.children.push(record);
    child.stdin?.on("error", () => {});
    const protocol = chunk => {
      record.pending += String(chunk);
      if (record.pending.length > 32768) { rejectReady(failure(helperError(label))); failJob(current, helperError(label)); record.pending = ""; return; }
      for (;;) {
        const newline = record.pending.indexOf("\n"); if (newline < 0) break;
        const line = record.pending.slice(0, newline).trim(); record.pending = record.pending.slice(newline + 1);
        if (!line) continue;
        let event; try { event = JSON.parse(line); } catch { continue; }
        if (event.type === "error") {
          rejectReady(failure(helperError(label))); failJob(current, helperError(label));
        } else if (event.type === (label === "system" ? "start" : "started") && !record.started) {
          const receipt = now(), timestamp = label === "system" ? receipt : event.startedAtMs;
          if (!Number.isFinite(timestamp) || timestamp < 0 || timestamp > receipt + 5000 || timestamp < receipt - 60000) {
            rejectReady(failure(helperError(label))); failJob(current, helperError(label)); continue;
          }
          record.started = { startedAtMs: timestamp, sampleRate: event.sampleRate, channels: event.channels };
          resolveReady(record.started);
        } else if (event.type === "complete") {
          record.complete = { frames: event.frames, durationMs: event.durationMs };
        }
      }
    };
    if (label !== "mux") child[eventChannel]?.on("data", protocol);
    child.stderr?.on("data", chunk => { record.stderr = (record.stderr + String(chunk)).slice(-8192); });
    child.once("error", () => { rejectReady(failure(helperError(label))); failJob(current, helperError(label)); });
    child.once("close", (code, signal) => {
      record.closed = true; record.result = { code, signal }; resolveClosed(record.result);
      if (!record.started && label !== "mux") rejectReady(failure(helperError(label)));
      if (current === job && state === "recording" && !current.stopRequested) {
        if (code !== 0 || (label !== "system" && !record.complete)) failJob(current, helperError(label));
        else if (label === "system") failJob(current, "system_audio_unavailable");
        else void stop();
      }
    });
    return record;
  }
  function requestStop(record) {
    if (record.closed) return;
    try { record.child.stdin?.end("stop\n"); } catch {}
  }
  async function stopChild(record) {
    if (record.closed) return;
    requestStop(record);
    try { await delay(record.closedPromise, stopTimeout, "recording_stop_failed", () => record.child.kill()); }
    catch (cause) {
      if (!record.closed) {
        try { await delay(record.closedPromise, 2000, "recording_stop_failed"); } catch {}
      }
      throw cause;
    }
  }
  function ownPath(current, suffix) {
    const result = path.join(outputDir, current.basename + suffix);
    if (path.dirname(result) !== outputDir) throw failure("recording_output_unavailable");
    return result;
  }
  async function ensureOutput() {
    try {
      await io.mkdir(outputDir, { recursive: true });
      const actual = await io.realpath(outputDir);
      const expected = options.outputDir ? outputDir : path.join(await io.realpath(rootDir), "output/vr-recordings");
      const normalized = value => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
      if (normalized(actual) !== normalized(expected)) throw failure("recording_output_unavailable");
    } catch { throw failure("recording_output_unavailable"); }
  }
  async function clean(current) {
    for (const target of current.temporary) {
      try { await io.unlink(target); } catch (cause) { if (cause.code !== "ENOENT") diagnostic("cleanup-failed", "recording_output_unavailable"); }
    }
  }
  async function writeFailure(current, code) {
    const receipt = { id: current.basename, state: "error", error: code,
      elapsedMs: startedAt ? Math.max(0, now() - Date.parse(startedAt)) : Math.max(0, now() - current.createdAt),
      audio: AUDIO, sources: Object.fromEntries(current.children.map(record => [record.label,
        { started: !!record.started, exitCode: Number.isInteger(record.result?.code) ? record.result.code : null }])) };
    try {
      await ensureOutput();
      await io.writeFile(ownPath(current, ".failure.json"), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    } catch { diagnostic("failure-receipt-unavailable", "recording_output_unavailable"); }
  }
  async function stopCaptures(current) {
    if (current.limitTimer) timers.clearTimeout(current.limitTimer);
    const results = await Promise.allSettled(current.children.filter(record => record.label !== "mux").map(stopChild));
    const rejected = results.find(result => result.status === "rejected");
    if (current.sinkDone) {
      try { await delay(current.sinkDone, stopTimeout, "recording_stop_failed", () => current.sink?.destroy()); }
      catch (cause) { if (!rejected) throw cause; }
    }
    if (rejected) throw rejected.reason;
  }
  async function dependencies() {
    for (const binary of [...Object.values(binaries), ffmpegPath]) {
      if (typeof binary !== "string" || !binary) throw failure("dependency_missing");
      try { if (!(await io.stat(binary)).isFile()) throw failure("dependency_missing"); }
      catch { throw failure("dependency_missing"); }
    }
  }
  const cancelled = current => current.stopRequested || disposed;
  const ready = record => delay(record.ready, startTimeout, helperError(record.label));

  function start() {
    if (disposed) return Promise.resolve(Object.freeze({ ...status(), state: "error", error: "disposed" }));
    if (starting) return starting;
    if (stopping) return stopping;
    if (state === "recording") return Promise.resolve(status());
    state = "starting"; startedAt = null; elapsedMs = 0; filename = null; error = null;
    const current = { basename: "headset-" + new Date(now()).toISOString().replace(/[:.]/g, "-") + "-" + randomBytes(8).toString("hex"),
      createdAt: now(), children: [], temporary: [], stopRequested: false, failure: null, systemBytes: 0, sink: null, sinkDone: null, published: false };
    job = current;
    for (const [key, suffix] of Object.entries({ videoFile: ".video.tmp.mp4", systemFile: ".system.tmp.pcm", microphoneFile: ".microphone.tmp.wav", encoderFile: ".encoder.tmp.log", muxFile: ".mux.tmp.mp4", metadataFile: ".capture.json" })) {
      current[key] = ownPath(current, suffix); current.temporary.push(current[key]);
    }
    current.finalFile = ownPath(current, ".mp4");
    starting = (async () => {
      try {
        await dependencies(); if (cancelled(current)) throw failure("recording_start_failed");
        await ensureOutput(); if (cancelled(current)) throw failure("recording_start_failed");
        current.sink = files.createWriteStream(current.systemFile, { flags: "wx", mode: 0o600 });
        current.sinkDone = finished(current.sink); current.sinkDone.catch(() => {});
        current.sink.on("error", () => failJob(current, "system_audio_unavailable"));
        current.system = managed(current, "system", binaries.system, ["start", "--exclude-pid", String(pid), "--sample-rate", "48000"], "stderr");
        current.system.child.stdout.on("data", chunk => { current.systemBytes += chunk.length; });
        current.system.child.stdout.pipe(current.sink);
        await ready(current.system); if (cancelled(current)) throw failure("recording_start_failed");
        if (current.failure) throw failure(current.failure);
        current.microphone = managed(current, "microphone", binaries.microphone, [current.microphoneFile, String(maxSeconds)]);
        await ready(current.microphone); if (cancelled(current)) throw failure("recording_start_failed");
        if (current.failure) throw failure(current.failure);
        current.video = managed(current, "video", binaries.video, [ffmpegPath, current.videoFile, current.encoderFile, String(maxSeconds)]);
        const video = await ready(current.video); if (cancelled(current)) throw failure("recording_start_failed");
        if (current.failure) throw failure(current.failure);
        startedAt = new Date(video.startedAtMs).toISOString(); state = "recording";
        current.limitTimer = timers.setTimeout(() => { if (job === current) void stop(); }, maxSeconds * 1000);
        current.limitTimer?.unref?.(); diagnostic("recording");
        if (current.children.some(record => record.closed)) queueMicrotask(() => { if (job === current) void stop(); });
        return status();
      } catch (cause) {
        if (current.sink && !current.system) current.sink.end();
        try { await stopCaptures(current); } catch {}
        await clean(current);
        state = cancelled(current) ? "idle" : "error"; error = state === "error" ? safeCode(cause, "recording_start_failed") : null;
        if (error) await writeFailure(current, error);
        startedAt = null; elapsedMs = 0; diagnostic(state, error); return status();
      }
    })().finally(() => { starting = null; });
    return starting;
  }
  function audioFilter(index, timestamp, videoTimestamp, name) {
    const offset = (timestamp - videoTimestamp) / 1000;
    const trim = Math.max(0, -offset).toFixed(6), pad = Math.max(0, Math.round(offset * 1000));
    return `[${index}:a]atrim=start=${trim},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${pad}:all=1,apad[${name}]`;
  }
  async function mux(current) {
    if (current.failure) throw failure(current.failure);
    for (const record of [current.system, current.microphone, current.video]) {
      if (!record?.started || !record.closed || record.result?.code !== 0) throw failure(helperError(record?.label) || "recording_stop_failed");
    }
    const video = current.video.complete, mic = current.microphone.complete;
    if (!video || !Number.isSafeInteger(video.frames) || video.frames <= 0 || !Number.isFinite(video.durationMs) || video.durationMs <= 0 || video.durationMs > maxSeconds * 1000 + 1000)
      throw failure("headset_capture_unavailable");
    const [systemStat, microphoneStat, videoStat] = await Promise.all([current.systemFile, current.microphoneFile, current.videoFile].map(file => io.stat(file)));
    if (systemStat.size < 2 || systemStat.size !== current.systemBytes || systemStat.size % 2 || microphoneStat.size <= 44 || !mic || !Number.isFinite(mic.frames) || mic.frames <= 0)
      throw failure("recording_audio_missing");
    const systemDuration = systemStat.size / 96, micDuration = mic.durationMs;
    const begin = current.video.started.startedAtMs;
    if (!Number.isFinite(micDuration) || micDuration <= 0 || current.system.started.startedAtMs + systemDuration <= begin || current.microphone.started.startedAtMs + micDuration <= begin || videoStat.size < 32)
      throw failure("recording_audio_missing");
    const filter = audioFilter(1, current.system.started.startedAtMs, begin, "system") + ";" +
      audioFilter(2, current.microphone.started.startedAtMs, begin, "microphone") + ";" +
      "[system][microphone]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95[mixed]";
    const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", current.videoFile,
      "-f", "s16le", "-ar", "48000", "-ac", "1", "-i", current.systemFile, "-i", current.microphoneFile,
      "-filter_complex", filter, "-map", "0:v:0", "-map", "[mixed]", "-c:v", "copy", "-c:a", "aac",
      "-ar", "48000", "-b:a", "192k", "-t", (video.durationMs / 1000).toFixed(6), "-movflags", "+faststart", "-y", current.muxFile];
    const encoder = managed(current, "mux", ffmpegPath, args); encoder.child.stdin?.end();
    let result;
    try { result = await delay(encoder.closedPromise, muxTimeout, "recording_mux_failed", () => encoder.child.kill()); }
    catch (cause) {
      if (!encoder.closed) {
        try { await delay(encoder.closedPromise, 2000, "recording_mux_failed"); } catch {}
      }
      throw cause;
    }
    if (result.code !== 0) throw failure("recording_mux_failed");
    const output = await io.stat(current.muxFile); if (!output.isFile() || output.size < 32) throw failure("recording_output_unavailable");
    const readable = await io.open(current.muxFile, "r");
    try { const header = Buffer.alloc(12); const read = await readable.read(header, 0, 12, 0); if (read.bytesRead < 12 || header.toString("ascii", 4, 8) !== "ftyp") throw failure("recording_output_unavailable"); }
    finally { await readable.close(); }
    const metadata = { durationMs: video.durationMs, frames: video.frames, audio: AUDIO,
      system: { sampleRate: 48000, channels: 1, bytes: systemStat.size, startedAtMs: current.system.started.startedAtMs },
      microphone: { sampleRate: current.microphone.started.sampleRate, channels: current.microphone.started.channels, frames: mic.frames, bytes: microphoneStat.size, startedAtMs: current.microphone.started.startedAtMs },
      video: { startedAtMs: begin, bytes: videoStat.size } };
    await io.writeFile(current.metadataFile, JSON.stringify(metadata, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    await io.rename(current.muxFile, current.finalFile); current.published = true;
    current.temporary = current.temporary.filter(file => file !== current.metadataFile);
    elapsedMs = video.durationMs; filename = path.basename(current.finalFile); state = "saved"; error = null; diagnostic("saved");
  }
  function stop() {
    if (stopping) return stopping;
    if (!job || !["starting", "recording", "stopping"].includes(state)) return Promise.resolve(status());
    const current = job; current.stopRequested = true;
    for (const record of current.children) if (record.label !== "mux") requestStop(record);
    stopping = (async () => {
      if (starting) await starting;
      if (state !== "recording") return status();
      state = "stopping"; elapsedMs = startedAt ? Math.max(0, now() - Date.parse(startedAt)) : 0;
      try { await stopCaptures(current); await mux(current); }
      catch (cause) { state = "error"; error = safeCode(cause, "recording_stop_failed"); filename = null; await writeFailure(current, error); diagnostic("error", error); }
      finally { await clean(current); }
      return status();
    })().finally(() => { stopping = null; });
    return stopping;
  }
  function dispose() {
    if (disposing) return disposing;
    disposed = true; disposing = stop(); return disposing;
  }
  return { start, stop, status, dispose };
}

module.exports = { createRecorder };
