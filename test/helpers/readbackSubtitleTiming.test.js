const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(
  path.join(__dirname, "../../examples/readback-avatar/subtitle-timing.js"),
  "utf8"
);
const plan = new Function(`${source}\nreturn planSubtitle;`)();
function buffer(duration, passages) {
  const sampleRate = 16000;
  const samples = new Float32Array(duration * sampleRate);
  for (const [start, end] of passages) {
    for (let i = start * sampleRate; i < end * sampleRate; i++) {
      const time = i / sampleRate;
      samples[i] = Math.sin(time * Math.PI * 420) * (0.15 + 0.1 * Math.sin(time * 17) ** 2);
    }
  }
  return { sampleRate, duration, getChannelData: () => samples };
}

test("letters follow the voiced passages instead of typing through a long pause", () => {
  const timing = plan(
    "Read this. Read that.",
    buffer(5, [
      [0.2, 1.6],
      [3, 4.6],
    ])
  );
  assert.equal(timing.map((item) => item.char).join(""), "Read this. Read that.");
  assert.ok(timing.every((item) => item.arrival < 1.7 || item.arrival > 2.7));
  assert.ok(timing[0].arrival >= 0 && timing[0].arrival < 0.3);
  assert.ok(timing.at(-1).arrival > 4 && timing.at(-1).arrival < 4.6);
  for (let i = 1; i < timing.length; i++) {
    assert.ok(timing[i].arrival > timing[i - 1].arrival);
    assert.ok(Math.abs(timing[i].spokenAt - timing[i].arrival - 0.13) < 0.025);
  }
});

test("silent or untitled clips do not invent subtitles", () => {
  assert.deepEqual(plan("This must stay hidden", buffer(3, [])), []);
  assert.deepEqual(plan("", buffer(3, [[0, 3]])), []);
});

test("Unicode graphemes and long replies retain their complete ordered text", () => {
  const text = "Café e\u0301 — ready 👩🏽‍🔬. " + "More measured speech, with pauses. ".repeat(25);
  const timing = plan(
    text,
    buffer(60, [
      [0.1, 20],
      [21, 40],
      [41, 59.7],
    ])
  );
  assert.equal(timing.map((item) => item.char).join(""), text.trim());
  assert.ok(timing.some((item) => item.char === "👩🏽‍🔬"));
  assert.ok(timing.some((item) => item.char === "e\u0301"));
  assert.ok(
    timing.every(
      (item, i) => Number.isFinite(item.arrival) && (!i || item.arrival > timing[i - 1].arrival)
    )
  );
  assert.ok(timing.at(-1).arrival < 60);
});
