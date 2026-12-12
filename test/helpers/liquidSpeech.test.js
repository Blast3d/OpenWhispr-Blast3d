const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (name) =>
  fs.readFileSync(path.join(__dirname, "../../ui/readback-avatar", name), "utf8");
const liquid = read("liquid.js");
const sampler = read("surface-sampler.js");
const step = new Function(
  liquid.slice(liquid.indexOf("function stepSpeechEnv("), liquid.indexOf("  const signal=")) +
    "return stepSpeechEnv"
)();

test("the voice envelope reacts consistently at different refresh rates and settles after speech", () => {
  function animate(fps, reduced = false) {
    let env = 0;
    for (let i = 0; i < fps; i++) env = step(env, 1, 1 / fps, reduced);
    return env;
  }
  const normal = animate(60);
  assert.ok(Math.abs(normal - 0.8) < 1e-6);
  for (const fps of [24, 30, 90, 144]) assert.ok(Math.abs(animate(fps) - normal) < 1e-12);
  assert.ok(animate(60, true) < normal * 0.66);
  assert.ok(step(normal, 0, 0.1) > 0 && step(normal, 0, 3) < 0.001);
  assert.ok(step(0, 2, 10) > normal + 0.1 && step(0, 2, 10) < 1);
  assert.equal(step(0, 0, 1), 0);
});

test("spoken radii stay bounded and the surface and subtitle formulas agree", () => {
  const cpu = new Function(
    sampler.slice(sampler.indexOf("function liquidRadius("), sampler.indexOf("function surface(")) +
      "return liquidRadius"
  )();
  // Compare the actual shader expression in JS precision. GPU compilation and
  // rendering are separate checks.
  const glsl = liquid.slice(liquid.indexOf("float liquidRadius("), liquid.indexOf("vec3 surface("));
  const shader = new Function(
    "q",
    "t",
    "morph",
    "level",
    "vowel",
    "air",
    glsl
      .slice(glsl.indexOf("{") + 1, glsl.lastIndexOf("}"))
      .replace(/\bfloat /g, "const ")
      .replace(/\b(sin|cos)\(/g, "Math.$1(")
  );
  let seed = 41;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 10000; i++) {
    const a = random() * Math.PI * 2,
      y = random() * 2 - 1,
      r = Math.sqrt(1 - y * y);
    const args = [
      { x: r * Math.cos(a), y, z: r * Math.sin(a) },
      random() * 3600,
      random(),
      random(),
      random(),
      random(),
    ];
    const radius = cpu(...args);
    assert.ok(radius >= 0.85 && radius <= 1.78);
    assert.ok(Math.abs(radius - shader(...args)) < 1e-10);
  }
});
