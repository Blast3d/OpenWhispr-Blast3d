const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { toSpokenText } = require("../../src/helpers/speechTextSanitizer");

const flush = () => new Promise((resolve) => setImmediate(resolve));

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

function harness({
  env = {},
  existsSync = () => true,
  synthesizeOpenAIReadback,
  writeFile = async () => {},
} = {}) {
  const children = [];
  const timers = new Map();
  const logs = [];
  const unlinked = [];
  let timerId = 0;
  const mocks = {
    "node:crypto": require("node:crypto"),
    fs: {
      existsSync,
      promises: { writeFile },
      statSync: (file) => ({ isFile: () => existsSync(file) }),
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
        child.stdin = { end: (text) => { child.text = text; } };
        child.exitCode = null;
        child.finish = (code = 0) => {
          child.exitCode = code;
          child.emit("close", code);
        };
        children.push(child);
        return child;
      },
    },
    "../utils/process": { killProcess: (child) => { child.killed = true; } },
    "./debugLogger": {
      debug: (message, data) => logs.push({ message, ...data }),
      info: (message, data) => logs.push({ message, ...data }),
      warn: (message, data) => logs.push({ message, ...data }),
    },
    "./speechTextSanitizer": { toSpokenText },
    "./openaiReadback": { synthesizeOpenAIReadback },
  };
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../../src/helpers/speechFeedback.js"), "utf8"),
    {
      module, __dirname, Buffer, AbortController,
      process: { platform: "win32", env, pid: 1 },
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

async function finishAll(h) {
  await flush();
  for (let index = 0; index < h.children.length; index++) {
    assert.ok(index < 100, "Speech must remain bounded");
    h.children[index].finish();
    await flush();
  }
}

const openAIOptions = { backend: "openai", openAIKey: "synthetic", queue: true };

test("SAPI signals playback once and ignores stale starts after a barge-in", async () => {
  const h = harness();
  const events = [];
  h.speech.onSpeechPlayback((event) => events.push(event));
  const speak = () => h.speech.speakText("Windows voice.", { backend: "sapi", interrupt: false });
  const active = speak();
  await flush();
  const first = h.children[0];
  assert.match(first.script, /OPENWHISPR_SAPI_PLAYING/);
  assert.equal(events.length, 0);
  first.stdout.emit("data", Buffer.from("OPENWHISPR_SAPI_PL"));
  first.stdout.emit("data", Buffer.from("AYING\r\nOPENWHISPR_SAPI_PLAYING\r\n"));
  first.finish();
  await active;
  assert.deepEqual(events.map((item) => item.type), ["playing", "ended"]);
  assert.equal(events[0].id, events[1].id);
  const cancelled = speak();
  await flush();
  h.speech.stopSpeech();
  h.children[1].stdout.emit("data", Buffer.from("OPENWHISPR_SAPI_PLAYING\n"));
  h.children[1].finish();
  await cancelled;
  assert.deepEqual(events.map((item) => item.type), ["playing", "ended", "reset", "ended"]);
});

test("OpenAI readback delivers its WAV to the selected output and publishes playback timing", async () => {
  const wav = pcmWave(5000);
  const writes = [];
  const h = harness({
    synthesizeOpenAIReadback: async (message, { apiKey, voice }) => {
      assert.equal(message, "Cloud readback.");
      assert.equal(apiKey, "synthetic");
      assert.equal(voice, "cedar");
      return wav;
    },
    writeFile: async (file, bytes, options) => writes.push({ file, bytes, options }),
  });
  const events = [];
  h.speech.onSpeechPlayback((event) => events.push(event));
  const progress = [];
  const pending = h.speech.speakText("Cloud readback.", {
    ...openAIOptions,
    onReadbackProgress: (value) => progress.push(value),
    speakerKind: "claude-code",
    piperOutputDevice: "Operator's headset",
  });
  await flush();

  assert.equal(h.children.length, 1);
  const child = h.children[0];
  assert.match(child.script, /\$outputDevice = 'Operator''s headset'/);
  assert.match(child.script, /\[OpenWhisprWaveOut\]::Play\(\$wavPath, \$outputDevice,/);
  assert.equal(child.text, undefined);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].bytes, wav);
  assert.equal(writes[0].options.flag, "wx");

  child.stdout.emit(
    "data",
    Buffer.from("OPENWHISPR_PIPER_READY:5000\nOPENWHISPR_PIPER_PLAYING\n")
  );
  assert.deepEqual(events.map((event) => event.type), ["ready", "playing"]);
  assert.equal(events[0].wavPath, writes[0].file);
  assert.equal(events[0].durationMs, 5000);
  assert.equal(events[0].text, "Cloud readback.");
  assert.equal(events[1].id, events[0].id);
  assert.equal(progress[0].startedAt, events[1].startedAt);
  assert.equal(progress[0].durationMs, 5000);
  assert.equal(progress[0].length, "Cloud readback.".length);
  assert.equal(progress[0].offset, 0);
  child.finish();
  assert.equal((await pending).backend, "openai");
  assert.equal(progress[1].offset, "Cloud readback.".length);
  assert.deepEqual(h.unlinked, [writes[0].file]);
  assert.equal(events.at(-1).type, "ended");
});

test("Piper reports actual chunk starts and leaves interrupted chunks unfinished", async () => {
  const h = harness();
  const progress = [];
  const phrase = "Complete sentence. ";
  const text = phrase.repeat(180).trim();
  const pending = h.speech.speakText(text, {
    queue: true, backend: "piper", onReadbackProgress: (value) => progress.push(value),
  });
  await flush();
  const first = h.children[0];
  first.stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_READY:10000\n"));
  assert.equal(progress.length, 0);
  first.stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_PLAYING\n"));
  assert.equal(progress[0].durationMs, 10000);
  first.finish();
  await flush();
  const second = h.children[1];
  second.stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_READY:2500\nOPENWHISPR_PIPER_PLAYING\n"));
  assert.equal(progress[1].offset, first.text.length);
  assert.equal(progress[2].offset, first.text.length + 1);
  assert.equal(progress[2].length, second.text.length);
  h.speech.stopSpeech();
  second.finish();
  assert.equal((await pending).skipped, true);
  assert.equal(progress.length, 3);
});

test("missing credentials or failed OpenAI synthesis falls back once per readback", async () => {
  for (const key of [undefined, "synthetic"]) {
    let attempts = 0;
    const h = harness({
      synthesizeOpenAIReadback: async (_message, { apiKey }) => {
        assert.equal(apiKey, key);
        attempts++;
        throw new Error(apiKey ? "openai_readback_api_error" : "openai_readback_missing_key");
      },
    });
    const text = "The local voice reads this full response. ".repeat(100) + "This is the end.";
    const pending = h.speech.speakText(text, { ...openAIOptions, openAIKey: key });
    await finishAll(h);
    assert.equal((await pending).backend, "piper");
    assert.equal(attempts, 1, "no more cloud attempts after fallback");
    assert.ok(h.children.length > 1);
    assert.equal(h.children.map((child) => child.text).join(" "), toSpokenText(text));
  }
});

test("OpenAI playback failure after speech starts never replays the clip locally", async () => {
  const h = harness({ synthesizeOpenAIReadback: async () => pcmWave(5000) });
  const pending = h.speech.speakText("Speak only once.", openAIOptions);
  await flush();
  const child = h.children[0];
  child.stdout.emit(
    "data",
    Buffer.from("OPENWHISPR_PIPER_READY:5000\nOPENWHISPR_PIPER_PLAYING\n")
  );
  child.finish(1);
  const result = await pending;
  assert.equal(result.success, false);
  assert.equal(result.backend, "openai");
  assert.equal(h.children.length, 1);
});

test("stopping during OpenAI synthesis suppresses both playback and local fallback", async () => {
  const synthesis = Promise.withResolvers();
  let signal;
  const h = harness({
    synthesizeOpenAIReadback: (_message, options) => {
      signal = options.signal;
      return synthesis.promise;
    },
  });
  const pending = h.speech.speakText("Cancel pending cloud synthesis.", openAIOptions);
  await flush();

  assert.equal(h.speech.stopSpeech().stopped, true);
  assert.equal(signal.aborted, true);
  synthesis.reject(new Error("openai_readback_cancelled"));
  assert.equal((await pending).skipped, true);
  assert.equal(h.children.length, 0);
});

test("stopping during OpenAI WAV write discards the file and suppresses playback", async () => {
  const write = Promise.withResolvers();
  let file;
  const h = harness({
    synthesizeOpenAIReadback: async () => pcmWave(5000),
    writeFile: (name) => {
      file = name;
      return write.promise;
    },
  });
  const pending = h.speech.speakText("Cancel pending cloud file.", openAIOptions);
  await flush();

  assert.ok(file);
  assert.equal(h.speech.stopSpeech().stopped, true);
  write.resolve();
  assert.equal((await pending).skipped, true);
  assert.equal(h.children.length, 0);
  assert.deepEqual(h.unlinked, [file]);
});

test("visualizer follows actual Piper playback markers and cannot restart after cancellation", async () => {
  const h = harness();
  const events = [];
  const unsubscribe = h.speech.onSpeechPlayback((event) => events.push(event));
  const pending = h.speech.speakText("Visualizer timing.");
  await flush();
  assert.equal(events[0].type, "reset");
  events.length = 0;
  const child = h.children[0];
  child.stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_READY:5000\n"));
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "ready");
  assert.match(events[0].wavPath, /openwhispr-piper-.*\.wav$/);
  const wavPath = events[0].wavPath;
  child.stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_PLAY"));
  assert.equal(events.length, 1);
  child.stdout.emit("data", Buffer.from("ING\n"));
  assert.equal(events[1].type, "playing");
  assert.equal(events[1].id, events[0].id);
  assert.ok(events[1].startedAt > 0);
  child.stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_PLAYING\n"));
  assert.equal(events.length, 2);
  h.speech.stopSpeech();
  assert.equal(events.at(-1).type, "reset");
  child.stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_READY:5000\nOPENWHISPR_PIPER_PLAYING\n"));
  assert.equal(events.at(-1).type, "reset");
  child.finish();
  await pending;
  assert.equal(events.at(-1).type, "ended");
  assert.deepEqual(h.unlinked, [wavPath]);
  unsubscribe();
});

test("visualizer observer failures never break speech or its completion", async () => {
  const h = harness();
  h.speech.onSpeechPlayback(() => { throw new Error("visualizer unavailable"); });
  const pending = h.speech.speakText("Playback continues.");
  await flush();
  h.children[0].stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_READY:5000\nOPENWHISPR_PIPER_PLAYING\n"));
  h.children[0].finish();
  assert.equal((await pending).success, true);
});

test("a long answer preserves its ending and plays bounded chunks in order", async () => {
  const h = harness();
  const answer = "This paragraph explains the application and its memory. ".repeat(130) + "The final sentence survives.";
  const result = h.speech.speakText(answer, { queue: true });
  await finishAll(h);
  assert.equal((await result).success, true);
  assert.equal(h.children.map((child) => child.text).join(" "), toSpokenText(answer));
  assert.ok(h.children.length > 1);
  assert.ok(h.children.every((child) => child.text.length <= 2500));
});

test("the next queued answer waits for every chunk of the current answer", async () => {
  const h = harness();
  const first = "First answer continues. ".repeat(150) + "First answer finished.";
  const pending = [
    h.speech.speakText(first, { queue: true }),
    h.speech.speakText("Second answer.", { queue: true }),
  ];
  await flush();
  assert.equal(h.children.length, 1);
  await finishAll(h);
  assert.ok((await Promise.all(pending)).every((result) => result.success));
  assert.equal(h.children.slice(0, -1).map((child) => child.text).join(" "), toSpokenText(first));
  assert.equal(h.children.at(-1).text, "Second answer.");
});

test("a queued answer waits for every chunk of a nonqueued prompt", async () => {
  const h = harness();
  const promptText = "A status prompt continues. ".repeat(130) + "The prompt ends here.";
  const prompt = h.speech.speakText(promptText);
  const reply = h.speech.speakText("The agent reply follows.", { queue: true });
  await flush();
  assert.equal(h.children.length, 1, "readback must not start alongside the prompt");
  await finishAll(h);
  assert.equal((await prompt).success, true);
  assert.equal((await reply).success, true);
  assert.equal(h.children.slice(0, -1).map((child) => child.text).join(" "), toSpokenText(promptText));
  assert.equal(h.children.at(-1).text, "The agent reply follows.");
});

test("an interrupt supersedes a queued answer before any speech child starts", async () => {
  const h = harness();
  const queued = h.speech.speakText("This old answer must not play.", { queue: true });
  const prompt = h.speech.speakText("Paused.", { interrupt: true });
  await flush();
  assert.equal(h.children.length, 1);
  assert.equal(h.children[0].text, "Paused.");
  assert.equal((await queued).skipped, true);
  h.children[0].finish();
  assert.equal((await prompt).success, true);
  assert.equal(h.children.length, 1);
});

test("an interrupt cancels the old prompt and queue while a new reply waits for speech to settle", async () => {
  const h = harness();
  const oldPrompt = h.speech.speakText("The old status prompt.");
  const oldReply = h.speech.speakText("The superseded reply.", { queue: true });
  await flush();
  const newPrompt = h.speech.speakText("The new status prompt.", { interrupt: true });
  const newReply = h.speech.speakText("The current reply.", { queue: true });
  await flush();
  assert.equal(h.children[0].killed, true);
  assert.equal(h.children.length, 2, "neither queued reply may overlap a prompt");
  h.children[1].finish();
  await flush();
  assert.equal(h.children.length, 2, "the interrupted child has not settled yet");
  h.children[0].finish(1);
  await flush();
  assert.equal((await oldPrompt).skipped, true);
  assert.equal((await oldReply).skipped, true);
  assert.equal((await newPrompt).success, true);
  assert.equal(h.children.length, 3);
  assert.equal(h.children[2].text, "The current reply.");
  h.children[2].finish();
  assert.equal((await newReply).success, true);
});

test("a prompt synthesis timeout releases a queued answer without stranding the FIFO", async () => {
  const h = harness();
  const prompt = h.speech.speakText("A prompt that never finishes synthesis.");
  const reply = h.speech.speakText("A reply after the failed prompt.", { queue: true });
  await flush();
  assert.equal(h.children.length, 1);
  const deadline = [...h.timers.values()].find((timer) => timer.delay === 120000);
  assert.ok(deadline, "prompt admission retains the bounded synthesis deadline");
  deadline.fn();
  await flush();
  assert.equal((await prompt).success, false);
  assert.equal(h.children[0].killed, true);
  assert.equal(h.children.length, 2);
  assert.equal(h.children[1].text, "A reply after the failed prompt.");
  h.children[1].finish();
  assert.equal((await reply).success, true);
});

test("stop discards the rest of a long answer and any queued answers", async () => {
  const h = harness();
  const pending = [
    h.speech.speakText("Continue the first answer. ".repeat(160), { queue: true }),
    h.speech.speakText("Never start the second answer.", { queue: true }),
  ];
  await flush();
  h.speech.stopSpeech();
  h.children[0].finish(0);
  const results = await Promise.all(pending);
  assert.equal(h.children.length, 1);
  assert.equal(h.children[0].killed, true);
  assert.ok(results.every((result) => result.skipped));
});

test("a failed chunk does not play remaining chunks or claim the answer succeeded", async () => {
  const h = harness();
  const pending = h.speech.speakText("A long answer to be interrupted by failure. ".repeat(120), { queue: true });
  await flush();
  h.children[0].finish(20);
  assert.equal((await pending).success, false);
  assert.equal(h.children.length, 1);
});

test("oversized input fails explicitly without reading a misleading prefix", async () => {
  const h = harness();
  const pending = h.speech.speakText("A".repeat(100001));
  await finishAll(h);
  const result = await pending;
  assert.equal(result.success, false);
  assert.equal(result.error, "spoken_feedback_text_too_long");
  assert.equal(h.children.length, 0);
});

test("Piper playback deadline follows actual WAV duration even for short written text", async () => {
  const h = harness();
  const pending = h.speech.speakText("Several long numbers.");
  const child = h.children[0];
  child.stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_"));
  child.stdout.emit("data", Buffer.from("READY:180000\n"));
  assert.equal(h.timers.size, 1);
  const timer = [...h.timers.values()][0];
  assert.ok(timer.delay > 180000, `Playback deadline ${timer.delay} must exceed WAV duration`);
  assert.ok(timer.delay < 210000, "Playback deadline should retain a bounded grace period");
  child.finish();
  assert.equal((await pending).success, true);
  assert.equal(h.timers.size, 0);
});

test("an explicit timeout remains honored instead of being extended by WAV duration", async () => {
  const h = harness();
  const pending = h.speech.speakText("A deliberate short deadline.", { timeoutMs: 2000 });
  const child = h.children[0];
  child.stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_READY:180000\n"));
  const timer = [...h.timers.values()][0];
  assert.equal(timer.delay, 2000);
  timer.fn();
  assert.equal((await pending).error, "spoken_feedback_timeout");
  assert.equal(child.killed, true);
  child.finish(1);
});

test("interrupting feedback cancels all remaining chunks of an answer", async () => {
  const h = harness();
  const first = h.speech.speakText("This answer contains many words. ".repeat(130), { queue: true });
  await flush();
  const interrupt = h.speech.speakText("Paused.", { interrupt: true });
  assert.equal(h.children.length, 2);
  h.children[0].finish();
  h.children[1].finish();
  assert.equal((await first).skipped, true);
  assert.equal((await interrupt).success, true);
  assert.equal(h.children.length, 2);
});

test("a stalled synthesis times out, cancels its process, and reports the phase", async () => {
  const h = harness();
  const pending = h.speech.speakText("No synthesized audio arrives.");
  const timer = [...h.timers.values()][0];
  assert.equal(timer.delay, 120000);
  timer.fn();
  assert.equal((await pending).error, "spoken_feedback_timeout");
  assert.equal(h.children[0].killed, true);
  assert.ok(h.logs.some((entry) => entry.message === "Spoken feedback timed out" && entry.phase === "synthesis"));
  h.children[0].finish(1);
});

test("generated PowerShell measures padded PCM WAVs and rejects invalid audio without playback", { skip: process.platform !== "win32" }, () => {
  const durationMs = 12345;
  const original = pcmWave(durationMs);
  const extraChunk = Buffer.alloc(10);
  extraChunk.write("JUNK");
  extraChunk.writeUInt32LE(1, 4);
  extraChunk[8] = 1;
  const wave = Buffer.concat([original.subarray(0, 12), extraChunk, original.subarray(12)]);
  wave.writeUInt32LE(46 + durationMs * 32, 4);
  const h = harness();
  const script = h.speech.buildPiperSpeechScript({ piperPath: "test", voicePath: "test", wavPath: "test", volume: 85, parentPid: 1 });
  const helper = script.match(/function Get-OpenWhisprWaveDurationMs \{[\s\S]*?\n\}\n/)[0];
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-wave-duration-test-"));
  const cases = [
    { bytes: wave, size: 54 + durationMs * 32, expected: String(durationMs) },
    { bytes: Buffer.alloc(44), size: 44, expected: "invalid" },
    { bytes: pcmWave(1000), size: 44, expected: "invalid" },
    { bytes: pcmWave(1000).subarray(0, 20), size: 20, expected: "invalid" },
  ];
  try {
    for (let index = 0; index < cases.length; index++) {
      const entry = cases[index];
      const fixture = path.join(fixtureDir, `${index}.wav`);
      fs.writeFileSync(fixture, entry.bytes);
      fs.truncateSync(fixture, entry.size);
      const program = helper + `\ntry { Get-OpenWhisprWaveDurationMs '${fixture.replace(/'/g, "''")}' } catch { 'invalid' }`;
      const output = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", program], { encoding: "utf8", windowsHide: true, timeout: 10000 });
      assert.equal(output.status, 0, "Duration helper must execute without a PowerShell error");
      assert.equal(output.stdout.trim(), entry.expected);
    }
  } finally {
    for (let index = 0; index < cases.length; index++) {
      const fixture = path.join(fixtureDir, `${index}.wav`);
      if (fs.existsSync(fixture)) fs.unlinkSync(fixture);
    }
    fs.rmdirSync(fixtureDir);
  }
});

test("excessive playback durations fail explicitly and stop the child", async () => {
  const h = harness();
  const pending = h.speech.speakText("An invalid duration cannot disable the deadline.");
  h.children[0].stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_READY:99999999999\n"));
  const result = await pending;
  assert.equal(result.success, false);
  assert.equal(result.error, "piper_audio_duration_unavailable");
  assert.equal(h.children[0].killed, true);
  h.children[0].finish(1);
  assert.equal(h.timers.size, 0);
});

test("repeated readiness output cannot keep extending playback forever", async () => {
  const h = harness();
  const pending = h.speech.speakText("A single bounded playback.");
  h.children[0].stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_READY:180000\n"));
  const timerId = [...h.timers.keys()][0];
  h.children[0].stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_READY:180000\n"));
  assert.equal([...h.timers.keys()][0], timerId);
  h.children[0].finish();
  assert.equal((await pending).success, true);
});

const voiceEnvironment = () => ({
  OPENWHISPR_PIPER_PATH: "test-piper.exe",
  OPENWHISPR_PIPER_VOICE: "main-cori.onnx",
  OPENWHISPR_HELPER_PIPER_VOICE: "helper-lessac.onnx",
  OPENWHISPR_PIPER_OUTPUT_DEVICE: "Main output",
});

test("playback metadata retains each queued speaker role across option changes and chunks", async () => {
  const h = harness({ env: voiceEnvironment() });
  const events = [];
  h.speech.onSpeechPlayback((event) => events.push(event));
  const helperOptions = { speakerRole: "helper", speakerKind: "codex", helperSessionId: "worker-summary", speakerName: "Echo", queue: true };
  const pending = [
    h.speech.speakText("Main begins.", { queue: true }),
    h.speech.speakText("The helper summary continues. ".repeat(140), helperOptions),
    h.speech.speakText("Main concludes.", { speakerRole: "unknown", queue: true }),
  ];
  helperOptions.speakerRole = "main";
  await flush();
  for (let index = 0; index < h.children.length; index++) {
    assert.ok(index < 10, "Speech must remain bounded");
    h.children[index].stdout.emit(
      "data",
      Buffer.from("OPENWHISPR_PIPER_READY:1000\nOPENWHISPR_PIPER_PLAYING\n")
    );
    h.children[index].finish();
    await flush();
  }
  assert.ok((await Promise.all(pending)).every((result) => result.success));
  const ready = events.filter((event) => event.type === "ready");
  assert.equal(ready.length, h.children.length);
  assert.ok(ready.length > 3, "Helper metadata must survive multiple chunks");
  assert.equal(ready[0].speakerRole, "main");
  assert.ok(ready.slice(1, -1).every((event) => event.speakerRole === "helper"));
  assert.ok(ready.slice(1, -1).every((event) => event.speakerId === ready[1].speakerId));
  assert.equal(ready[1].speakerName, "Echo");
  assert.equal(ready.at(-1).speakerRole, "main");
  assert.deepEqual(
    events.filter((event) => event.type === "playing").map((event) => event.id),
    ready.map((event) => event.id)
  );
});

test("helper identities remain stable across clips and FIFO waits without leaking raw session IDs", async () => {
  const h = harness({ env: voiceEnvironment() });
  const events = [];
  h.speech.onSpeechPlayback((event) => events.push(event));
  const options = { speakerRole: "helper", speakerKind: "codex", helperSessionId: "worker-a", speakerName: "Echo", queue: true };
  const pending = [
    h.speech.speakText("First report.", options),
    h.speech.speakText("Other worker.", { ...options, helperSessionId: "worker-b", speakerName: "Coda" }),
    h.speech.speakText("Same worker again.", { ...options, speakerName: "Renamed Echo" }),
    h.speech.speakText("Main reply.", { ...options, speakerRole: "main" }),
  ];
  options.helperSessionId = "mutated-later";
  options.speakerName = "Mutated";
  options.speakerKind = "claude-code";
  await flush();
  for (let index = 0; index < h.children.length; index++) {
    h.children[index].stdout.emit("data", Buffer.from("OPENWHISPR_PIPER_READY:1000\nOPENWHISPR_PIPER_PLAYING\n"));
    h.children[index].finish();
    await flush();
  }
  assert.ok((await Promise.all(pending)).every((result) => result.success));
  const ready = events.filter((event) => event.type === "ready");
  assert.equal(ready.length, 4);
  assert.match(ready[0].speakerId, /^helper:[a-f0-9]{64}$/);
  assert.equal(ready[0].speakerId, ready[2].speakerId);
  assert.notEqual(ready[0].speakerId, ready[1].speakerId);
  assert.equal(ready[0].speakerName, "Echo");
  assert.equal(ready[0].speakerKind, "codex");
  assert.equal(ready[2].speakerName, "Renamed Echo");
  assert.equal(ready[3].speakerRole, "main");
  for (const key of ["speakerId", "speakerName", "helperSessionId", "speakerKind"])
    assert.equal(Object.hasOwn(ready[3], key), false, key);
  assert.doesNotMatch(JSON.stringify(ready), /worker-a|worker-b|mutated-later/);
  assert.doesNotMatch(JSON.stringify(h.logs), /worker-a|worker-b|Echo|Coda|mutated-later/);
});

test("main, helper, main requests retain their own voice through the entire FIFO", async () => {
  const env = voiceEnvironment();
  const h = harness({ env });
  const helperText = "The helper is checking the implementation. ".repeat(140) + "The helper finished.";
  const options = { speakerRole: "helper", queue: true, piperOutputDevice: "Selected output" };
  const pending = [
    h.speech.speakText("Main begins.", { queue: true }),
    h.speech.speakText(helperText, options),
    h.speech.speakText("Main concludes.", { queue: true }),
  ];
  const originalEnv = { ...env };
  // Simulate configuration changes while these requests wait and play. Each
  // request must retain the binary, voice, and endpoint selected when enqueued.
  env.OPENWHISPR_PIPER_PATH = "later-piper.exe";
  env.OPENWHISPR_PIPER_VOICE = "later-main.onnx";
  env.OPENWHISPR_HELPER_PIPER_VOICE = "later-helper.onnx";
  env.OPENWHISPR_PIPER_OUTPUT_DEVICE = "Later output";
  options.speakerRole = "main";
  options.piperOutputDevice = "Mutated output";
  await finishAll(h);
  assert.ok((await Promise.all(pending)).every((result) => result.success));
  assert.ok(h.children.length > 3, "The helper answer must exercise more than one chunk");
  const helperChildren = h.children.slice(1, -1);
  assert.equal(helperChildren.map((child) => child.text).join(" "), toSpokenText(helperText));
  for (const child of helperChildren) {
    assert.match(child.script, /\$voicePath = 'helper-lessac\.onnx'/);
    assert.match(child.script, /\$outputDevice = 'Selected output'/);
  }
  for (const child of [h.children[0], h.children.at(-1)]) {
    assert.match(child.script, /\$voicePath = 'main-cori\.onnx'/);
    assert.match(child.script, /\$outputDevice = 'Main output'/);
  }
  assert.ok(h.children.every((child) => child.script.includes("$piperPath = 'test-piper.exe'")));
  assert.equal(env.OPENWHISPR_HELPER_PIPER_VOICE, "later-helper.onnx", "Speech must not mutate environment state");
  Object.assign(env, originalEnv);
  const after = h.speech.speakText("Main still uses its original voice.");
  assert.match(h.children.at(-1).script, /\$voicePath = 'main-cori\.onnx'/);
  h.children.at(-1).finish();
  assert.equal((await after).success, true);
});

test("helper speech forces Piper and the helper model despite main voice or SAPI options", async () => {
  const env = { ...voiceEnvironment(), OPENWHISPR_TTS_BACKEND: "sapi" };
  const h = harness({ env });
  const pending = h.speech.speakText("Helper summary.", {
    speakerRole: "helper", backend: "sapi", piperVoice: "main-override.onnx", interrupt: false,
  });
  await finishAll(h);
  assert.equal((await pending).backend, "piper");
  assert.match(h.children[0].script, /\$voicePath = 'helper-lessac\.onnx'/);
  assert.doesNotMatch(h.children[0].script, /New-Object System\.Speech\.Synthesis\.SpeechSynthesizer/);
  assert.equal(env.OPENWHISPR_TTS_BACKEND, "sapi");
  assert.equal(env.OPENWHISPR_PIPER_VOICE, "main-cori.onnx");
  const main = h.speech.speakText("Main keeps its configured backend.");
  h.children.at(-1).finish();
  assert.equal((await main).backend, "sapi");
});

test("missing helper binary, model, or config fails clearly without falling back", async () => {
  const cases = [
    { missingVoice: true, expected: "helper_piper_voice_not_configured" },
    { missing: "test-piper.exe", expected: "helper_piper_executable_unavailable" },
    { missing: "helper-lessac.onnx", expected: "helper_piper_voice_unavailable" },
    { missing: "helper-lessac.onnx.json", expected: "helper_piper_voice_config_unavailable" },
  ];
  for (const scenario of cases) {
    const env = voiceEnvironment();
    if (scenario.missingVoice) delete env.OPENWHISPR_HELPER_PIPER_VOICE;
    const h = harness({ env, existsSync: (file) => file !== scenario.missing });
    const pending = h.speech.speakText("A helper cannot borrow the main voice.", { speakerRole: "helper", backend: "sapi" });
    await finishAll(h);
    const result = await pending;
    assert.equal(result.success, false);
    assert.equal(result.backend, "piper");
    assert.equal(result.error, scenario.expected);
    assert.equal(h.children.length, 0);
    assert.equal(h.speech.isPiperAvailable({ speakerRole: "helper" }), false);
  }
});

test("stop cancels helper chunks and queued main speech together without changing voices", async () => {
  const h = harness({ env: voiceEnvironment() });
  const before = { ...h.env };
  const pending = [
    h.speech.speakText("The helper has a longer summary. ".repeat(130), { speakerRole: "helper", queue: true }),
    h.speech.speakText("Main follows the helper.", { queue: true }),
  ];
  await flush();
  assert.match(h.children[0].script, /\$voicePath = 'helper-lessac\.onnx'/);
  h.speech.stopSpeech();
  h.children[0].finish();
  assert.ok((await Promise.all(pending)).every((result) => result.skipped));
  assert.equal(h.children.length, 1);
  assert.equal(h.children[0].killed, true);
  assert.deepEqual(h.env, before);
  const restarted = h.speech.speakText("Main resumes.", { queue: true });
  await flush();
  assert.match(h.children[1].script, /\$voicePath = 'main-cori\.onnx'/);
  h.children[1].finish();
  assert.equal((await restarted).success, true);
});

test("a helper configuration failure keeps later main speech available in the FIFO", async () => {
  const env = voiceEnvironment();
  delete env.OPENWHISPR_HELPER_PIPER_VOICE;
  const h = harness({ env });
  const helper = h.speech.speakText("This helper voice is unavailable.", { speakerRole: "helper", queue: true });
  const main = h.speech.speakText("The main voice still works.", { queue: true });
  // A later configuration change must not silently convert the failed request
  // into a differently configured replay while it waits for the queue.
  env.OPENWHISPR_HELPER_PIPER_VOICE = "later-helper.onnx";
  await finishAll(h);
  assert.equal((await helper).error, "helper_piper_voice_not_configured");
  assert.equal((await main).success, true);
  assert.equal(h.children.length, 1);
  assert.match(h.children[0].script, /\$voicePath = 'main-cori\.onnx'/);
});

test("helper playback fails if a voice change makes the configured voices identical", async () => {
  const env = voiceEnvironment();
  const h = harness({ env });
  const main = h.speech.speakText("Main first.", { queue: true });
  const helper = h.speech.speakText("Helper next.", { speakerRole: "helper", queue: true });
  await flush();
  env.OPENWHISPR_PIPER_VOICE = env.OPENWHISPR_HELPER_PIPER_VOICE;
  h.children[0].finish();
  assert.equal((await main).success, true);
  assert.equal((await helper).error, "helper_piper_voice_not_distinct");
  assert.equal(h.children.length, 1);
  const duplicate = h.speech.speakText("Helper is still not distinct.", { speakerRole: "helper" });
  assert.equal((await duplicate).error, "helper_piper_voice_not_distinct");
  assert.equal(h.speech.isPiperAvailable({ speakerRole: "helper" }), false);
});
