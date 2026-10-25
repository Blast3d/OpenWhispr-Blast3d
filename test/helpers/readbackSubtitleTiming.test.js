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
    for (let i = Math.round(start * sampleRate); i < Math.round(end * sampleRate); i++) {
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

test("unvoiced commas cannot consume the pauses belonging to later sentences", () => {
  const sentences = [
    "The first step is ready, and the next step is ready too.",
    "Please inspect the interoperability configuration before accepting the reconciliation summary.",
    "Use one small change at a time, then run the checks and read the result.",
    "The current version is 0.1.3, with 132 checks passed and no failures.",
  ];
  const passages = [];
  const starts = [];
  const text = [];
  let index = 0;
  for (let repeat = 0; repeat < 4; repeat++) {
    const base = repeat * 17.6;
    passages.push(
      [base + 0.02, base + 2.6],
      [base + 2.8, base + 7.8],
      [base + 8, base + 9.9],
      [base + 10.2, base + 12],
      [base + 12.2, base + 17.4]
    );
    for (const [sentence, start] of sentences.map((value, i) => [value, [0.02, 2.8, 8, 12.2][i]])) {
      starts.push({ index, at: base + start });
      text.push(sentence);
      index += sentence.length + 1;
    }
  }
  const audio = buffer(70.4, passages);
  const samples = audio.getChannelData(0);
  // Natural breaths retain quiet waveform noise; Piper's sentence padding is zero PCM.
  for (let repeat = 0; repeat < 4; repeat++) {
    const base = repeat * 17.6;
    for (
      let i = Math.ceil((base + 9.9) * audio.sampleRate);
      i < (base + 10.2) * audio.sampleRate;
      i++
    ) {
      samples[i] = 0.0005 * Math.sin(i * 0.2);
    }
  }
  const timing = plan(text.join(" "), audio);
  for (const start of starts) {
    assert.ok(
      Math.abs(timing[start.index].spokenAt - start.at) < 0.45,
      `sentence at ${start.at.toFixed(2)}s was placed at ${timing[start.index].spokenAt.toFixed(2)}s`
    );
  }
});

test("sentence alignment follows grapheme positions through emoji and combining characters", () => {
  const first = "Caf\u00e9 e\u0301 \ud83d\udc69\ud83c\udffd\u200d\ud83d\udd2c is ready. ";
  const text = first + "Read the next sentence.";
  const timing = plan(
    text,
    buffer(8, [
      [0.1, 2.8],
      [4, 7.8],
    ])
  );
  const next = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(first)]
    .length;
  assert.equal(timing.map((item) => item.char).join(""), text);
  assert.ok(Math.abs(timing[next].spokenAt - 4) < 0.2);
});

test("non-Piper pauses cannot pull a comma onto a later sentence", () => {
  const text = "The first step is ready, and the next step is ready too. Read the result.";
  const audio = buffer(6, [
    [0.02, 3.8],
    [4, 5.8],
  ]);
  const samples = audio.getChannelData(0);
  for (let i = 0; i < samples.length; i++) {
    if (samples[i] === 0) samples[i] = 0.0005 * Math.sin(i * 0.2);
  }
  const timing = plan(text, audio);
  const next = text.indexOf("Read");
  assert.ok(Math.abs(timing[next].spokenAt - 4) < 0.5);
  assert.ok(timing.every((item, i) => !i || item.arrival > timing[i - 1].arrival));
});
