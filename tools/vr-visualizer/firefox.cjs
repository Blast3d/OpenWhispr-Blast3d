"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { performance } = require("node:perf_hooks");

const KEYS = new Set(["Enter", "Backspace", "Tab", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
const CAPTURE_ERROR = "Firefox capture is unavailable. Keep its window open and restored, then reopen this panel.";
const failure = code => Object.assign(new Error(code), { code });

function inputCommand(data) {
  const exact = names => data && typeof data === "object" && !Array.isArray(data) &&
    Object.keys(data).length === names.length && names.every(name => Object.hasOwn(data, name));
  if (data?.type === "click" && exact(["type", "x", "y"]) && [data.x, data.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
    return `click\t${data.x}\t${data.y}`;
  }
  if (data?.type === "scroll" && exact(["type", "delta"]) && Number.isInteger(data.delta) && Math.abs(data.delta) <= 720) return `scroll\t${data.delta}`;
  if (data?.type === "key" && exact(["type", "key"]) && KEYS.has(data.key)) return `key\t${data.key}`;
  if (data?.type === "text" && exact(["type", "text"]) && typeof data.text === "string" && data.text.length >= 1 && data.text.length <= 256 &&
      !/[\u0000-\u001f\u007f]/u.test(data.text) && !/[\ud800-\udfff]/u.test(data.text)) {
    let encoded = "";
    for (let index = 0; index < data.text.length; index++) encoded += data.text.charCodeAt(index).toString(16).padStart(4, "0");
    return `text\t${encoded}`;
  }
  throw failure("firefox_input_invalid");
}

function createFirefox(options = {}) {
  const rootDir = path.resolve(options.rootDir || path.join(__dirname, "../.."));
  const binary = options.helperPath || path.join(rootDir, "output/vr-recorder-bin/firefox-window.exe");
  const files = options.fs || fs, io = files.promises || files;
  const spawnProcess = options.spawn || spawn, now = options.now || (() => performance.now());
  const timers = options.timers || { setTimeout, clearTimeout };
  const temporaryRoot = path.resolve(options.tempRoot || os.tmpdir());
  const requestTimeout = options.requestTimeoutMs || 3500, startTimeout = options.startTimeoutMs || 12000, stopTimeout = options.stopTimeoutMs || 800;
  let state = "closed", width = 0, height = 0, error = null, frameSequence = 0;
  let current = null, opening = null, closing = null, disposed = false, generation = 0;

  function status() { return Object.freeze({ state, width, height, error, frameSequence }); }
  function diagnostic(code) { try { options.onDiagnostic?.({ type: "firefox", code }); } catch {} }
  function delay(promise, milliseconds, code) {
    return new Promise((resolve, reject) => {
      const timer = timers.setTimeout(() => reject(failure(code)), milliseconds);
      Promise.resolve(promise).then(value => { timers.clearTimeout(timer); resolve(value); }, cause => { timers.clearTimeout(timer); reject(cause); });
    });
  }
  function fail(record, code = "firefox_capture_unavailable") {
    record.rejectReady(failure(code));
    for (const pending of record.pending.values()) { timers.clearTimeout(pending.timer); pending.reject(failure(code)); }
    record.pending.clear();
    if (record === current && !record.stopping) { state = "error"; error = CAPTURE_ERROR; diagnostic(code); }
    if (!record.closed && !record.stopping) { try { record.child?.kill(); } catch {} }
    if (!record.stopping) void release(record);
  }
  function parse(record, chunk) {
    record.buffer += String(chunk);
    if (record.buffer.length > 16384) { record.buffer = ""; fail(record); return; }
    for (;;) {
      const index = record.buffer.indexOf("\n"); if (index < 0) break;
      const line = record.buffer.slice(0, index); record.buffer = record.buffer.slice(index + 1);
      if (!line.trim()) continue;
      let event;
      try { event = JSON.parse(line); } catch { fail(record); return; }
      if (event?.type === "ready" && !record.readyReceived && Number.isInteger(event.width) && Number.isInteger(event.height) &&
          event.width > 0 && event.height > 0 && event.width <= 16384 && event.height <= 16384) {
        record.readyReceived = true; record.resolveReady(); continue;
      }
      if (event?.type === "error" && !event.id) { fail(record); return; }
      const pending = record.pending.get(event?.id);
      if (!pending || !["frame", "ok", "status", "error"].includes(event.type)) { fail(record); return; }
      record.pending.delete(event.id); timers.clearTimeout(pending.timer);
      if (event.type === "error") {
        const code = event.code === "firefox_minimized" ? "firefox_minimized" : "firefox_capture_unavailable";
        pending.reject(failure(code)); fail(record, code); return;
      }
      if (event.type !== pending.expected) { pending.reject(failure("firefox_capture_unavailable")); fail(record); return; }
      pending.resolve(event);
    }
  }
  function request(record, command, expected) {
    if (record !== current || record.closed || record.stopping || state === "error") return Promise.reject(failure("firefox_closed"));
    if (record.pending.size >= 8) return Promise.reject(failure("firefox_busy"));
    return new Promise((resolve, reject) => {
      const id = ++record.id;
      const timer = timers.setTimeout(() => { fail(record); }, requestTimeout);
      record.pending.set(id, { resolve, reject, timer, expected });
      try { record.child.stdin.write(`${id}\t${command}\n`, cause => { if (cause) fail(record); }); }
      catch { fail(record); }
    });
  }
  async function removeTemporary(record) {
    if (!record.directory) return;
    // Delete only the exact directory made by mkdtemp under the configured parent.
    const directory = path.resolve(record.directory);
    if (path.dirname(directory) !== temporaryRoot || !path.basename(directory).startsWith("openwhispr-firefox-")) return;
    try { await io.rm(directory, { recursive: true, force: true }); } catch { diagnostic("firefox_cleanup_failed"); }
  }
  async function release(record) {
    if (!record) return;
    if (record.releasing) return record.releasing;
    record.releasing = (async () => {
      record.stopping = true;
      for (const pending of record.pending.values()) { timers.clearTimeout(pending.timer); pending.reject(failure("firefox_closed")); }
      record.pending.clear(); record.rejectReady(failure("firefox_closed"));
      if (record.child && !record.closed) {
        try { record.child.stdin.end(`${++record.id}\tquit\n`); } catch {}
        try { await delay(record.closedPromise, stopTimeout, "firefox_stop_timeout"); }
        catch {
          try { record.child.kill(); } catch {}
          try { await delay(record.closedPromise, stopTimeout, "firefox_stop_timeout"); } catch { diagnostic("firefox_stop_timeout"); }
        }
      }
      await removeTemporary(record);
    })();
    return record.releasing;
  }
  function capture(record) {
    if (record.capture) return record.capture;
    if (record.frame && now() - record.frameAt < 125) return Promise.resolve(record.frame);
    record.capture = (async () => {
      const event = await request(record, "frame", "frame");
      if (!Number.isInteger(event.width) || !Number.isInteger(event.height) || event.width < 1 || event.height < 1 ||
          event.width > 1280 || event.height > 1280 || !Number.isSafeInteger(event.sequence) || event.sequence <= record.sequence) throw failure("firefox_capture_unavailable");
      const info = await io.stat(record.filename);
      if (!info.isFile() || info.size < 4 || info.size > 5 * 1024 * 1024) throw failure("firefox_capture_unavailable");
      const bytes = await io.readFile(record.filename);
      if (bytes.length !== info.size || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) throw failure("firefox_capture_unavailable");
      if (record !== current || record.stopping) throw failure("firefox_closed");
      record.sequence = event.sequence; record.frameAt = now();
      record.frame = { bytes, width: event.width, height: event.height, sequence: event.sequence };
      width = event.width; height = event.height; frameSequence = event.sequence;
      diagnostic(`capture_${event.method === "wgc" ? "wgc" : "printwindow"}`);
      return record.frame;
    })().catch(cause => {
      if (record === current && !record.stopping) fail(record);
      throw failure(["firefox_closed", "firefox_minimized", "firefox_busy"].includes(cause?.code) ? cause.code : "firefox_capture_unavailable");
    }).finally(() => { record.capture = null; });
    return record.capture;
  }
  function open() {
    if (disposed) return Promise.reject(failure("disposed"));
    if (state === "open") return Promise.resolve(status());
    if (opening) return opening;
    const ticket = ++generation;
    state = "opening"; error = null; width = height = frameSequence = 0;
    opening = (async () => {
      if (closing) await closing;
      if (current) { const previous = current; current = null; await release(previous); }
      const record = { child: null, directory: null, pending: new Map(), buffer: "", id: 0, sequence: 0, closed: false, stopping: false };
      record.ready = new Promise((resolve, reject) => { record.resolveReady = resolve; record.rejectReady = reject; });
      record.ready.catch(() => {});
      record.closedPromise = new Promise(resolve => { record.resolveClosed = resolve; });
      try {
        record.directory = await io.mkdtemp(path.join(temporaryRoot, "openwhispr-firefox-"));
        record.filename = path.join(record.directory, "frame.jpg");
        if (ticket !== generation || disposed) throw failure("firefox_closed");
        current = record;
        const args = [record.filename]; if (options.existingOnly) args.push("--existing-only");
        record.child = spawnProcess(binary, args, { windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"] });
        record.child.stdin.on("error", () => { if (!record.stopping) fail(record); });
        record.child.stdout.on("data", chunk => parse(record, chunk));
        record.child.stderr.on("data", () => {});
        record.child.once("error", () => { record.closed = true; record.resolveClosed(); fail(record); });
        record.child.once("close", () => { record.closed = true; record.resolveClosed(); if (!record.stopping) fail(record); });
        await delay(record.ready, startTimeout, "firefox_capture_unavailable");
        await capture(record);
        if (ticket !== generation || disposed) throw failure("firefox_closed");
        state = "open"; error = null; return status();
      } catch (cause) {
        await release(record);
        if (current === record) current = null;
        if (ticket === generation && !disposed) { state = "error"; error = CAPTURE_ERROR; }
        throw failure(cause?.code === "firefox_closed" ? "firefox_closed" : "firefox_capture_unavailable");
      }
    })().finally(() => { opening = null; });
    return opening;
  }
  async function frame() {
    if (state !== "open" || !current) throw failure("firefox_closed");
    return capture(current);
  }
  async function input(data) {
    const command = inputCommand(data);
    if (state !== "open" || !current) throw failure("firefox_closed");
    await request(current, command, "ok"); return { accepted: true };
  }
  function close() {
    ++generation; state = "closed"; error = null; width = height = frameSequence = 0;
    if (closing) return closing;
    const record = current; current = null;
    const pendingOpen = opening;
    closing = (async () => { await release(record); if (pendingOpen) { try { await pendingOpen; } catch {} } return status(); })().finally(() => { closing = null; });
    return closing;
  }
  async function dispose() { disposed = true; await close(); }
  return { status, open, frame, input, close, dispose };
}

module.exports = { createFirefox };
