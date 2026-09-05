const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { shouldSpeakCodexMessage } = require("../../src/helpers/codexReadbackFilter");
const { IncrementalJsonlReader } = require("../../src/helpers/incrementalJsonlReader");

const complete = (text) =>
  JSON.stringify({
    type: "event_msg",
    payload: { type: "task_complete", last_agent_message: text },
  }) + "\n";

function harness() {
  const files = new Map();
  const events = [];
  const memoryFs = {
    openSync: (file) => file,
    closeSync() {},
    fstatSync: (file) => ({
      size: Buffer.byteLength(files.get(file) || ""),
      ino: file,
      dev: 0,
      birthtimeMs: 0,
    }),
    readSync: (file, buffer, offset, length, position) =>
      Buffer.from(files.get(file) || "").copy(buffer, offset, position, position + length),
  };
  const mocks = {
    fs: { readFileSync: (file) => files.get(file) ?? "" },
    os: { homedir: () => "synthetic-home" },
    path,
    "./debugLogger": { debug() {}, info() {}, warn() {} },
    "./windowBroadcast": {
      broadcastToWindows: (channel, payload) => events.push({ channel, ...payload }),
    },
    "./responseReadback": { truncateForSpeech: (text) => text },
    "./codexReadbackFilter": { shouldSpeakCodexMessage },
    "./incrementalJsonlReader": {
      IncrementalJsonlReader: class extends IncrementalJsonlReader {
        constructor() {
          super({ fs: memoryFs });
        }
      },
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../../src/helpers/codexReadbackWatcher.js"), "utf8"),
    {
      module,
      require: (id) => {
        assert.ok(mocks[id], id);
        return mocks[id];
      },
      clearTimeout() {},
    }
  );
  const watcher = module.exports;
  function write(text, file = "session.jsonl") {
    files.set(file, text);
    watcher._readNewContent(file);
  }
  function append(text, file = "session.jsonl") {
    write((files.get(file) ?? "") + text, file);
  }
  write("");
  return { watcher, events, write, append };
}

test("Codex completion split across writes is read exactly once", () => {
  const h = harness();
  const event = complete("Split reply");
  h.append(event.slice(0, 65));
  h.append(event.slice(65, 85));
  assert.equal(h.events.length, 0);
  h.append(event.slice(85));
  assert.deepEqual(
    h.events.map((entry) => entry.text),
    ["Split reply"]
  );
  h.append("");
  assert.equal(h.events.length, 1);
});

test("a valid JSON object waits for the JSONL newline before delivery", () => {
  const h = harness();
  h.append(complete("Await newline").trimEnd());
  assert.equal(h.events.length, 0);
  h.append("\n");
  assert.equal(h.events[0].text, "Await newline");
});

test("complete replies are emitted while the trailing fragment waits", () => {
  const h = harness();
  const second = complete("Second");
  h.append(complete("First") + second.slice(0, 40));
  assert.deepEqual(
    h.events.map((entry) => entry.text),
    ["First"]
  );
  h.append(second.slice(40));
  assert.deepEqual(
    h.events.map((entry) => entry.text),
    ["First", "Second"]
  );
});

test("Codex baseline never replays historical replies or a historical partial line", () => {
  const h = harness();
  const old = complete("Old partial");
  h.write(complete("Old complete") + old.slice(0, 55), "existing.jsonl");
  h.append(old.slice(55) + complete("New"), "existing.jsonl");
  assert.deepEqual(
    h.events.map((entry) => entry.text),
    ["New"]
  );
});

test("fragments from separate Codex sessions never mix", () => {
  const h = harness();
  h.write("", "other.jsonl");
  const a = complete("One");
  const b = complete("Two");
  h.append(a.slice(0, 50));
  h.append(b.slice(0, 60), "other.jsonl");
  h.append(b.slice(60), "other.jsonl");
  h.append(a.slice(50));
  assert.deepEqual(
    h.events.map((entry) => entry.text),
    ["Two", "One"]
  );
});

test("malformed lines and machine output do not hide a following CRLF reply", () => {
  const h = harness();
  h.append(
    "broken json\n" + complete('{"outcome":"allow"}') + complete("Readable").replace("\n", "\r\n")
  );
  assert.deepEqual(
    h.events.map((entry) => entry.text),
    ["Readable"]
  );
});

test("truncation clears an unfinished tail before the next reply", () => {
  const h = harness();
  h.append(complete("First"));
  h.append(complete("Discarded").slice(0, 40));
  h.write("");
  h.append(complete("After truncation"));
  assert.deepEqual(
    h.events.map((entry) => entry.text),
    ["First", "After truncation"]
  );
});

test("stop resets offsets so a later observation cannot replay old replies", () => {
  const h = harness();
  h.append(complete("Partial").slice(0, 60));
  h.watcher.stop();
  h.append(complete("Historical"));
  assert.equal(h.events.length, 0);
  h.append(complete("New session reply"));
  assert.equal(h.events[0].text, "New session reply");
});
