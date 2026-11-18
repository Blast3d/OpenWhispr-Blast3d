const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const jsonl = (entry) => JSON.stringify(entry) + "\n";

test("Cursor reads appended replies across writes without reading old turns or whole files", async (t) => {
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
  const { buildReadbackRequest } = require("../../scripts/cursor-stop-hook");
  const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
  const session = new HandsFreeSession();
  for (const messageId of ["message-one", "message-two"]) {
    append(
      jsonl({ role: "user", content: "Continue" }) +
        jsonl({ role: "assistant", id: messageId, content: "Done." }) +
        success
    );
    const watched = events.at(-1);
    const hooked = await buildReadbackRequest({
      conversation_id: "session",
      generation_id: `generation-${messageId}`,
      transcript_path: file,
      status: "completed",
      text: "Done.",
    });
    assert.match(watched.sourceEventId, /^cursor-response:[a-f0-9]{64}$/);
    assert.equal(hooked.sourceEventId, watched.sourceEventId);
    assert.ok(session.receive("cursor", watched), "a later identical final remains distinct");
    assert.equal(
      session.receive("cursor", hooked),
      null,
      "hook plus watcher deliver the same event once"
    );
  }
  assert.notEqual(events[1].sourceEventId, events[2].sourceEventId);
  watcher.stop();
  append(assistant("Historical after stop") + success);
  assert.equal(events.length, 3);
});

test("Cursor baselines existing sessions and reads the first complete turn in a new session", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ow-cursor-prime-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const projectsDir = path.join(home, ".cursor", "projects");
  const project = "c-Users-test-project";
  const transcript = (id) =>
    path.join(projectsDir, project, "agent-transcripts", id, `${id}.jsonl`);
  const oldFile = transcript("old-session");
  fs.mkdirSync(path.dirname(oldFile), { recursive: true });
  fs.writeFileSync(
    oldFile,
    jsonl({ role: "assistant", content: "Historical answer" }) +
      jsonl({ type: "turn_ended", status: "success" })
  );

  const events = [];
  const module = { exports: {} };
  const mocks = {
    fs,
    os: { homedir: () => home },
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
      process: { platform: "win32" },
      require: (id) => mocks[id],
      setTimeout: () => 1,
      clearTimeout() {},
    }
  );
  const watcher = module.exports;
  watcher._primeExistingTranscripts(projectsDir);
  watcher.startedAt = Date.now() - 1000;

  fs.appendFileSync(
    oldFile,
    jsonl({ role: "user", content: "new request" }) +
      jsonl({ role: "assistant", content: "New answer" }) +
      jsonl({ type: "turn_ended", status: "success" })
  );
  watcher._readNewContent(oldFile);
  assert.deepEqual(
    events.map((event) => event.text),
    ["New answer"]
  );

  const newFile = transcript("new-session");
  fs.mkdirSync(path.dirname(newFile), { recursive: true });
  fs.writeFileSync(
    newFile,
    jsonl({ role: "user", content: "first request" }) +
      jsonl({ role: "assistant", content: "First answer" }) +
      jsonl({ type: "turn_ended", status: "success" })
  );
  watcher._readNewContent(newFile);
  watcher._readNewContent(newFile);
  assert.deepEqual(
    events.map((event) => event.text),
    ["New answer", "First answer"]
  );
  assert.equal(events[1].sessionId, "new-session");

  watcher._onChange(
    projectsDir,
    path.join(project, "agent-transcripts", "new-session", "subagents", "helper.jsonl")
  );
  assert.equal(watcher.pendingTimers.size, 0);
});

test(
  "Cursor filesystem watcher delivers a newly appended final without replaying history",
  {
    skip: process.platform !== "win32",
    timeout: 5000,
  },
  async (t) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ow-cursor-fs-watch-"));
    let watcher;
    t.after(() => {
      watcher?.stop();
      fs.rmSync(home, { recursive: true, force: true });
    });
    const file = path.join(
      home,
      ".cursor",
      "projects",
      "test-project",
      "agent-transcripts",
      "test-session",
      "test-session.jsonl"
    );
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      jsonl({ role: "assistant", content: "Old answer" }) +
        jsonl({ type: "turn_ended", status: "success" })
    );
    let delivered;
    const received = new Promise((resolve) => {
      delivered = resolve;
    });
    const module = { exports: {} };
    const mocks = {
      fs,
      os: { homedir: () => home },
      path,
      "./debugLogger": { info() {}, warn() {}, debug() {} },
      "./windowBroadcast": { broadcastToWindows: (_channel, data) => delivered(data) },
      "./responseReadback": { truncateForSpeech: (text) => text },
      "./cursorTranscript": require("../../src/helpers/cursorTranscript"),
      "./incrementalJsonlReader": require("../../src/helpers/incrementalJsonlReader"),
    };
    vm.runInNewContext(
      fs.readFileSync(path.join(__dirname, "../../src/helpers/cursorReadbackWatcher.js"), "utf8"),
      {
        module,
        process: { platform: "win32" },
        require: (id) => mocks[id],
        setTimeout,
        clearTimeout,
      }
    );
    watcher = module.exports;
    watcher.start();
    fs.appendFileSync(
      file,
      jsonl({ role: "user", content: "test" }) +
        jsonl({ role: "assistant", content: "Fresh answer" }) +
        jsonl({ type: "turn_ended", status: "success" })
    );
    const result = await Promise.race([
      received,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Cursor watcher timeout")), 3000)
      ),
    ]);
    assert.equal(result.text, "Fresh answer");
    assert.equal(result.sessionId, "test-session");
  }
);
