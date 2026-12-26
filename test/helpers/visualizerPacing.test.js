const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

function frameLoop(source) {
  const start = source.indexOf("  const clock=new THREE.Clock();");
  const end = source.indexOf("  async function boot() {", start);
  assert.ok(start > 0 && end > start);
  return source.slice(start, end).replace(/\r\n/g, "\n");
}
const read = (name) => fs.readFileSync(require.resolve(name), "utf8");
const loop = frameLoop(read("../../ui/readback-avatar/liquid.js"));

test("the live page includes the same paced frame loop", () => {
  assert.equal(frameLoop(read("../../src/public/readback-visualizer/index.html")), loop);
});

// Execute the actual frame callback against synthetic display, animation and audio clocks.
function harness() {
  let now = 0, prior = 0, passes = 0, requested = 0;
  const panel = () => ({ pending: 0, updates: 0, update() { this.updates++; } });
  const controls = { hidden: true }, dashboard = { dataset: {} };
  const values = { checked: true, value: "100" };
  const idle = { update() {} };
  const context = {
    document: { hidden: false }, hasViewport: true, window: {}, canvas: { dataset: {} },
    $: (id) => id === "controlsPanel" ? controls : id === "dashboardsWorkspace" ? dashboard : values,
    performance: { now: () => now },
    THREE: { Clock: class { getDelta() { const dt = now - prior; prior = now; return dt / 1000; } } },
    requestAnimationFrame() { requested++; },
    renderer: { xr: { isPresenting: false }, setRenderTarget() {}, render() { passes++; } },
    QUIET: { level: 0, open: 0, hiss: 0 }, reduced: false, speaking: false, analyser: null,
    clamp: (x) => x, uniforms: new Proxy({}, { get: (o, k) => (o[k] ??= {}) }),
    drag: {}, rig: { rotation: { set() {} } }, orbitPlanes: [], camera: { position: {} },
    restingCameraDistance: 7.5, scene: {}, depthTarget: {}, METERS: [],
    workerPreview: idle, spotifyEqualizer: idle, workerInspector: idle, dashboardOrbit: idle,
    speakerVisuals: { helpers: [], update() {}, depthPass() {} },
    activityConsole: panel(), claudeActivityConsole: panel(),
    antigravityActivityConsole: panel(), grokActivityConsole: panel(),
    actx: { currentTime: 0 }, subtitleFlight: { update(time) { this.last = time; } },
  };
  vm.runInNewContext(loop, context);
  function tick(ms) {
    now = ms;
    context.actx.currentTime = ms / 1000;
    const before = passes;
    requested = 0;
    context.frame(ms);
    assert.equal(requested, 1);
    return passes - before;
  }
  return { context, controls, dashboard, tick };
}

test("idle and active pacing preserve elapsed time and skip empty overlay clears", () => {
  for (const hz of [30, 60, 120, 144, 240]) {
    for (const speaking of [false, true]) {
      const { context, tick } = harness();
      context.speaking = speaking;
      let frames = 0;
      for (let i = 0; i <= hz; i++) frames += tick(i * 1000 / hz) / 2;
      assert.equal(frames, 1 + Math.min(hz, speaking ? 60 : 30), hz + " Hz");
      assert.ok(Math.abs(context.uniforms.uTime.value - 1) < 1e-8);
      if (speaking) assert.equal(context.subtitleFlight.last, 1);
      assert.equal(context.activityConsole.updates, 0);
    }
  }
});

test("visible activity wakes the loop, updating only the pending flight layer", () => {
  for (const wake of [
    (h) => { h.context.drag.active = true; },
    (h) => { h.controls.hidden = false; },
    (h) => { h.context.canvas.dataset.music = "morph"; },
    (h) => { h.dashboard.dataset.phase = "closing"; },
    (h) => { h.context.speakerVisuals.helpers.push({ state: { present: true } }); },
    (h) => { h.context.grokActivityConsole.pending = 1; },
  ]) {
    const h = harness();
    assert.equal(h.tick(0), 2);
    assert.equal(h.tick(8), 0);
    wake(h);
    assert.equal(h.tick(17), 2);
    const panel = h.context.grokActivityConsole;
    assert.equal(panel.updates, panel.pending);
    assert.equal(h.context.claudeActivityConsole.updates, 0);
  }
});

test("hidden and collapsed views skip work, resume without catch-up, and never gate XR", () => {
  const { context, tick } = harness();
  tick(0);
  context.document.hidden = true;
  context.speaking = true;
  assert.equal(tick(5000), 0);
  context.document.hidden = false;
  context.hasViewport = false;
  assert.equal(tick(6000), 0);
  context.hasViewport = true;
  assert.equal(tick(6100), 2);
  assert.equal(context.uniforms.uTime.value, 0.05);
  assert.equal(context.subtitleFlight.last, 6.1);
  assert.equal(tick(6102), 0);
  context.document.hidden = true;
  context.renderer.xr.isPresenting = true;
  assert.equal(tick(6105), 2);
  assert.equal(tick(6110), 2);
});
