const { Transform } = require("node:stream");
const { StringDecoder } = require("node:string_decoder");
const { stripVTControlCharacters } = require("node:util");

// Only these literal event names may reach a recording. Never pass through
// arbitrary text: transcripts, errors, paths and credentials have no fixed shape.
const EVENTS = [
  "Debug logging enabled",
  "System Info",
  "Synced startup env vars",
  "Dictation preview audio received",
  "Dictation preview chunk",
  "Process list refreshed",
  "Codex readback watcher started",
  "Codex readback watcher error",
  "Codex response skipped as machine output",
  "Codex response ready for readback",
  "Spoken feedback failed",
  "Attempting paste",
  "Paste successful",
  "Channel status requested",
  "Auto-submit voice command handled",
  "Closing idle dictation warmup connection",
  "Cloud transcribe request",
  "Cloud transcribe response",
  "Meeting transcription already prepared (warm connections)",
  "Meeting transcription prepared (meeting streams warm)",
  "Meeting transcription started in local mode",
  "AssemblyAI connection already warm",
  "AssemblyAI connection warmed up",
  "Streaming start already in progress, ignoring",
  "Returning models",
];

const HIDDEN = "[recording] Additional output hidden";
const MAX_LINE_LENGTH = 16 * 1024;

function formatRecordingLine(rawLine) {
  const line = stripVTControlCharacters(rawLine).trim();
  if (!line) return null;

  const entry = line.match(/^\[(TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\](?:\[[^\]]*\])*\s+(.*)$/);
  if (entry) {
    const [, level, message] = entry;
    const event = EVENTS.find(
      (name) => message === name || message.startsWith(`${name} `) || message.startsWith(`${name}:`)
    );
    if (event) {
      // Keep only the bounded audio counters seen in the normal terminal.
      const counters = message.match(
        /^Dictation preview audio received \{ bytes: (\d{1,9}), count: (\d{1,9}), bufferSize: (\d{1,9}) \}$/
      );
      if (counters) {
        return `[${level}] ${event} { bytes: ${counters[1]}, count: ${counters[2]}, bufferSize: ${counters[3]} }`;
      }
      return `[${level}] ${event} [details hidden]`;
    }
    return `[${level}] [details hidden]`;
  }

  if (/^VITE v\S+\s+ready in\s+\d+\s*ms/.test(line)) {
    return "[recording] Renderer development server ready";
  }
  if (/^(?:➜\s*)?(?:Local|Network):/.test(line)) {
    return "[recording] Server address and port hidden";
  }
  if (line === "[run-electron] Starting Electron with cleaned environment...") {
    return "[recording] Starting Electron";
  }
  return HIDDEN;
}

function createRecordingOutput() {
  const decoder = new StringDecoder("utf8");
  let pending = "";
  let discarding = false;
  let lastHidden = null;

  function emit(stream, line) {
    const formatted = formatRecordingLine(line);
    if (!formatted) return;
    const hiddenOnly = formatted === HIDDEN || /^\[[A-Z]+\] \[details hidden\]$/.test(formatted);
    if (!hiddenOnly || lastHidden !== formatted) stream.push(`${formatted}\n`);
    lastHidden = hiddenOnly ? formatted : null;
  }

  function consume(stream, text) {
    const parts = text.split(/[\r\n]/);
    for (let index = 0; index < parts.length; index += 1) {
      if (!discarding) {
        if (pending.length + parts[index].length > MAX_LINE_LENGTH) {
          emit(stream, "[overlong output]");
          pending = "";
          discarding = true;
        } else {
          pending += parts[index];
        }
      }
      if (index < parts.length - 1) {
        if (!discarding) emit(stream, pending);
        pending = "";
        discarding = false;
      }
    }
  }

  return new Transform({
    transform(chunk, encoding, callback) {
      consume(this, decoder.write(chunk));
      callback();
    },
    flush(callback) {
      consume(this, decoder.end());
      if (!discarding && pending) emit(this, pending);
      callback();
    },
  });
}

module.exports = { createRecordingOutput, formatRecordingLine };
