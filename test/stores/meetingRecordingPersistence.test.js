const test = require("node:test");
const assert = require("node:assert/strict");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

async function setup(
  t,
  {
    updateNote = async () => ({ success: true }),
    getNote,
    captureAudio = false,
    listRecovery = async () => ({ available: true, entries: [], issues: [], blockedNoteIds: [] }),
    saveSnapshot,
    retryRecovery,
  } = {}
) {
  const listeners = new Set();
  const audioChunks = [];
  let diarizationListener;
  const emit = (text, timestamp = 1000) => {
    for (const listener of listeners)
      listener({ text, source: "system", type: "final", timestamp });
  };
  let stopHook = () => {};
  installBrowserGlobals(t, {
    window: {
      setTimeout,
      electronAPI: {
        checkSystemAudioAccess: async () => ({ mode: "native", strategy: "windows-loopback" }),
        meetingTranscriptionStart: async () => ({
          success: true,
          systemAudioMode: "native",
          systemAudioStrategy: "windows-loopback",
        }),
        meetingTranscriptionStop: async () => {
          stopHook();
          return { success: true, transcript: "early tail" };
        },
        onMeetingTranscriptionSegment: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        onMeetingDiarizationComplete: (listener) => {
          diarizationListener = listener;
        },
        meetingTranscriptionSend: (chunk, source) => audioChunks.push({ chunk, source }),
        updateNote,
        getNote,
        listMeetingTranscriptRecovery: listRecovery,
        saveMeetingTranscriptSnapshot:
          saveSnapshot ??
          (async (request) => {
            const result = await updateNote(request.noteId, { transcript: request.transcript });
            return {
              success: result.success,
              status: result.success ? "saved" : "pending",
              recovery: result.success ? "none" : "memory-only",
              ref: {
                noteId: request.noteId,
                draftId: request.draftId,
                snapshotId: request.snapshotId,
                sequence: request.sequence,
              },
            };
          }),
        retryMeetingTranscriptRecovery: retryRecovery,
      },
    },
  });
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const stream = { getTracks: () => [], getAudioTracks: () => [] };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => {
          if (captureAudio) return stream;
          throw new Error("synthetic no microphone");
        },
      },
    },
  });
  if (captureAudio) {
    const originalContext = globalThis.AudioContext;
    const originalNode = globalThis.AudioWorkletNode;
    const node = () => ({ connect() {}, disconnect() {} });
    globalThis.AudioContext = class {
      state = "running";
      audioWorklet = { addModule: async () => {} };
      createMediaStreamSource() {
        return node();
      }
      createGain() {
        return { ...node(), gain: { value: 1 } };
      }
      createAnalyser() {
        return node();
      }
      async close() {}
    };
    globalThis.AudioWorkletNode = class {
      port = {
        onmessage: null,
        postMessage: (message) => {
          if (message === "stop") this.port.onmessage?.({ data: new Uint8Array([1, 2]).buffer });
        },
      };
      connect() {}
      disconnect() {}
    };
    t.after(() => {
      if (originalContext) globalThis.AudioContext = originalContext;
      else delete globalThis.AudioContext;
      if (originalNode) globalThis.AudioWorkletNode = originalNode;
      else delete globalThis.AudioWorkletNode;
    });
  }
  t.after(() => {
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
  });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-meeting-persistence-test-",
    mockModules: {
      "/stores/settingsStore":
        'export const getSettings = () => ({ transcriptionMode: "local", preferredLanguage: "en" }); export const selectResolvedMeetingTranscription = getSettings;',
      "/stores/policyRules": "export const isTranscriptionContextAllowed = () => true;",
      "/helpers/microphoneSelection":
        "export const resolvePreferredMicrophone = async () => ({ device: null });",
      "/helpers/activeMicRecovery":
        "export class ActiveMicRecoveryController { async start() {} stop() {} }",
      "/utils/logger": "export default {debug(){}, info(){}, warn(){}, error(){}};",
    },
  });
  const store = await vite.ssrLoadModule("/stores/meetingRecordingStore.ts");
  return {
    store,
    emit,
    listeners,
    audioChunks,
    emitDiarization: (data) => diarizationListener(data),
    setStopHook: (hook) => {
      stopHook = hook;
    },
  };
}

test("final save failure remains retryable after navigation and rejects re-recording over that note", async (t) => {
  let success = false;
  const writes = [];
  const { store, emit } = await setup(t, {
    updateNote: async (id, data) => {
      writes.push([id, data]);
      return { success };
    },
  });
  await store.startRecording({ noteId: 7, noteTitle: "Fixture", folderId: null });
  assert.equal(store.useMeetingRecordingStore.getState().isRecording, true);
  emit("retained text");
  await store.stopRecording();
  assert.equal(store.useMeetingRecordingStore.getState().pendingTranscriptSaveCount, 1);
  assert.equal(store.useMeetingRecordingStore.getState().error, "transcriptSaveFailed");
  assert.equal(
    await store.startRecording({ noteId: 7, noteTitle: "Fixture", folderId: null }),
    false
  );
  // Another recording/view can replace live state without replacing the retry.
  store.useMeetingRecordingStore.setState({ recordingNoteId: 8, segments: [], transcript: "" });
  success = true;
  assert.equal(await store.retryPendingMeetingTranscriptSaves(), true);
  assert.equal(store.useMeetingRecordingStore.getState().pendingTranscriptSaveCount, 0);
  assert.equal(writes.at(-1)[0], 7);
  assert.equal(JSON.parse(writes.at(-1)[1].transcript)[0].text, "retained text");
});

test("stop keeps final transcription listeners until main has flushed the tail", async (t) => {
  const writes = [];
  const { store, emit, listeners, setStopHook } = await setup(t, {
    updateNote: async (_id, data) => {
      writes.push(data.transcript);
      return { success: true };
    },
  });
  await store.startRecording({ noteId: 9, noteTitle: "Fixture", folderId: null });
  emit("early");
  setStopHook(() => emit("tail"));
  await store.stopRecording();
  assert.deepEqual(
    JSON.parse(writes.at(-1)).map((s) => s.text),
    ["early", "tail"]
  );
  assert.equal(listeners.size, 0, "listeners still detach after main stops");
});

test("stopping a meeting forwards the microphone worklet's final partial audio chunk", async (t) => {
  const { store, audioChunks, setStopHook } = await setup(t, { captureAudio: true });
  await store.startRecording({ noteId: 12, noteTitle: "Fixture", folderId: null });
  assert.equal(store.useMeetingRecordingStore.getState().isRecording, true);
  setStopHook(() => {
    assert.equal(audioChunks.length, 1, "audio flush must reach main before transcription stop");
    assert.equal(audioChunks[0].source, "mic");
    assert.deepEqual([...new Uint8Array(audioChunks[0].chunk)], [1, 2]);
  });
  await store.stopRecording();
  assert.equal(store.useMeetingRecordingStore.getState().isTranscribing, false);
});

test("a rejected main stop still releases transcription listeners and records the error", async (t) => {
  const { store, emit, listeners, setStopHook } = await setup(t);
  await store.startRecording({ noteId: 13, noteTitle: "Fixture", folderId: null });
  emit("keep me");
  setStopHook(() => {
    throw new Error("synthetic stop failed");
  });
  await store.stopRecording();
  assert.equal(listeners.size, 0);
  assert.equal(store.useMeetingRecordingStore.getState().error, "synthetic stop failed");
  assert.equal(store.useMeetingRecordingStore.getState().isTranscribing, false);
});

test("diarization sent during stop enriches the saved final tail after raw persistence finishes", async (t) => {
  let transcript = "[]";
  const events = [];
  const { store, emit, emitDiarization, setStopHook } = await setup(t, {
    updateNote: async (_id, data) => {
      transcript = data.transcript;
      events.push(
        `save:${JSON.parse(transcript)
          .map((s) => s.text)
          .join("|")}`
      );
      return { success: true };
    },
    getNote: async () => {
      events.push("read");
      return { id: 14, transcript };
    },
  });
  await store.startRecording({ noteId: 14, noteTitle: "Fixture", folderId: null });
  emit("early", 1000);
  setStopHook(() => {
    emit("tail", 2000);
    emitDiarization({
      noteId: 14,
      sessionId: "fixture-diar",
      segments: [
        {
          text: "early",
          source: "system",
          timestamp: 1000,
          speaker: "speaker_0",
          speakerName: "Fixture Speaker",
        },
        {
          text: "tail",
          source: "system",
          timestamp: 2000,
          speaker: "speaker_0",
          speakerName: "Fixture Speaker",
        },
      ],
    });
  });
  await store.stopRecording();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["save:early", "save:early|tail", "read", "save:early|tail"]);
  assert.deepEqual(
    JSON.parse(transcript).map((s) => s.speakerName),
    ["Fixture Speaker", "Fixture Speaker"]
  );
  await store.saveCurrentMeetingTranscript();
  assert.equal(events.length, 4, "a late autosave must not overwrite completed speaker labels");
});

test("delayed diarization waits for a slow periodic save before reading its transcript", async (t) => {
  let transcript = "[]";
  let releaseWrite;
  const writing = new Promise((resolve) => {
    releaseWrite = resolve;
  });
  let reads = 0;
  const { store, emit, emitDiarization } = await setup(t, {
    updateNote: async (_id, data) => {
      await writing;
      transcript = data.transcript;
      return { success: true };
    },
    getNote: async () => {
      reads++;
      return { id: 15, transcript };
    },
  });
  await store.startRecording({ noteId: 15, noteTitle: "Fixture", folderId: null });
  emit("old words", 1000);
  emit("new tail", 2000);
  const pending = store.saveCurrentMeetingTranscript();
  await new Promise((resolve) => setImmediate(resolve));
  emitDiarization({
    noteId: 15,
    sessionId: "prior-session",
    segments: [
      { text: "old words", source: "system", timestamp: 1000, speakerName: "Fixture Speaker" },
    ],
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 0, "the note read shares the periodic write queue");
  releaseWrite();
  await pending;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    JSON.parse(transcript).map((s) => s.text),
    ["old words", "new tail"]
  );
  assert.equal(
    store.useMeetingRecordingStore.getState().completedDiarization,
    null,
    "an old completion must not overlay an active recording"
  );
  await store.stopRecording();
});

test("a periodic tail queued during a delayed diarization read is merged before writing", async (t) => {
  let transcript = "[]";
  let releaseRead;
  const reading = new Promise((resolve) => {
    releaseRead = resolve;
  });
  let readStarted = false;
  const { store, emit, emitDiarization } = await setup(t, {
    updateNote: async (_id, data) => {
      transcript = data.transcript;
      return { success: true };
    },
    getNote: async () => {
      const snapshot = transcript;
      readStarted = true;
      await reading;
      return { id: 16, transcript: snapshot };
    },
  });
  await store.startRecording({ noteId: 16, noteTitle: "Fixture", folderId: null });
  emit("old words", 1000);
  await store.saveCurrentMeetingTranscript();
  emitDiarization({
    noteId: 16,
    sessionId: "prior-session",
    segments: [
      { text: "old words", source: "system", timestamp: 1000, speakerName: "Fixture Speaker" },
    ],
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(readStarted, true);
  emit("new tail", 2000);
  const pending = store.saveCurrentMeetingTranscript();
  releaseRead();
  await pending;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    JSON.parse(transcript).map((s) => s.text),
    ["old words", "new tail"]
  );
  assert.equal(JSON.parse(transcript)[0].speakerName, "Fixture Speaker");
  await store.stopRecording();
});

const recoveredRecord = (overrides = {}) => ({
  version: 1,
  noteId: 40,
  draftId: "restored",
  snapshotId: "snapshot",
  sequence: 3,
  transcript: "retained meeting text",
  baseline: {
    clientNoteId: "fixture-note",
    createdAt: "2026-09-08T10:00:00.000Z",
    revision: "b".repeat(64),
  },
  createdAt: "2026-09-08T11:00:00.000Z",
  updatedAt: "2026-09-08T11:00:00.000Z",
  failureCode: "save-failed",
  ...overrides,
});

test("an early recording click waits for recovery discovery and cannot replace the recovered note", async (t) => {
  let releaseDiscovery;
  const discovery = new Promise((resolve) => {
    releaseDiscovery = resolve;
  });
  let scans = 0;
  let writes = 0;
  const { store } = await setup(t, {
    listRecovery: async () => {
      scans++;
      return discovery;
    },
    saveSnapshot: async () => {
      writes++;
    },
  });
  const mountedDiscovery = store.initializeMeetingTranscriptRecovery();
  const start = store.startRecording({ noteId: 40, noteTitle: "Fixture", folderId: null });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(scans, 1, "mount and early start share a single discovery");
  assert.equal(store.useMeetingRecordingStore.getState().isRecording, false);
  releaseDiscovery({
    available: true,
    entries: [recoveredRecord()],
    issues: [],
    blockedNoteIds: [],
  });
  assert.equal(await mountedDiscovery, true);
  assert.equal(await start, false);
  assert.equal(writes, 0, "load and refused start must not retry or write");
  assert.equal(store.useMeetingRecordingStore.getState().pendingTranscriptSaveCount, 1);
  assert.equal(
    store.useMeetingRecordingStore.getState().transcriptRecoveryEntries[0].recovery,
    "durable"
  );
});

test("unknown inventory blocks all new recordings until an explicit healthy rescan", async (t) => {
  let healthy = false;
  let scans = 0;
  const { store } = await setup(t, {
    listRecovery: async () => {
      scans++;
      if (!healthy) throw Error("synthetic private path must not reach state");
      return { available: true, entries: [], issues: [], blockedNoteIds: [] };
    },
  });
  assert.equal(
    await store.startRecording({ noteId: 41, noteTitle: "Fixture", folderId: null }),
    false
  );
  assert.equal(
    store.useMeetingRecordingStore.getState().transcriptRecoveryInitialization,
    "unavailable"
  );
  assert.doesNotMatch(
    JSON.stringify(store.useMeetingRecordingStore.getState().transcriptRecoveryIssues),
    /private path/
  );
  assert.equal(
    await store.startRecording({ noteId: 42, noteTitle: "Fixture", folderId: null }),
    false
  );
  assert.equal(scans, 1, "recording clicks do not silently reset failed discovery");
  healthy = true;
  assert.equal(await store.initializeMeetingTranscriptRecovery(true), true);
  assert.equal(
    await store.startRecording({ noteId: 42, noteTitle: "Fixture", folderId: null }),
    true
  );
  await store.stopRecording();
});

test("healthy recovery remains visible beside corrupt inventory and its blocked note cannot record", async (t) => {
  const { store } = await setup(t, {
    listRecovery: async () => ({
      available: true,
      entries: [recoveredRecord()],
      issues: [{ code: "corrupt-record", noteId: 43, message: "A recovery copy needs review." }],
      blockedNoteIds: [43],
    }),
  });
  await store.initializeMeetingTranscriptRecovery();
  assert.equal(store.useMeetingRecordingStore.getState().transcriptRecoveryEntries.length, 1);
  assert.equal(store.useMeetingRecordingStore.getState().transcriptRecoveryIssues.length, 1);
  assert.equal(
    await store.startRecording({ noteId: 43, noteTitle: "Fixture", folderId: null }),
    false
  );
  assert.equal(store.useMeetingRecordingStore.getState().isRecording, false);
});

test("explicit restored retry uses the durable token and confirmed save clears pending state", async (t) => {
  const retries = [];
  const { store } = await setup(t, {
    listRecovery: async () => ({
      available: true,
      entries: [recoveredRecord()],
      issues: [],
      blockedNoteIds: [],
    }),
    saveSnapshot: async () => {
      throw Error("restored retry must use its exact journal token");
    },
    retryRecovery: async (ref) => {
      retries.push(ref);
      return { success: true, status: "already-saved", recovery: "none", ref };
    },
  });
  await store.initializeMeetingTranscriptRecovery();
  assert.equal(retries.length, 0);
  assert.equal(await store.retryPendingMeetingTranscriptSaves(40), true);
  assert.deepEqual(retries, [
    { noteId: 40, draftId: "restored", snapshotId: "snapshot", sequence: 3 },
  ]);
  assert.equal(store.useMeetingRecordingStore.getState().pendingTranscriptSaveCount, 0);
});
