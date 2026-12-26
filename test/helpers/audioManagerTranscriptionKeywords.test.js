const test = require("node:test");
const assert = require("node:assert/strict");
const { loadAudioManager } = require("./harness/audioManager");

const DICTIONARY = "OpenWhispr, Gizmo Labs";
const OPENAI_ENDPOINT = "https://api.openai.com/v1/audio/transcriptions";

// Captures the dictionary-bearing fields of each transcription request.
function captureRequests(t) {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (endpoint, init) => {
    requests.push({
      prompt: init.body.get("prompt"),
      keywords: init.body.getAll("keywords[]"),
      stream: init.body.get("stream"),
    });
    return {
      ok: true,
      status: 200,
      headers: { get: () => "application/json" },
      text: async () => JSON.stringify({ text: "transcribed text" }),
    };
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  return requests;
}

test("the custom dictionary rides gpt-transcribe's keywords[] channel, legacy models' prompt", async (t) => {
  const { setSettings, createManager } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-transcription-keywords-test-",
    settingsKey: "__transcriptionKeywordsSettings",
  });
  setSettings({
    useLocalWhisper: false,
    allowLocalFallback: false,
    cloudTranscriptionProvider: "openai",
  });
  const audioBlob = new Blob([new ArrayBuffer(8)], { type: "audio/webm" });
  // getWhisperPrompt and shouldStreamTranscription are the real prototype methods.
  const manager = (model, overrides = {}) =>
    createManager({
      getEffectiveSttLanguage: () => "auto",
      getTranscriptionModel: () => model,
      getTranscriptionEndpoint: () => OPENAI_ENDPOINT,
      getAPIKey: async () => "test-key",
      getCustomDictionaryPrompt: () => DICTIONARY,
      getKeyterms: () => [],
      isDictionaryEcho: () => false,
      processTranscription: async (text) => text,
      isReasoningAvailable: async () => false,
      ...overrides,
    });

  await t.test("gpt-transcribe sends one keywords[] entry per term and no prompt", async () => {
    const requests = captureRequests(t);
    const result = await manager("gpt-transcribe").processWithOpenAIAPI(audioBlob, {});
    assert.equal(result.success, true);
    assert.deepEqual(requests, [
      { prompt: null, keywords: ["OpenWhispr", "Gizmo Labs"], stream: "true" },
    ]);
  });

  await t.test(
    "a Chinese script bias still travels in the prompt beside the keywords",
    async () => {
      const requests = captureRequests(t);
      await manager("gpt-transcribe", {
        getEffectiveSttLanguage: () => "zh-TW",
      }).processWithOpenAIAPI(audioBlob, {});
      assert.equal(requests.length, 1);
      assert.deepEqual(requests[0].keywords, ["OpenWhispr", "Gizmo Labs"]);
      assert.match(requests[0].prompt, /繁體中文/);
      assert.doesNotMatch(requests[0].prompt, /OpenWhispr/, "dictionary must not be sent twice");
    }
  );

  await t.test("only Home voice captures hint the wake word once, without suggesting commands", async () => {
    const requests = captureRequests(t);
    const run = async (audioProfile, options = {}, commands = true) => {
      setSettings({
        useLocalWhisper: false,
        allowLocalFallback: false,
        cloudTranscriptionProvider: "openai",
        handsFreeSpokenCommands: commands,
        audioProfile,
      });
      await manager("gpt-transcribe", {
        desktopVoiceCapture: { id: "voice" },
        ...options,
      }).processWithOpenAIAPI(audioBlob);
      return requests.at(-1).keywords;
    };
    const words = ["OpenWhispr", "Gizmo Labs"];
    assert.deepEqual(await run("home"), [...words, "Clanker"]);
    assert.deepEqual(await run("home", { getCustomDictionaryPrompt: () => "CLANKER" }), ["CLANKER"]);
    assert.deepEqual(await run("home", { desktopVoiceCapture: null }), words);
    assert.deepEqual(await run("home", { translationRequested: true }), words);
    assert.deepEqual(await run("home", { voiceAgentRequested: true }), words);
    assert.deepEqual(await run("away"), words);
    assert.deepEqual(await run("home", {}, false), words);
  });

  await t.test("gpt-4o-mini-transcribe keeps the comma-joined prompt", async () => {
    const requests = captureRequests(t);
    await manager("gpt-4o-mini-transcribe").processWithOpenAIAPI(audioBlob, {});
    assert.deepEqual(requests, [{ prompt: DICTIONARY, keywords: [], stream: "true" }]);
  });

  await t.test("whisper-1 keeps the prompt and never streams", async () => {
    const requests = captureRequests(t);
    await manager("whisper-1").processWithOpenAIAPI(audioBlob, {});
    assert.deepEqual(requests, [{ prompt: DICTIONARY, keywords: [], stream: null }]);
  });

  await t.test("raw fallback is not attributed to a successful cleanup", async () => {
    captureRequests(t);
    const m = manager("gpt-transcribe", {
      isReasoningAvailable: async () => true,
      async processTranscription(text) {
        this.pendingCleanupFailure = { message: "Cleanup model unavailable" };
        return text;
      },
    });
    const result = await m.processWithOpenAIAPI(audioBlob);
    assert.equal(result.text, result.rawText);
    assert.equal(result.source, "openai");
    assert.equal(m._takePendingResultExtras().cleanupFailure.message, "Cleanup model unavailable");
    m.processTranscription = async () => "Cleaned.";
    assert.equal((await m.processWithOpenAIAPI(audioBlob)).source, "openai-reasoned");
  });
});

test("gpt-transcribe keeps speech after an echoed keyword list", async (t) => {
  const { createManager } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-keyword-echo-test-",
    settingsKey: "__keywordEchoSettings",
    settings: {
      useLocalWhisper: false,
      allowLocalFallback: false,
      cloudTranscriptionProvider: "openai",
      customDictionary: ["Quartz", "Gizmo Labs", "Ember", "Cedar", "Atlas", "Comet"],
    },
  });
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const audio = new Blob(["test"], { type: "audio/webm" });
  const prefix = "Quartz. Gizmo Labs. Ember. Cedar. Atlas. Comet.";
  const cleanupInputs = [];
  const manager = createManager({
    getEffectiveSttLanguage: () => "auto",
    getTranscriptionModel: () => "gpt-transcribe",
    getTranscriptionEndpoint: () => OPENAI_ENDPOINT,
    getAPIKey: async () => "test-key",
    processTranscription: async (text) => {
      cleanupInputs.push(text);
      return text;
    },
    isReasoningAvailable: async () => false,
  });
  const transcribe = (text, stream = false) => {
    globalThis.fetch = async () => {
      if (!stream) return Response.json({ text });
      const event = JSON.stringify({ type: "transcript.text.done", text });
      return new Response(`data: ${event}\n\n`, {
        headers: { "Content-Type": "text/event-stream" },
      });
    };
    return manager.processWithOpenAIAPI(audio, { durationSeconds: 82 });
  };

  const speech = "resume. music.";
  const result = await transcribe(`${prefix} ${speech}`, true);
  assert.equal(result.rawText, speech);
  assert.equal(result.text, speech);
  assert.deepEqual(cleanupInputs, [speech]);
  assert.equal((await transcribe(`${prefix} Check Atlas again.`)).rawText, "Check Atlas again.");
  await assert.rejects(transcribe(prefix), { code: "DICTIONARY_ECHO" });
});
