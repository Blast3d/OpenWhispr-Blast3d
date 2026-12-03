const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const THREE = require("../../src/public/readback-visualizer/three.min.js");

function harness({ reduced = false } = {}) {
  let now = 0,
    controller,
    samples = 0;
  const listeners = new Map(),
    classes = new Set();
  const grid = { inert: true };
  const template = fs.readFileSync(path.join(__dirname, "../../ui/readback-avatar/liquid-template.html"), "utf8");
  const buttons = Array.from(template.matchAll(/<button\b[^>]*\bdata-workspace-dashboard=/g), () => ({ style: {} }));
  const panel = {
    hidden: true,
    dataset: {},
    style: { setProperty() {} },
    classList: { toggle: (key, enabled) => (enabled ? classes.add(key) : classes.delete(key)) },
    querySelector: () => grid,
    querySelectorAll: () => buttons,
    getBoundingClientRect: () => ({
      left: 0, top: 0, width: context.innerWidth, height: context.innerHeight
    }),
  };
  const rig = new THREE.Group();
  rig.updateMatrixWorld(true);
  const camera = new THREE.PerspectiveCamera(32, 1440 / 900, 0.1, 40);
  camera.position.z = 7.5;
  camera.updateMatrixWorld(true);
  const context = {
    THREE,
    camera,
    reduced,
    innerWidth: 1440,
    innerHeight: 900,
    performance: { now: () => now },
    ResizeObserver: class {
      constructor(notify) { this.notify = notify; }
      observe(target) { target.notifyResized = this.notify; }
    },
    $: () => panel,
    clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    speakerVisuals: {
      main: {
        rig,
        root: rig,
        uniforms: {},
        geometry: { attributes: { position: { count: 32 }, aTip: { getX: () => 0 } } },
      },
    },
    createSurfaceSampler: () => (index) => {
      samples++;
      return new THREE.Vector3(Math.cos(index), Math.sin(index), 1);
    },
    window: {
      visualizerDashboardMenu: {
        attach: (value) => {
          controller = value;
        },
      },
      addEventListener: (name, fn) => listeners.set(name, fn),
    },
  };
  const orbit = vm.runInNewContext(
    fs.readFileSync(
      path.join(__dirname, "../../ui/readback-avatar/dashboard-orbit.js"),
      "utf8"
    ) + "\ndashboardOrbit;",
    context
  );
  return {
    panel,
    grid,
    buttons,
    controller,
    camera,
    rig,
    classes,
    get samples() {
      return samples;
    },
    update(time) {
      now = time;
      orbit.update(time);
    },
    resize(width, height) {
      context.innerWidth = width;
      context.innerHeight = height;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      listeners.get("resize")();
    },
  };
}

test("buttons settle into fixed click targets even while the blob and speech camera move", () => {
  const h = harness();
  h.update(100);
  assert.equal(h.samples, 0, "A closed menu does no surface sampling");
  h.controller.setOpen(true);
  h.update(120);
  assert.equal(h.panel.dataset.phase, "opening");
  assert.equal(h.grid.inert, true);
  h.update(1500);
  assert.equal(h.panel.dataset.phase, "open");
  assert.equal(h.grid.inert, false);
  const transforms = h.buttons.map((button) => button.style.transform),
    samples = h.samples;
  h.rig.rotation.y = 2;
  h.rig.updateMatrixWorld(true);
  h.camera.position.z = 12;
  h.camera.updateMatrixWorld(true);
  h.update(9000);
  assert.deepEqual(
    h.buttons.map((button) => button.style.transform),
    transforms
  );
  assert.equal(h.samples, samples, "Settled buttons stop sampling the liquid surface");
  h.controller.setOpen(false);
  assert.equal(h.grid.inert, true);
  h.update(9600);
  assert.equal(h.panel.hidden, true);
});

test("rapid close and reopen finishes cleanly, and keyboard navigation can settle immediately", () => {
  const h = harness();
  h.controller.setOpen(true);
  h.update(60);
  h.controller.setOpen(false);
  h.update(120);
  h.controller.setOpen(true);
  h.update(200);
  h.controller.settle();
  assert.equal(h.panel.dataset.phase, "open");
  assert.equal(h.grid.inert, false);
  assert.ok(h.buttons.every((button) => !/NaN|Infinity/.test(button.style.transform)));
});

test("a narrow window separates all dashboard targets, and short windows use a scrollable layout", () => {
  const h = harness();
  h.resize(360, 740);
  h.controller.setOpen(true);
  h.controller.settle();
  const targets = h.buttons.map((button) => {
    const match = button.style.transform.match(/translate3d\(([-.\d]+)px,([-.\d]+)px/);
    return { x: Number(match[1]), y: Number(match[2]) };
  });
  for (let i = 0; i < targets.length; i++) {
    assert.ok(targets[i].x >= 76 && targets[i].x <= 284);
    for (let j = i + 1; j < targets.length; j++) {
      assert.ok(
        Math.abs(targets[i].x - targets[j].x) >= 152 || Math.abs(targets[i].y - targets[j].y) >= 58
      );
    }
  }
  h.resize(700, 500);
  h.update(2000);
  assert.equal(h.classes.has("dashboard-orbit"), false);
  assert.ok(h.buttons.every((button) => button.style.transform === ""));
  assert.equal(h.grid.inert, false);
});

test("reduced motion opens and closes the menu without a flying transition", () => {
  const h = harness({ reduced: true });
  h.controller.setOpen(true);
  assert.equal(h.panel.dataset.phase, "open");
  assert.equal(h.grid.inert, false);
  h.controller.setOpen(false);
  assert.equal(h.panel.hidden, true);
});

test("activity arriving after the dashboard opens leaves the left reading area clear", () => {
  const h = harness({ reduced: true });
  h.resize(691, 760);
  h.controller.setOpen(true);
  const left = 208;
  h.panel.getBoundingClientRect = () => ({ left, top: 0, width: 691 - left, height: 760 });
  h.panel.notifyResized();
  h.update(1000);
  for (const button of h.buttons) {
    const x = Number(button.style.transform.match(/translate3d\(([-.\d]+)px/)[1]);
    // The compact dashboard buttons are 156px wide in this viewport.
    assert.ok(x - 78 >= 0 && left + x + 78 <= 691, button.style.transform);
  }
  h.panel.getBoundingClientRect = () => ({ left: 0, top: 140, width: 390, height: 520 });
  h.panel.notifyResized();
  h.update(1010);
  assert.equal(h.classes.has("dashboard-orbit"), false);
  assert.equal(h.grid.inert, false);
});

test("opening during speech keeps buttons separated when the camera has already zoomed out", () => {
  const h = harness();
  h.camera.position.z = 20;
  h.camera.updateMatrixWorld(true);
  h.controller.setOpen(true);
  h.controller.settle();
  const targets = h.buttons.map(button => {
    const match = button.style.transform.match(/translate3d\(([-.\d]+)px,([-.\d]+)px/);
    return { x: Number(match[1]), y: Number(match[2]) };
  });
  for (let i = 0; i < targets.length; i++) {
    for (let j = i + 1; j < targets.length; j++) {
      assert.ok(
        Math.abs(targets[i].x - targets[j].x) >= 168 || Math.abs(targets[i].y - targets[j].y) >= 58,
        `Dashboard targets ${i} and ${j} overlap during speech`
      );
    }
  }
});
