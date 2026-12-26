const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { shouldSpeakCodexMessage } = require("../../src/helpers/codexReadbackFilter");
const { IncrementalJsonlReader } = require("../../src/helpers/incrementalJsonlReader");
const helperReadbackSummary = require("../../src/helpers/helperReadbackSummary");
const { CodexActivity } = require("../../src/helpers/codexActivity");
const { buildReadbackRequest } = require("../../scripts/claude-code-stop-hook");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");

const complete = (text) =>
  JSON.stringify({
    type: "event_msg",
    payload: { type: "task_complete", last_agent_message: text },
  }) + "\n";

const sessionMeta = (payload) => JSON.stringify({ type: "session_meta", payload }) + "\n";

const HELPER_NOW = Date.parse("2026-09-11T01:00:00.000Z");

function helperMeta(overrides = {}) {
  return {
    id: "helper",
    parent_thread_id: "parent",
    timestamp: new Date(HELPER_NOW - 20500).toISOString(),
    cwd: "project",
    thread_source: "subagent",
    agent_nickname: "Kepler",
    source: { subagent: { thread_spawn: { parent_thread_id: "parent", depth: 1 } } },
    ...overrides,
  };
}

function helperComplete(text = "The check passed. No files were changed.", payload = {}, record = {}) {
  return JSON.stringify({
    timestamp: new Date(HELPER_NOW - 4500).toISOString(),
    type: "event_msg",
    payload: {
      type: "task_complete",
      last_agent_message: text,
      turn_id: "helper-turn",
      started_at: HELPER_NOW / 1000 - 20,
      completed_at: HELPER_NOW / 1000 - 5,
      ...payload,
    },
    ...record,
  }) + "\n";
}

function harness({ helpersEnabled = false, realDelivery = false } = {}) {
  const files = new Map();
  const events = [];
  const activity = new CodexActivity();
  const session = new HandsFreeSession();
  const broadcaster = { exports: {} };
  if (realDelivery) {
    vm.runInNewContext(
      fs.readFileSync(path.join(__dirname, "../../src/helpers/windowBroadcast.js"), "utf8"),
      {
        module: broadcaster,
        require: (name) => name === "electron"
          ? { BrowserWindow: { getAllWindows: () => [{
            isDestroyed: () => false,
            webContents: { send: (channel, payload) => events.push({ channel, ...payload }) },
          }] } }
          : { handsFreeSession: session, RESPONSE_CHANNELS: { "codex-response-ready": "codex" } },
      }
    );
  }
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
    "./astraModels": require("../../src/helpers/astraModels"),
    "./completionQuestion": require("../../src/helpers/completionQuestion"),
    "./handsFreeSession": { handsFreeSession: session },
    "./windowBroadcast": realDelivery ? broadcaster.exports : {
      broadcastToWindows: (channel, payload) => events.push({ channel, ...payload }),
    },
    "./responseReadback": { truncateForSpeech: (text) => text },
    "./codexReadbackFilter": { shouldSpeakCodexMessage },
    "./helperReadbackSettings": { isHelperReadbackEnabled: () => helpersEnabled },
    "./helperReadbackSummary": helperReadbackSummary,
    "./codexActivity": { codexActivity: activity },
    "./acknowledgmentReadback": require("../../src/helpers/acknowledgmentReadback"),
    "./incrementalJsonlReader": {
      IncrementalJsonlReader: class extends IncrementalJsonlReader {
        constructor(options) {
          super({ ...options, fs: memoryFs });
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
      setTimeout() {
        return 1;
      },
      Date: class extends Date {
        static now() {
          return HELPER_NOW;
        }
      },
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
  return {
    watcher, activity, events, write, append, session,
    setRemoteDelivery: (observer) => broadcaster.exports.setCompletionNotificationObserver(observer),
    setHelpersEnabled: (enabled) => { helpersEnabled = enabled; },
  };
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

test("only a fresh matching Astra turn on a verified parent session carries a model", () => {
  const h = harness();
  const turnId = "12345678-1234-4234-8234-123456789abc";
  const stamp = new Date(HELPER_NOW - 4000).toISOString();
  const record = (type, payload) => JSON.stringify({ timestamp: stamp, type, payload }) + "\n";
  const start = (id = turnId) => record("event_msg", {
    type: "task_started", turn_id: id, started_at: HELPER_NOW / 1000 - 5,
  });
  const context = (model, id = turnId) => record("turn_context", { turn_id: id, model });
  const end = (id = turnId) => record("event_msg", {
    type: "task_complete", turn_id: id, started_at: HELPER_NOW / 1000 - 5,
    completed_at: HELPER_NOW / 1000 - 4, last_agent_message: "A readable reply.",
  });
  // Sessions can start their first turn in the same second as the header.
  const header = sessionMeta({ id: "parent", source: "vscode", timestamp: new Date(HELPER_NOW - 4801).toISOString() });
  h.write(header, "model.jsonl");
  h.append(start() + context("gpt-6.3-astra") + end(), "model.jsonl");
  assert.equal(h.events.at(-1).speakerModel, "gpt-6.3-astra");
  h.append(start() + context("gpt-6.2-astra") + end(), "model.jsonl");
  assert.equal(h.events.at(-1).speakerModel, "gpt-6.2-astra");
  h.append(start() + context("gpt-6-astra") + end(), "model.jsonl");
  assert.equal(h.events.at(-1).speakerModel, "gpt-6-astra");
  h.append(start() + context("gpt-6.2-sol") + end(), "model.jsonl");
  assert.equal(h.events.at(-1).speakerModel, undefined);
  h.append(start() + context("gpt-6.2-astra", "87654321-4321-4321-8321-cba987654321") + end(), "model.jsonl");
  assert.equal(h.events.at(-1).speakerModel, undefined);
  h.append(context("gpt-6.2-astra") + end(), "model.jsonl");
  assert.equal(h.events.at(-1).speakerModel, undefined);
  h.append(start() + context("gpt-6.2-astra") + context("gpt-6.2-sol") + end(), "model.jsonl");
  assert.equal(h.events.at(-1).speakerModel, undefined);
  h.append(start() + context("gpt-6.2-astra") + sessionMeta({ id: "copied" }) + end(), "model.jsonl");
  assert.equal(h.events.at(-1).speakerModel, undefined);
  h.append(record("event_msg", { type: "user_message", message: "New turn" }) + start() + context("gpt-6-astra") + end(), "model.jsonl");
  assert.equal(h.events.at(-1).speakerModel, "gpt-6-astra");
  h.append(start() + context("gpt-6.2-astra"), "model.jsonl");
  h.write("", "model.jsonl");
  h.append(header + end(), "model.jsonl");
  assert.equal(h.events.at(-1).speakerModel, undefined);
  h.watcher.stop();
  h.append(start() + context("gpt-6.2-astra"), "model.jsonl");
  h.append(end(), "model.jsonl");
  assert.equal(h.events.at(-1).speakerModel, undefined);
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

test("helper completion stays silent and the parent final is read once", () => {
  const h = harness();
  h.write(sessionMeta({ id: "parent", source: "vscode", cwd: "project" }), "parent.jsonl");
  h.write(
    sessionMeta({
      id: "helper",
      source: { subagent: { thread_spawn: { parent_thread_id: "parent", depth: 1 } } },
    }),
    "helper.jsonl"
  );
  h.append(complete("Internal helper findings"), "helper.jsonl");
  h.append(complete("Final answer for the user"), "parent.jsonl");
  assert.deepEqual(
    h.events.map(({ text, sessionId, project }) => ({ text, sessionId, project })),
    [{ text: "Final answer for the user", sessionId: "parent", project: "project" }]
  );
});

test("copied parent metadata cannot turn a baselined helper into a user session", () => {
  const h = harness();
  h.write(
    sessionMeta({ id: "helper", thread_source: "subagent", parent_thread_id: "parent" }),
    "helper.jsonl"
  );
  h.append(
    sessionMeta({ id: "parent", source: "vscode", thread_source: "user" }) +
      complete("Copied historical parent reply") +
      sessionMeta({ id: "parent", source: "vscode", thread_source: "user" }) +
      complete("Helper's own final reply"),
    "helper.jsonl"
  );
  assert.equal(h.events.length, 0);
});

test("a helper header split across new writes retains its identity through copied history", () => {
  const h = harness();
  const header = sessionMeta({ id: "helper", source: "subagent" });
  h.append(header.slice(0, 40));
  h.append(
    header.slice(40) +
      sessionMeta({ id: "parent", source: "vscode" }) +
      complete("Internal helper findings")
  );
  assert.equal(h.events.length, 0);
});

test("human CLI and manually forked sessions remain readable under their own identity", () => {
  const h = harness();
  h.write(
    sessionMeta({ id: "human-fork", forked_from_id: "parent", source: "cli" }),
    "fork.jsonl"
  );
  h.append(
    sessionMeta({ id: "parent", source: "vscode" }) + complete("Human fork final"),
    "fork.jsonl"
  );
  assert.deepEqual(
    h.events.map(({ text, sessionId }) => ({ text, sessionId })),
    [{ text: "Human fork final", sessionId: "human-fork" }]
  );
});

test("a helper first observed mid-header cannot fall back to copied parent metadata", () => {
  const h = harness();
  const header = sessionMeta({ id: "helper", source: { subagent: "review" } });
  h.write(header.slice(0, 35), "helper.jsonl");
  h.append(
    header.slice(35) +
      sessionMeta({ id: "parent", source: "vscode" }) +
      complete("Internal helper findings"),
    "helper.jsonl"
  );
  assert.equal(h.events.length, 0);
});

test("a helper header larger than 64KB still identifies the session before readback", () => {
  const h = harness();
  h.write(
    sessionMeta({ padding: "x".repeat(70 * 1024), id: "helper", source: "subagent" }),
    "helper.jsonl"
  );
  h.append(complete("Internal helper findings"), "helper.jsonl");
  assert.equal(h.events.length, 0);
});

test("an oversized unknown header cannot authorize readback through parent metadata", () => {
  const h = harness();
  h.watcher.reader.maxLineBytes = 128;
  h.write(
    sessionMeta({ padding: "x".repeat(256), id: "helper", source: "subagent" }),
    "helper.jsonl"
  );
  h.append(
    sessionMeta({ id: "parent", source: "vscode" }) + complete("Internal helper findings"),
    "helper.jsonl"
  );
  assert.equal(h.events.length, 0);
});

test("enabled helper excerpts use the parent conversation and preserve helper speaker identity", () => {
  const h = harness({ helpersEnabled: true });
  h.write(sessionMeta(helperMeta()), "helper.jsonl");
  h.append(helperComplete(), "helper.jsonl");
  assert.deepEqual(h.events.map((event) => ({ ...event })), [{
    channel: "codex-response-ready",
    text: "Helper Kepler. The check passed. No files were changed.",
    sessionId: "parent",
    helperSessionId: "helper",
    speakerRole: "helper",
    speakerName: "Kepler",
    project: "project",
  }]);
});

test("enabled helper mode never replays copied parent completions with fresh wrapper timestamps", () => {
  const h = harness({ helpersEnabled: true });
  h.write(sessionMeta(helperMeta()), "helper.jsonl");
  h.append(
    sessionMeta({ id: "parent", source: "vscode" }) +
      helperComplete("Old parent reply.", {
        started_at: HELPER_NOW / 1000 - 100,
        completed_at: HELPER_NOW / 1000 - 30,
      }) + helperComplete(),
    "helper.jsonl"
  );
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].speakerName, "Kepler");
  assert.doesNotMatch(h.events[0].text, /Old parent/);
});

test("helper own-turn timing rejects ambiguity, malformed records and future timestamps", () => {
  const h = harness({ helpersEnabled: true });
  h.write(sessionMeta(helperMeta()), "helper.jsonl");
  const badPayloads = [
    { started_at: HELPER_NOW / 1000 - 21, completed_at: HELPER_NOW / 1000 - 21 },
    { started_at: HELPER_NOW / 1000 - 22 },
    { started_at: HELPER_NOW / 1000 - 2, completed_at: HELPER_NOW / 1000 - 5 },
    { completed_at: HELPER_NOW / 1000 + 2 },
    { started_at: "1789088380" },
    { completed_at: null },
    { completed_at: 1789088395.5 },
    { turn_id: "" },
    { turn_id: "x".repeat(513) },
  ];
  for (const payload of badPayloads) h.append(helperComplete("Invalid.", payload), "helper.jsonl");
  h.append(helperComplete("Invalid.", {}, { timestamp: "not a date" }), "helper.jsonl");
  h.append(helperComplete("Invalid.", {}, {
    timestamp: new Date(HELPER_NOW + 1000).toISOString(),
  }), "helper.jsonl");
  h.append(helperComplete("Invalid.", {}, {
    timestamp: new Date(HELPER_NOW - 30000).toISOString(),
  }), "helper.jsonl");
  assert.equal(h.events.length, 0);
  h.append(helperComplete(), "helper.jsonl");
  assert.equal(h.events.length, 1);
});

test("helper mode requires real spawned-session metadata and consistent parent identity", () => {
  const badMetadata = [
    { source: "subagent" },
    { source: { subagent: "review" } },
    { source: { subagent: { thread_spawn: [] } } },
    { source: { subagent: { thread_spawn: { parent_thread_id: "parent", depth: 0 } } } },
    { source: { subagent: { thread_spawn: { depth: 1 } } } },
    { parent_thread_id: "wrong-parent" },
    { id: "parent" },
    { id: "" },
    { timestamp: "not a date" },
    { timestamp: new Date(HELPER_NOW + 1000).toISOString() },
    { thread_source: "user" },
  ];
  for (const metadata of badMetadata) {
    const h = harness({ helpersEnabled: true });
    h.write(sessionMeta(helperMeta(metadata)), "helper.jsonl");
    h.append(helperComplete(), "helper.jsonl");
    assert.equal(h.events.length, 0, JSON.stringify(metadata));
  }
});

test("disabled helper completions and duplicate events stay silent after enabling", () => {
  const h = harness();
  h.write(sessionMeta(helperMeta()), "helper.jsonl");
  h.append(helperComplete(), "helper.jsonl");
  assert.equal(h.events.length, 0);
  h.setHelpersEnabled(true);
  h.append(helperComplete(), "helper.jsonl");
  assert.equal(h.events.length, 0);
  h.append(helperComplete("Follow-up passed.", { turn_id: "follow-up" }), "helper.jsonl");
  h.append(helperComplete("Follow-up passed.", { turn_id: "follow-up" }), "helper.jsonl");
  assert.equal(h.events.length, 1);
});

test("helper deduplication is bounded and distinct helper sessions remain independent", () => {
  const h = harness({ helpersEnabled: true });
  h.write(sessionMeta(helperMeta()), "helper.jsonl");
  for (let index = 0; index < 515; index++) {
    h.append(helperComplete("The check passed.", { turn_id: `turn-${index}` }), "helper.jsonl");
  }
  assert.equal(h.watcher.helperReadbackTurns.size, 512);
  h.write(sessionMeta(helperMeta({ id: "other-helper" })), "other.jsonl");
  h.append(helperComplete("The other check passed.", { turn_id: "turn-514" }), "other.jsonl");
  assert.equal(h.events.length, 516);
  h.watcher.stop();
  assert.equal(h.watcher.helperReadbackTurns.size, 0);
});

test("nested helper reports use their immediate parent and sanitized fallback nickname", () => {
  const h = harness({ helpersEnabled: true });
  h.write(sessionMeta(helperMeta({
    id: "nested-helper",
    parent_thread_id: "helper",
    agent_nickname: "C:\\private\\name",
    source: { subagent: { thread_spawn: { parent_thread_id: "helper", depth: 2 } } },
  })), "helper.jsonl");
  h.append(helperComplete(), "helper.jsonl");
  assert.equal(h.events[0].sessionId, "helper");
  assert.equal(h.events[0].helperSessionId, "nested-helper");
  assert.equal(h.events[0].speakerName, "Helper");
  assert.doesNotMatch(h.events[0].text, /private/);
});

test("helper mode preserves startup baseline and split headers before delivering only new work", () => {
  const h = harness({ helpersEnabled: true });
  const header = sessionMeta(helperMeta());
  h.write(header.slice(0, 70), "helper.jsonl");
  h.append(header.slice(70) + sessionMeta({ id: "parent", source: "vscode" }), "helper.jsonl");
  h.append(helperComplete(), "helper.jsonl");
  assert.equal(h.events.length, 1);
  h.watcher.stop();
  h.append(helperComplete("Historical.", { turn_id: "historical" }), "helper.jsonl");
  assert.equal(h.events.length, 1);
  h.append(helperComplete("New follow-up.", { turn_id: "new" }), "helper.jsonl");
  assert.equal(h.events.length, 2);
});

test("helper reports use short fallback for machine-only finals without changing normal root delivery", () => {
  const h = harness({ helpersEnabled: true });
  h.write(sessionMeta(helperMeta()), "helper.jsonl");
  h.append(helperComplete('{"status":"complete"}'), "helper.jsonl");
  assert.equal(h.events[0].text, "Helper Kepler. The written reply has the details.");
  h.append(complete("Ordinary root reply"));
  assert.deepEqual({ ...h.events[1] }, {
    channel: "codex-response-ready", text: "Ordinary root reply", sessionId: "session", project: "",
    fullText: "Ordinary root reply", sourceEventId: h.events[1].sourceEventId,
  });
  assert.match(h.events[1].sourceEventId, /^codex:session:/);
});

const questionOwner = (overrides = {}) => ({
  id: "question-root", source: "vscode", thread_source: "user",
  timestamp: new Date(HELPER_NOW - 60000).toISOString(), ...overrides,
});

const questionCall = (id = "q-1", { record = {}, payload = {} } = {}) => JSON.stringify({
  type: "response_item",
  timestamp: new Date(HELPER_NOW - 1000).toISOString(),
  payload: {
    type: "function_call", name: "request_user_input_async", call_id: id,
    arguments: JSON.stringify({ questions: [{ title: "Choose the destination", options: ["A", "B"] }] }),
    ...payload,
  },
  ...record,
}) + "\n";

test("fresh public questions reach local readback with their raw prompt and choices", () => {
  const h = harness();
  h.write(sessionMeta(questionOwner()));
  h.append(questionCall());
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].responseType, "question");
  assert.equal(h.events[0].notificationOnly, undefined);
  assert.equal(h.events[0].fullText, "Choose the destination\n- A\n- B");
  assert.equal(h.events[0].questionPrompt, "Choose the destination");
  assert.equal(h.events[0].questionCount, 1);
  h.write(sessionMeta(helperMeta()), "helper.jsonl");
  h.append(questionCall(), "helper.jsonl");
  assert.equal(h.events.length, 1);
});

test("only an on-screen answer matching the session, question ID and prompt releases the question", () => {
  const h = harness({ realDelivery: true });
  h.write(sessionMeta(questionOwner()));
  h.append(questionCall("q-1"));
  const item = h.session.items[0];
  const answer = (id, prompt) => JSON.stringify({
    type: "event_msg", timestamp: new Date(HELPER_NOW).toISOString(),
    payload: { type: "user_message", message: "<send_user_message_question_reply>\n" +
      JSON.stringify([{ questionItemId: JSON.stringify(["request_user_input_async", id, 0]),
        question: prompt, answer: "B" }]) + "\n</send_user_message_question_reply>\n" },
  }) + "\n";
  const prompt = "Choose the destination";
  h.append(answer("q-2", prompt));
  h.append(answer("q-1", "A different question"));
  h.write(sessionMeta(questionOwner({ id: "other" })), "other.jsonl");
  h.append(answer("q-1", prompt), "other.jsonl");
  assert.equal(item.questionAnswered, undefined);
  const reply = answer("q-1", prompt);
  h.append(reply.slice(0, 64));
  h.append(reply.slice(64));
  assert.equal(item.questionAnswered, true);
  assert.equal(h.events.length, 1);
});

test("actual watcher, inbox and broadcast deliver a split question once and preserve remote routing", () => {
  const h = harness({ realDelivery: true });
  h.write(sessionMeta(questionOwner()));
  const question = questionCall();
  h.append(question.slice(0, 80));
  assert.equal(h.events.length, 0);
  h.append(question.slice(80));
  h.append(question);
  h.append("");
  assert.equal(h.events.length, 1);
  assert.equal(h.session.items.length, 1);
  assert.equal(h.events[0].responseType, "question");
  assert.equal(h.events[0].remoteDelivery, undefined);
  h.setRemoteDelivery(() => true);
  h.append(questionCall("q-remote"));
  assert.equal(h.events.length, 2);
  assert.equal(h.events[1].remoteDelivery, true);
});

test("question history and a historical partial line remain silent after the EOF baseline", () => {
  const h = harness();
  const partial = questionCall("q-partial");
  h.write(sessionMeta(questionOwner()) + questionCall("q-old") + partial.slice(0, 70), "old.jsonl");
  h.append(partial.slice(70) + questionCall("q-new"), "old.jsonl");
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].sourceEventId, "codex-question:question-root:q-new");
});

test("only verified public root session headers can deliver questions", () => {
  const rejectedOwners = [
    {}, questionOwner({ id: "" }), questionOwner({ source: "exec" }),
    questionOwner({ source: "subagent" }), helperMeta(),
    questionOwner({ thread_source: "review" }), questionOwner({ parent_thread_id: "parent" }),
    questionOwner({ timestamp: "invalid" }),
  ];
  for (const owner of rejectedOwners) {
    const h = harness();
    h.write(sessionMeta(owner));
    h.append(questionCall());
    assert.equal(h.events.length, 0, JSON.stringify(owner));
  }
  const h = harness();
  h.append(questionCall());
  assert.equal(h.events.length, 0, "a missing header cannot authorize local question speech");
});

test("questions reject copied parent history, stale/future times and arbitrary question-shaped prose", () => {
  const h = harness();
  h.write(sessionMeta(questionOwner({ id: "human-fork", source: "cli" })));
  h.append(sessionMeta(questionOwner({ id: "parent" })) + questionCall("copied"));
  assert.equal(h.events.length, 0);
  h.append(JSON.stringify({
    type: "event_msg", timestamp: new Date(HELPER_NOW - 2000).toISOString(),
    payload: { type: "user_message", message: "Continue this fork." },
  }) + "\n");
  h.append(questionCall("old", { record: { timestamp: new Date(HELPER_NOW - 61000).toISOString() } }));
  h.append(questionCall("future", { record: { timestamp: new Date(HELPER_NOW + 1000).toISOString() } }));
  h.append(questionCall("invalid", { record: { timestamp: "invalid" } }));
  h.append(questionCall("approval", { payload: { name: "request_approval" } }));
  h.append(JSON.stringify({ type: "response_item", payload: {
    type: "message", role: "assistant", channel: "commentary", content: [{ type: "output_text", text: "What now?" }],
  } }) + "\n");
  assert.equal(h.events.length, 0);
  h.append(questionCall("live"));
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].sessionId, "human-fork");
});

test("silent public activity preserves the exact final-only speech gate and first-header ownership", () => {
  const h = harness();
  const owner = { id: "root", source: "vscode", thread_source: "user" };
  const progress = (text, phase = "commentary") => JSON.stringify({
    type: "response_item", payload: {
      type: "message", role: "assistant", phase, content: [{ type: "output_text", text }],
    },
  }) + "\n";
  h.write(sessionMeta(owner) + progress("Old progress"), "root.jsonl");
  h.append(progress("New progress") + progress("Private reasoning", "analysis"), "root.jsonl");
  assert.equal(h.events.length, 0);
  assert.deepEqual(h.activity.snapshot().entries.map((entry) => entry.text), ["New progress"]);
  h.append(progress("Final reply", "final_answer"), "root.jsonl");
  assert.equal(h.events.length, 0);
  h.append(complete("Final reply"), "root.jsonl");
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].text, "Final reply");
  h.write(sessionMeta(helperMeta()), "helper.jsonl");
  h.append(sessionMeta(owner) + progress("Copied parent text"), "helper.jsonl");
  assert.deepEqual(h.activity.snapshot().entries.map((entry) => entry.text), ["New progress", "Final reply"]);
  h.watcher.stop();
  assert.equal(h.activity.snapshot().entries.length, 0);
});

test("a failed display subscriber cannot prevent final completed-answer readback", () => {
  const h = harness();
  h.write(sessionMeta({ id: "root", source: "vscode" }), "root.jsonl");
  h.activity.on("changed", () => { throw new Error("Display unavailable"); });
  h.append(JSON.stringify({ type: "response_item", payload: {
    type: "message", role: "assistant", phase: "commentary", content: [{ type: "output_text", text: "Working" }],
  } }) + "\n" + complete("Complete"), "root.jsonl");
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].text, "Complete");
});

test("a bot heartbeat completion has only the Codex readback route", async () => {
  const text = "Heartbeat / the bot finished its check.";
  const hookRequest = await buildReadbackRequest({
    hook_event_name: "Stop",
    session_id: "bot-session",
    turn_id: "heartbeat-turn",
    transcript_path: null,
    last_assistant_message: text,
  });
  const h = harness();
  h.append(sessionMeta({ id: "bot-session", source: "cli" }));
  h.append(complete(text));
  assert.equal(hookRequest, null);
  assert.deepEqual(
    h.events.map(({ channel, text }) => ({ channel, text })),
    [{ channel: "codex-response-ready", text }]
  );
});

test("the first Codex acknowledgment speaks once while routine work stays in activity", () => {
  const h = harness();
  h.append(sessionMeta({ id: "lead", source: "vscode" }));
  h.append(
    JSON.stringify({
      type: "event_msg",
      timestamp: "2026-09-11T00:59:00Z",
      payload: { type: "user_message", message: "Check my cleanup model." },
    }) + "\n"
  );
  const acknowledgment = {
    type: "response_item",
    payload: {
      type: "message",
      role: "assistant",
      phase: "commentary",
      content: [
        {
          type: "output_text",
          text: "I'll compare the cleanup models. Then inspect the settings.",
        },
      ],
    },
  };
  h.append(JSON.stringify(acknowledgment) + "\n");
  h.append(JSON.stringify(acknowledgment) + "\n");
  h.append(
    JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "exec" } }) +
      "\n"
  );
  h.append(
    JSON.stringify({
      ...acknowledgment,
      payload: {
        ...acknowledgment.payload,
        content: [{ type: "output_text", text: "Now reading more files." }],
      },
    }) + "\n"
  );
  h.append(complete("Keep your current model."));
  assert.deepEqual(
    h.events.map(({ text }) => text),
    ["I'll compare the cleanup models.", "Keep your current model."]
  );
  assert.equal(h.events[0].responseType, "acknowledgment");
  assert.match(h.events[0].sourceEventId, /^ack:codex:/);
  assert.ok(h.activity.snapshot().entries.some(({ text }) => text === "Now reading more files."));
});

test("only fresh useful Codex commentary reaches local speech between tools and the final", () => {
  const h = harness({ realDelivery: true });
  const remote = [];
  h.setRemoteDelivery((kind, original) => remote.push(original.text) && false);
  const timestamp = new Date(HELPER_NOW - 500).toISOString();
  const message = (text, phase = "commentary") => JSON.stringify({
    type: "response_item", timestamp, payload: {
      type: "message", role: "assistant", phase, content: [{ type: "output_text", text }],
    },
  }) + "\n";
  const request = JSON.stringify({
    type: "event_msg", timestamp, payload: { type: "user_message", message: "Check the sound." },
  }) + "\n";
  const tool = JSON.stringify({
    type: "response_item", timestamp, payload: { type: "function_call", name: "exec", call_id: "one" },
  }) + "\n";
  h.append(sessionMeta(questionOwner()) + request + message("I'll check the sound.") + tool);
  h.append(message("I fixed src/app.js.") + message("The microphone is muted.", "analysis"));
  const update = message("The recording is silent. I ran npm test.");
  h.append(update.slice(0, -8));
  assert.equal(h.events.length, 1);
  h.append(update.slice(-8) + update + tool);
  h.append(message("The sound is clear again."));
  assert.equal(h.session.canRead(h.events[1]), false);
  assert.equal(h.session.canRead(h.events[2]), true);
  assert.ok(h.activity.snapshot().entries.some(({ text }) => text.includes("npm test")));
  assert.deepEqual(remote, []);
  const finished = "Your recording is ready.";
  h.append(message(finished, "final_answer") + complete(finished));
  h.append(message("I found another problem."));
  assert.deepEqual(h.events.map(({ text }) => text), [
    "I'll check the sound.", "The recording is silent.", "The sound is clear again.", finished,
  ]);
  assert.equal(h.session.canRead(h.events[2]), false);
  assert.equal(h.session.canRead(h.events[3]), true);
  assert.deepEqual(remote, [finished]);
});

test("routine Codex activity after a tool and final-only answers do not become acknowledgments", () => {
  const h = harness();
  h.append(sessionMeta({ id: "lead", source: "vscode" }));
  const user = (timestamp) =>
    JSON.stringify({
      type: "event_msg",
      timestamp,
      payload: { type: "user_message", message: "Check it." },
    }) + "\n";
  h.append(user("2026-09-11T00:59:00Z"));
  h.append(
    JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "exec" } }) +
      "\n"
  );
  h.append(
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        channel: "commentary",
        content: [{ type: "output_text", text: "Reading the files." }],
      },
    }) + "\n"
  );
  h.append(user("2026-09-11T00:59:30Z"));
  h.append(
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        phase: "final_answer",
        content: [{ type: "output_text", text: "Done." }],
      },
    }) + "\n"
  );
  h.append(complete("Done."));
  assert.deepEqual(
    h.events.map(({ text }) => text),
    ["Done."]
  );
});

test("starting the watcher during existing work never replays an old acknowledgment", () => {
  const h = harness();
  const file = "existing-session.jsonl";
  const request = (timestamp) =>
    JSON.stringify({
      type: "event_msg",
      timestamp,
      payload: { type: "user_message", message: "Check it." },
    }) + "\n";
  const reply = (text) =>
    JSON.stringify({
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        phase: "commentary",
        content: [{ type: "output_text", text }],
      },
    }) + "\n";
  h.write(
    sessionMeta({ id: "existing", source: "vscode" }) +
      request("2026-09-11T00:58:00Z") +
      reply("Old acknowledgment."),
    file
  );
  h.append(reply("Already working on files."), file);
  assert.equal(h.events.length, 0);
  h.append(request("2026-09-11T00:59:00Z") + reply("I'll check the new request."), file);
  assert.deepEqual(
    h.events.map(({ text }) => text),
    ["I'll check the new request."]
  );
});
