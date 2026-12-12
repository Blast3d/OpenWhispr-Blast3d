const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { synthesizeOpenAIReadback } = require("../../src/helpers/openaiReadback");

const text = "A synthetic narration check.";
const apiKey = "synthetic-test-key";
const responseId = "resp_fixture";

function startRequest(options = {}) {
  const sockets = [];
  class FakeWebSocket extends EventEmitter {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;

    constructor(url, config) {
      super();
      this.url = url;
      this.config = config;
      this.frames = [];
      this.readyState = FakeWebSocket.CONNECTING;
      sockets.push(this);
    }

    open() {
      this.readyState = FakeWebSocket.OPEN;
      this.emit("open");
    }

    send(frame, callback) {
      assert.equal(this.readyState, FakeWebSocket.OPEN);
      this.frames.push(JSON.parse(frame));
      callback?.();
    }

    server(frame) {
      this.emit("message", Buffer.from(JSON.stringify(frame)));
    }

    close() {
      this.readyState = FakeWebSocket.CLOSED;
    }

    terminate() {
      this.close();
    }
  }

  const result = synthesizeOpenAIReadback(text, {
    apiKey,
    timeoutMs: 5000,
    WebSocket: FakeWebSocket,
    ...options,
  });
  const socket = sockets[0];
  const reply = () => {
    socket.open();
    assert.deepEqual(
      socket.frames.map((frame) => frame.type),
      ["session.update"]
    );
    socket.server({ type: "session.updated", session: { type: "realtime" } });
    socket.server({ type: "response.created", response: { id: responseId } });
  };
  return { result, socket, reply };
}

function audio(socket, bytes) {
  socket.server({
    type: "response.output_audio.delta",
    response_id: responseId,
    delta: Buffer.from(bytes).toString("base64"),
  });
}

function complete(socket, { status = "completed", transcript = text } = {}) {
  socket.server({
    type: "response.done",
    response: {
      id: responseId,
      status,
      output: [
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_audio", transcript }],
        },
      ],
    },
  });
}

test("OpenAI readback requests isolated narration and returns the actual PCM as a WAV", async () => {
  const { result, socket, reply } = startRequest();
  assert.equal(new URL(socket.url).origin, "wss://api.openai.com");
  assert.equal(new URL(socket.url).pathname, "/v1/realtime");
  assert.equal(new URL(socket.url).searchParams.get("model"), "gpt-realtime-2.1-mini");
  assert.equal(socket.config.headers.Authorization, `Bearer ${apiKey}`);
  reply();
  const [update, create] = socket.frames;
  assert.deepEqual(update.session.audio.output.format, { type: "audio/pcm", rate: 24000 });
  assert.equal(update.session.audio.output.voice, "marin");
  assert.equal(create.type, "response.create");
  assert.equal(create.response.conversation, "none");
  assert.deepEqual(create.response.output_modalities, ["audio"]);
  assert.equal(create.response.input[0].role, "user");
  assert.deepEqual(create.response.input[0].content, [{ type: "input_text", text }]);

  audio(socket, [1, 2]);
  audio(socket, [3, 4]);
  complete(socket, { transcript: "A synthetic narration check!" });
  const wav = await result;
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.readUInt16LE(20), 1, "PCM format");
  assert.equal(wav.readUInt16LE(22), 1, "mono");
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.toString("ascii", 36, 40), "data");
  assert.equal(wav.readUInt32LE(40), 4);
  assert.deepEqual([...wav.subarray(44)], [1, 2, 3, 4]);
  assert.equal(socket.readyState, 3, "request socket disposed");
});

test("OpenAI readback rejects audio when the model adds words", async () => {
  const { result, socket, reply } = startRequest({ voice: "cedar" });
  reply();
  assert.equal(socket.frames[0].session.audio.output.voice, "cedar");
  audio(socket, [1, 2]);
  complete(socket, { transcript: `Certainly. ${text}` });
  await assert.rejects(result, Error);
  assert.equal(socket.readyState, 3);
});

test("only known exact Astra model IDs add British pronunciation without changing the voice or text", async () => {
  for (const [speakerModel, british] of [
    [undefined, false],
    ["gpt-6-sol", false],
    ["gpt-6-astra-extra", false],
    ["gpt-6-astra", true],
    ["gpt-6.2-astra", true],
    ["gpt-6.3-astra", true],
    ["gpt-6.3-astra-extra", false],
  ]) {
    const { result, socket, reply } = startRequest({ speakerModel });
    const settlement = assert.rejects(result, /openai_readback_transcript_mismatch/);
    reply();
    const [update, create] = socket.frames;
    assert.equal(update.session.audio.output.voice, "marin");
    assert.equal(update.session.instructions.includes("British English accent"), british);
    assert.match(update.session.instructions, /verbatim/);
    assert.equal(create.response.input[0].content[0].text, text);
    audio(socket, [1, 2]);
    complete(socket, { transcript: `Certainly. ${text}` });
    await settlement;
  }
});

test("OpenAI readback rejects a completed response without PCM or with odd byte length", async () => {
  for (const bytes of [[], [1, 2, 3]]) {
    const { result, socket, reply } = startRequest();
    reply();
    if (bytes.length) audio(socket, bytes);
    complete(socket);
    await assert.rejects(result, Error);
    assert.equal(socket.readyState, 3);
  }
});

test("OpenAI readback rejects incomplete audio even when its transcript matches", async () => {
  const { result, socket, reply } = startRequest();
  reply();
  audio(socket, [1, 2]);
  complete(socket, { status: "incomplete" });
  await assert.rejects(result, Error);
  assert.equal(socket.readyState, 3);
});

test("OpenAI readback cancels buffered output and disposes its socket", async () => {
  const controller = new AbortController();
  const { result, socket, reply } = startRequest({ signal: controller.signal });
  reply();
  audio(socket, [1, 2]);
  controller.abort();
  complete(socket);
  await assert.rejects(result, Error);
  assert.equal(socket.readyState, 3);
});

test("OpenAI readback times out while waiting for a session update", async () => {
  const { result, socket } = startRequest({ timeoutMs: 10 });
  socket.open();
  const guard = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(result, Error);
    assert.equal(socket.readyState, 3);
  } finally {
    clearTimeout(guard);
  }
});

test("OpenAI readback does not forward provider error text or credentials", async () => {
  const { result, socket } = startRequest();
  socket.open();
  socket.server({ type: "error", error: { code: "synthetic", message: `${apiKey} ${text}` } });
  await assert.rejects(result, (error) => {
    assert.ok(error instanceof Error);
    assert.ok(!error.message.includes(apiKey));
    assert.ok(!error.message.includes(text));
    return true;
  });
  assert.equal(socket.readyState, 3);
});
