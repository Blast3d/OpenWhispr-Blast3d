const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const jsonl = (entry) => JSON.stringify(entry) + "\n";

test("Cursor reads appended replies across writes without reading old turns or whole files", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-cursor-watch-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "session.jsonl");
  const assistant = (text) => jsonl({ role: "assistant", content: text });
  const success = jsonl({ type: "turn_ended", status: "success" });
  fs.writeFileSync(file, assistant("Old reply") + success);
  const events = [];
  const module = { exports: {} };
  const mocks = {
    fs,
    os,
    path,
    "./debugLogger": { info() {}, warn() {}, debug() {} },
    "./windowBroadcast": { broadcastToWindows: (_channel, data) => events.push(data) },
    "./responseReadback": { truncateForSpeech: (text) => text },
    "./cursorTranscript": require("../../src/helpers/cursorTranscript"),
    "./incrementalJsonlReader": require("../../src/helpers/incrementalJsonlReader"),
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../../src/helpers/cursorReadbackWatcher.js"), "utf8"),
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
  const append = (data) => {
    fs.appendFileSync(file, data);
    watcher._readNewContent(file);
  };
  watcher._readNewContent(file);
  append(success); // A completion marker alone cannot replay the previous reply.
  assert.equal(events.length, 0);
  append(assistant("New 🎧 reply"));
  append(success.slice(0, 15));
  assert.equal(events.length, 0);
  append(success.slice(15));
  assert.equal(events[0].text, "New 🎧 reply");
  append(assistant("Failed turn") + jsonl({ type: "turn_ended", status: "error" }));
  append(success);
  assert.equal(events.length, 1);
  watcher.stop();
  append(assistant("Historical after stop") + success);
  assert.equal(events.length, 1);
});
