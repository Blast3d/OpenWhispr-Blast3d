import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export type AudioMode = "idle" | "playing" | "paused" | "listening" | "error";
export interface AudioState {
  mode: AudioMode;
  level: number;
  currentTime: number;
  duration: number;
  transcript?: string;
  error?: string;
}
export interface AudioController {
  unlock(): Promise<void>;
  play(blob: Blob): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  startMicrophone(): Promise<void>;
  stopMicrophone(): Promise<void>;
  dispose(): Promise<void>;
}
interface CompanionPlugin {
  addListener(event: "audioState", listener: (state: AudioState) => void): Promise<PluginListenerHandle>;
  play(options: { base64: string }): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  startMicrophone(): Promise<void>;
  stopMicrophone(): Promise<void>;
  saveCredentials(options: { value: string }): Promise<void>;
  loadCredentials(): Promise<{ value?: string }>;
  clearCredentials(): Promise<void>;
}
export const companionNative = registerPlugin<CompanionPlugin>("CompanionAudio");
export const nativeAudioAvailable = () => Capacitor.getPlatform() === "ios";
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const MAX_AUDIO_SECONDS = 600;
const initialState = (): AudioState => ({ mode: "idle", level: 0, currentTime: 0, duration: 0 });

export function createAudioController(onState: (state: AudioState) => void): AudioController {
  return nativeAudioAvailable() ? createNativeController(onState) : createBrowserController(onState);
}

function createNativeController(onState: (state: AudioState) => void): AudioController {
  let disposed = false;
  let generation = 0;
  let listenerError: unknown;
  const listener = companionNative.addListener("audioState", (state) => {
    if (!disposed) onState(state);
  }).catch((error: unknown) => {
    listenerError = error;
    if (!disposed) onState({ ...initialState(), mode: "error", error: "Native audio is unavailable. Prepare and rebuild the iOS app with the companion plugin." });
    return null;
  });
  const invoke = async (action: () => Promise<void>, request = generation) => {
    if (disposed || request !== generation) return;
    try {
      await listener;
      if (disposed || request !== generation) return;
      if (listenerError) throw listenerError;
      await action();
    }
    catch (error) {
      if (disposed || request !== generation) return;
      onState({ ...initialState(), mode: "error", error: errorMessage(error) });
      throw error;
    }
  };
  const stop = () => { generation++; return invoke(() => companionNative.stop()); };
  onState(initialState());
  return {
    unlock: () => invoke(async () => {}),
    play: async (blob) => {
      const request = ++generation;
      if (blob.size > MAX_AUDIO_BYTES) throw new Error("Audio reply exceeds the 20 MB playback limit.");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      if (request !== generation || disposed || document.hidden) return;
      await invoke(() => companionNative.play({ base64: btoa(binary) }), request);
    },
    pause: () => invoke(() => companionNative.pause()),
    resume: () => invoke(() => companionNative.resume()),
    stop,
    startMicrophone: () => { generation++; return invoke(() => companionNative.startMicrophone()); },
    stopMicrophone: () => { generation++; return invoke(() => companionNative.stopMicrophone()); },
    dispose: async () => {
      if (disposed) return;
      generation++;
      disposed = true;
      await companionNative.stop().catch(() => {});
      await (await listener.catch(() => null))?.remove();
    },
  };
}

function createBrowserController(onState: (state: AudioState) => void): AudioController {
  let context: AudioContext | undefined;
  let analyser: AnalyserNode | undefined;
  let source: AudioBufferSourceNode | undefined;
  let microphone: MediaStreamAudioSourceNode | undefined;
  let stream: MediaStream | undefined;
  let buffer: AudioBuffer | undefined;
  let offset = 0;
  let startedAt = 0;
  let frame = 0;
  let micTimeout = 0;
  let generation = 0;
  let disposed = false;
  let state = initialState();

  const emit = (patch: Partial<AudioState>) => {
    state = { ...state, ...patch };
    if (!disposed) onState({ ...state });
  };
  const unlock = async () => {
    if (disposed) throw new Error("Audio controller is closed.");
    context ??= new AudioContext();
    await context.resume();
    if (context.state !== "running") throw new Error("Tap Play to allow audio on this device.");
  };
  const clearGraph = () => {
    cancelAnimationFrame(frame);
    clearTimeout(micTimeout);
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* The source may have already ended. */ }
      source.disconnect();
      source = undefined;
    }
    microphone?.disconnect();
    microphone = undefined;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    analyser?.disconnect();
    analyser = undefined;
  };
  const stop = async () => {
    generation++;
    clearGraph();
    buffer = undefined;
    offset = 0;
    emit({ ...initialState(), error: undefined });
  };
  const fail = (error: unknown) => {
    clearGraph();
    buffer = undefined;
    emit({ ...initialState(), mode: "error", error: errorMessage(error) });
  };
  const meter = (request: number) => {
    if (request !== generation || !analyser || !context || disposed) return;
    const samples = new Float32Array(analyser.fftSize);
    const tick = () => {
      if (request !== generation || !analyser || !context || disposed) return;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const currentTime = state.mode === "playing"
        ? Math.min(state.duration, offset + context.currentTime - startedAt)
        : state.currentTime;
      emit({ level: Math.min(1, Math.sqrt(sum / samples.length) * 3), currentTime });
      frame = requestAnimationFrame(tick);
    };
    tick();
  };
  const playBuffer = (request: number) => {
    if (!context || !buffer || disposed || request !== generation) return;
    analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(analyser);
    analyser.connect(context.destination);
    startedAt = context.currentTime;
    source.onended = () => {
      if (request !== generation) return;
      clearGraph();
      offset = 0;
      buffer = undefined;
      emit({ mode: "idle", level: 0, currentTime: state.duration });
    };
    source.start(0, offset);
    emit({ mode: "playing", currentTime: offset, duration: buffer.duration, error: undefined });
    meter(request);
  };
  const pause = async () => {
    if (state.mode !== "playing" || !context) return;
    offset = Math.min(state.duration, offset + context.currentTime - startedAt);
    generation++;
    clearGraph();
    emit({ mode: "paused", level: 0, currentTime: offset });
  };
  const hidden = () => { if (document.hidden) void stop(); };
  document.addEventListener("visibilitychange", hidden);
  onState({ ...state });
  return {
    unlock,
    play: async (blob) => {
      const request = ++generation;
      clearGraph();
      buffer = undefined;
      offset = 0;
      try {
        if (blob.size > MAX_AUDIO_BYTES) throw new Error("Audio reply exceeds the 20 MB playback limit.");
        await unlock();
        if (request !== generation || disposed || document.hidden) return;
        const decoded = await context!.decodeAudioData(await blob.arrayBuffer());
        if (request !== generation || disposed || document.hidden) return;
        if (decoded.duration > MAX_AUDIO_SECONDS) throw new Error("Audio reply exceeds the ten-minute limit.");
        buffer = decoded;
        playBuffer(request);
      } catch (error) {
        if (request !== generation || disposed) return;
        fail(error);
        throw error;
      }
    },
    pause,
    resume: async () => {
      if (state.mode !== "paused" || !buffer) return;
      const request = ++generation;
      try { await unlock(); if (!document.hidden) playBuffer(request); }
      catch (error) { if (request === generation) fail(error); throw error; }
    },
    stop,
    startMicrophone: async () => {
      const request = ++generation;
      clearGraph();
      buffer = undefined;
      offset = 0;
      emit({ ...initialState(), error: undefined });
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone access requires HTTPS or this PC's localhost preview.");
        await unlock();
        if (request !== generation || disposed || document.hidden) return;
        const acquired = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (request !== generation || disposed || document.hidden) {
          acquired.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = acquired;
        analyser = context!.createAnalyser();
        analyser.fftSize = 512;
        microphone = context!.createMediaStreamSource(acquired);
        microphone.connect(analyser);
        acquired.getAudioTracks().forEach((track) => {
          track.addEventListener("ended", () => { if (request === generation) void stop(); }, { once: true });
        });
        emit({ ...initialState(), mode: "listening", error: undefined });
        meter(request);
        micTimeout = window.setTimeout(() => { if (request === generation) void stop(); }, 60_000);
      } catch (error) {
        if (request !== generation || disposed) return;
        fail(error);
        throw error;
      }
    },
    stopMicrophone: async () => { if (state.mode !== "playing" && state.mode !== "paused") await stop(); },
    dispose: async () => {
      if (disposed) return;
      await stop();
      disposed = true;
      document.removeEventListener("visibilitychange", hidden);
      await context?.close();
    },
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === "NotAllowedError") return "Microphone permission was denied. Allow it in your device settings, then try again.";
  return error instanceof Error ? error.message : "Audio is unavailable. Try again.";
}
