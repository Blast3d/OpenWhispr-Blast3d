import assert from "node:assert/strict";
import { test } from "node:test";
import { createAudioController } from "../src/audio.ts";

function environment() {
  const document = new EventTarget();
  document.hidden = false;
  const frames = new Map();
  let frameId = 0;
  let getUserMedia;
  class FakeContext {
    static instances = [];
    constructor() { this.currentTime = 0; this.state = "suspended"; this.destination = {}; this.sources = []; FakeContext.instances.push(this); }
    resume() { this.state = "running"; return Promise.resolve(); }
    close() { this.state = "closed"; return Promise.resolve(); }
    decodeAudioData() { return this.decode ? this.decode() : Promise.resolve({ duration: 10 }); }
    createAnalyser() { return { fftSize: 512, connect() {}, disconnect() {}, getFloatTimeDomainData(array) { array.fill(0.1); } }; }
    createBufferSource() {
      const source = { connect() {}, disconnect() {}, start(...args) { this.started = args; }, stop() { this.stopped = true; } };
      this.sources.push(source); return source;
    }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  }
  Object.defineProperty(globalThis, "document", { configurable: true, value: document });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices: { getUserMedia: () => getUserMedia() } } });
  globalThis.window = globalThis;
  globalThis.AudioContext = FakeContext;
  globalThis.requestAnimationFrame = (fn) => { frames.set(++frameId, fn); return frameId; };
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  const states = [];
  const controller = createAudioController((state) => states.push(state));
  return { controller, states, document, FakeContext, microphone(fn) { getUserMedia = fn; } };
}

test("phone playback pauses and resumes from the local audio clock", async () => {
  const env = environment();
  await env.controller.play(new Blob(["sample"]));
  const context = env.FakeContext.instances[0];
  assert.equal(env.states.at(-1).mode, "playing");
  context.currentTime = 3.25;
  await env.controller.pause();
  assert.equal(env.states.at(-1).currentTime, 3.25);
  assert.equal(env.states.at(-1).mode, "paused");
  context.currentTime = 9;
  await env.controller.resume();
  assert.equal(context.sources.at(-1).started[1], 3.25);
  await env.controller.dispose();
});

test("a late microphone permission grant is released after Stop listening", async () => {
  const env = environment();
  let resolve;
  let stopped = 0;
  env.microphone(() => new Promise((done) => { resolve = done; }));
  const pending = env.controller.startMicrophone();
  await new Promise(setImmediate);
  await env.controller.stopMicrophone();
  resolve({ getTracks: () => [{ stop() { stopped++; } }] });
  await pending;
  assert.equal(stopped, 1);
  assert.equal(env.states.at(-1).mode, "idle");
  assert.ok(!env.states.some((state) => state.mode === "listening"));
  await env.controller.dispose();
});

test("Stop invalidates a decoding reply before it starts", async () => {
  const env = environment();
  await env.controller.unlock();
  const context = env.FakeContext.instances[0];
  let resolve;
  context.decode = () => new Promise((done) => { resolve = done; });
  const pending = env.controller.play(new Blob(["sample"]));
  await new Promise(setImmediate);
  await env.controller.stop();
  resolve({ duration: 10 });
  await pending;
  assert.equal(context.sources.length, 0);
  assert.equal(env.states.at(-1).mode, "idle");
  await env.controller.dispose();
});

test("Stop during audio unlock prevents a stale microphone permission prompt", async () => {
  const env = environment();
  await env.controller.unlock();
  const context = env.FakeContext.instances[0];
  let resolve;
  let prompts = 0;
  context.resume = () => new Promise((done) => { resolve = done; });
  env.microphone(async () => { prompts++; throw new Error("Unexpected permission request"); });
  const pending = env.controller.startMicrophone();
  await env.controller.stop();
  resolve();
  await pending;
  assert.equal(prompts, 0);
  await env.controller.dispose();
});

test("backgrounding releases microphone tracks without upload or recognition", async () => {
  const env = environment();
  let stopped = 0;
  const track = new EventTarget();
  track.stop = () => { stopped++; };
  env.microphone(async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }));
  await env.controller.startMicrophone();
  assert.equal(env.states.at(-1).mode, "listening");
  env.document.hidden = true;
  env.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(stopped, 1);
  assert.equal(env.states.at(-1).mode, "idle");
  await env.controller.dispose();
});

test("permission denial is visible and does not leave listening active", async () => {
  const env = environment();
  env.microphone(async () => { throw new DOMException("Denied", "NotAllowedError"); });
  await assert.rejects(env.controller.startMicrophone(), { name: "NotAllowedError" });
  assert.equal(env.states.at(-1).mode, "error");
  assert.match(env.states.at(-1).error, /permission was denied/);
  await env.controller.dispose();
});
