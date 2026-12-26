const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { ClaudeActivity } = require("../../src/helpers/claudeActivity");
const { ClaudeActivityWatcher } = require("../../src/helpers/claudeActivityWatcher");
const { IncrementalJsonlReader } = require("../../src/helpers/incrementalJsonlReader");

const sessionId = "11111111-1111-1111-1111-111111111111";
let serial = 0;
const record = (content, overrides = {}) => ({
  type: "assistant",
  entrypoint: "claude-vscode",
  isSidechain: false,
  sessionId,
  cwd: "C:\\projects\\openwhispr",
  timestamp: "2026-10-21T23:00:00.000Z",
  uuid: `00000000-0000-0000-0000-${String(++serial).padStart(12, "0")}`,
  message: { role: "assistant", content },
  ...overrides,
});
const text = (value) => record([{ type: "text", text: value }]);
const line = (entry) => JSON.stringify(entry) + "\n";

function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-claude-activity-"));
  const project = path.join(dir, "C--projects-openwhispr");
  fs.mkdirSync(project);
  const file = path.join(project, `${sessionId}.jsonl`);
  fs.writeFileSync(file, options.initial || "");
  const source = fs.readFileSync(file);
  const activity = new ClaudeActivity();
  const io = Object.create(fs);
  const watchers = [];
  let notify;
  io.watch = (_dir, config, callback) => {
    assert.deepEqual(config, { recursive: true, persistent: false });
    notify = callback;
    const watcher = new EventEmitter();
    watcher.closed = 0;
    watcher.close = () => watcher.closed++;
    watchers.push(watcher);
    return watcher;
  };
  const errors = [];
  const acknowledgments = [];
  const reader = new IncrementalJsonlReader({ fs: io, ...options.readerOptions });
  const watcher = new ClaudeActivityWatcher({
    activity,
    fs: io,
    reader,
    sessionsDir: dir,
    platform: "win32",
    delayMs: 1,
    onError: (error) => errors.push(error),
    onAcknowledgment: (payload) => acknowledgments.push(payload),
  });
  watcher.start();
  const resolved = { file, sessionId };
  t.after(() => {
    watcher.stop();
    const absolute = path.resolve(dir);
    assert.ok(absolute.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(absolute, { recursive: true, force: true });
  });
  return {
    dir,
    file,
    source,
    activity,
    watcher,
    watchers,
    io,
    reader,
    resolved,
    errors,
    acknowledgments,
    notify: (...args) => notify(...args),
  };
}

test("watcher opens sources read-only, skips history and follows complete appended UTF-8 records", (t) => {
  const f = fixture(t, { initial: line(text("Historical reply")) });
  const modes = [];
  f.io.openSync = (file, mode) => {
    modes.push(mode);
    return fs.openSync(file, mode);
  };
  f.watcher.readFile(f.resolved);
  assert.deepEqual(fs.readFileSync(f.file), f.source);
  assert.equal(f.activity.snapshot().entries.length, 0);
  const appended = Buffer.from(line(text("Live 🎧 café")));
  const split = appended.indexOf(Buffer.from("🎧")) + 2;
  fs.appendFileSync(f.file, appended.subarray(0, split));
  f.watcher.readFile(f.resolved);
  assert.equal(f.activity.snapshot().entries.length, 0);
  fs.appendFileSync(f.file, appended.subarray(split));
  f.watcher.readFile(f.resolved);
  assert.equal(f.activity.snapshot().entries[0].text, "Live 🎧 café");
  assert.ok(modes.every((mode) => mode === "r"));
});

test("Claude speaks its first acknowledgment before tools while routine activity stays silent", (t) => {
  const f = fixture(t);
  f.watcher.readFile(f.resolved);
  const request = record([], {
    type: "user",
    message: { role: "user", content: "Check my settings." },
  });
  const ack = record([{ type: "text", text: "I'll check your settings. Then read the files." }], {
    message: {
      id: "message-1",
      role: "assistant",
      stop_reason: null,
      content: [{ type: "text", text: "I'll check your settings. Then read the files." }],
    },
  });
  const tool = record([], {
    message: {
      id: "message-1",
      role: "assistant",
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "call-1", name: "Read" }],
    },
  });
  fs.appendFileSync(f.file, line(request) + line(ack));
  f.watcher.readFile(f.resolved);
  assert.equal(f.acknowledgments.length, 0, "text alone might be a final answer");
  fs.appendFileSync(f.file, line(tool) + line(tool) + line(text("Reading more files.")));
  f.watcher.readFile(f.resolved);
  assert.equal(f.acknowledgments.length, 1);
  assert.equal(f.acknowledgments[0].text, "I'll check your settings.");
  assert.equal(f.acknowledgments[0].responseType, "acknowledgment");
  assert.ok(f.activity.snapshot().entries.some(({ text }) => text === "Reading more files."));
});

test("Claude confirms each update with a tool in the same message and never reads the tool", (t) => {
  const f = fixture(t);
  f.watcher.readFile(f.resolved);
  const append = (...entries) => {
    fs.appendFileSync(f.file, entries.map(line).join(""));
    f.watcher.readFile(f.resolved);
  };
  const part = (id, content, stop_reason = null) =>
    record([], { message: { id, role: "assistant", content, stop_reason } });
  const prose = (text) => ({ type: "text", text });
  const tool = (id) => ({ type: "tool_use", name: "Read", id });
  const result = record([], {
    type: "user", message: { role: "user", content: [
      { type: "tool_result", tool_use_id: "one", content: "The preview is ready." },
    ] },
  });
  append(
    record([], { type: "user", message: { role: "user", content: "Check my settings." } }),
    part("first", [prose("I'll check your settings."), tool("one")]), result,
    part("second", [{ type: "thinking", thinking: "The preview is ready." },
      prose("I updated src/app.js."), prose("Your settings are saved.")])
  );
  assert.equal(f.acknowledgments.length, 1);
  const confirm = part("second", [tool("two")], "tool_use");
  append(confirm, confirm, part("second", [tool("three")]));
  append(
    part("third", [prose("Your settings are saved."), tool("four")]),
    part("unconfirmed", [prose("The account is missing.")]),
    part("different", [tool("five")]),
    part("last", [prose("Your microphone is connected.")], "end_turn"),
    part("late", [prose("The preview is ready."), tool("six")])
  );
  assert.deepEqual(f.acknowledgments.map(({ text }) => text), [
    "I'll check your settings.", "Your settings are saved.",
  ]);
  assert.match(f.acknowledgments[1].sourceEventId, /^progress:claude-code:/);
});

test("Claude final-only replies and internal sessions have no separate acknowledgment", (t) => {
  const f = fixture(t);
  f.watcher.readFile(f.resolved);
  const user = record([], { type: "user", message: { role: "user", content: "Hello." } });
  const final = record([], {
    message: {
      id: "final-1",
      role: "assistant",
      stop_reason: "end_turn",
      content: [{ type: "text", text: "Hello." }],
    },
  });
  fs.appendFileSync(f.file, line(user) + line(final));
  f.watcher.readFile(f.resolved);
  assert.equal(f.acknowledgments.length, 0);
  const internal = { ...user, uuid: "22222222-2222-2222-2222-222222222222", entrypoint: "sdk-cli" };
  fs.appendFileSync(
    f.file,
    line(internal) +
      line(
        record([
          { type: "text", text: "I'll work." },
          { type: "tool_use", id: "internal", name: "Read" },
        ])
      )
  );
  f.watcher.readFile(f.resolved);
  assert.equal(f.acknowledgments.length, 0);
});

test("Claude cannot revive an acknowledgment after its transcript is truncated", (t) => {
  const f = fixture(t);
  f.watcher.readFile(f.resolved);
  fs.appendFileSync(
    f.file,
    line(record([], { type: "user", message: { role: "user", content: "Check it." } })) +
      line(
        record([], {
          message: {
            id: "old",
            role: "assistant",
            content: [{ type: "text", text: "I'll check it." }],
          },
        })
      )
  );
  f.watcher.readFile(f.resolved);
  fs.writeFileSync(f.file, "\n");
  f.watcher.readFile(f.resolved);
  fs.appendFileSync(
    f.file,
    line(
      record([], {
        message: {
          id: "old",
          role: "assistant",
          content: [{ type: "tool_use", name: "Read", id: "old-tool" }],
        },
      })
    )
  );
  f.watcher.readFile(f.resolved);
  assert.equal(f.acknowledgments.length, 0);
});

test("only direct project/UUID session paths are eligible; subagents and traversal are ignored", (t) => {
  const f = fixture(t);
  assert.equal(f.watcher.resolveFile(`C--projects-openwhispr\\${sessionId}.jsonl`).file, f.file);
  for (const name of [
    null,
    Buffer.from("project/session.jsonl"),
    "session.jsonl",
    `../${sessionId}.jsonl`,
    `/project/${sessionId}.jsonl`,
    `C:/project/${sessionId}.jsonl`,
    `project/subagents/${sessionId}.jsonl`,
    `project/agent-${sessionId}.jsonl`,
    `project/${sessionId}.jsonl/extra`,
    `project/${sessionId}.json`,
  ])
    assert.equal(f.watcher.resolveFile(name), null);
  for (const name of [`project/subagents/${sessionId}.jsonl`, `project/agent-${sessionId}.jsonl`])
    f.notify("change", name);
  assert.equal(f.watcher.pendingTimers.size, 0);
});

test("partial historical baseline, malformed lines and oversize content do not leak into the feed", (t) => {
  const historical = line(text("Old partial reply"));
  const f = fixture(t, {
    initial: historical.slice(0, 40),
    readerOptions: { maxLineBytes: 1024, chunkBytes: 64 },
  });
  f.watcher.readFile(f.resolved);
  fs.appendFileSync(
    f.file,
    historical.slice(40) + "malformed\n" + "x".repeat(1500) + "\n" + line(text("Live"))
  );
  f.watcher.readFile(f.resolved);
  assert.deepEqual(
    f.activity.snapshot().entries.map((item) => item.text),
    ["Live"]
  );
});

test("truncation re-baselines at EOF and clears tool identities from the previous lifetime", (t) => {
  const f = fixture(t);
  f.watcher.readFile(f.resolved);
  fs.appendFileSync(
    f.file,
    line(record([{ type: "tool_use", id: "toolu_old", name: "Bash", input: {} }]))
  );
  f.watcher.readFile(f.resolved);
  assert.equal(f.activity.pendingCalls.size, 1);
  fs.writeFileSync(f.file, "\n");
  f.watcher.readFile(f.resolved);
  assert.equal(f.activity.pendingCalls.size, 0);
  fs.appendFileSync(
    f.file,
    line(
      record([], {
        type: "user",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "toolu_old", content: "Wrong lifetime" }],
        },
      })
    ) + line(text("New lifetime"))
  );
  f.watcher.readFile(f.resolved);
  assert.equal(f.activity.snapshot().entries.at(-1).text, "New lifetime");
  assert.doesNotMatch(JSON.stringify(f.activity.snapshot()), /Wrong lifetime/);
});

test("replacement and reader eviction invalidate pending call ownership before new results", (t) => {
  const f = fixture(t, { readerOptions: { maxFiles: 1 } });
  const addCall = (id) => {
    fs.appendFileSync(f.file, line(record([{ type: "tool_use", id, name: "Bash", input: {} }])));
    f.watcher.readFile(f.resolved);
    assert.equal(f.activity.pendingCalls.size, 1);
  };
  f.watcher.readFile(f.resolved);
  addCall("toolu_replaced");
  const previous = f.file + ".old";
  fs.renameSync(f.file, previous);
  fs.writeFileSync(f.file, line(text("Replacement history")));
  f.watcher.readFile(f.resolved);
  assert.equal(f.activity.pendingCalls.size, 0);
  addCall("toolu_evicted");
  const otherFile = path.join(path.dirname(f.file), "22222222-2222-2222-2222-222222222222.jsonl");
  fs.writeFileSync(otherFile, "");
  f.reader.poll(otherFile, () => {});
  assert.equal(f.reader.files.has(f.file), false);
  f.watcher.readFile(f.resolved);
  assert.equal(f.activity.pendingCalls.size, 0);
});

test("pending timers and reader work are bounded, coalesced and drained across polls", async (t) => {
  const f = fixture(t, { readerOptions: { maxFiles: 3, maxReadBytes: 128, chunkBytes: 64 } });
  f.watcher.readFile(f.resolved);
  for (let index = 0; index < 10; index++)
    f.notify("change", `project/00000000-0000-0000-0000-${String(index).padStart(12, "0")}.jsonl`);
  assert.equal(f.watcher.pendingTimers.size, 3);
  const relative = path.relative(f.dir, f.file);
  fs.appendFileSync(f.file, line(text("First")) + line(text("Second")));
  for (let index = 0; index < 10; index++) f.notify("change", relative);
  assert.equal(f.watcher.pendingTimers.size, 3);
  for (let tries = 0; tries < 50 && f.activity.snapshot().entries.length < 2; tries++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(
    f.activity.snapshot().entries.map((item) => item.text),
    ["First", "Second"]
  );
  assert.ok(f.reader.files.size <= 3);
});

test("stop/restart invalidates queued callbacks and survives failing listeners and close errors", (t) => {
  const f = fixture(t);
  const previousGeneration = f.watcher.generation;
  f.watcher.start();
  assert.equal(f.watchers.length, 1);
  f.watcher.readFile(f.resolved);
  f.activity.on("changed", () => {
    throw new Error("Display listener failed");
  });
  fs.appendFileSync(f.file, line(text("Visible")));
  assert.doesNotThrow(() => f.watcher.readFile(f.resolved));
  assert.equal(f.errors.length, 1);
  f.watcher.onChange(path.relative(f.dir, f.file));
  f.watchers[0].close = () => {
    throw new Error("Close failed");
  };
  assert.doesNotThrow(() => f.watcher.stop());
  assert.equal(f.watcher.pendingTimers.size, 0);
  assert.equal(f.reader.files.size, 0);
  assert.equal(f.activity.snapshot().entries.length, 0);
  f.watcher.start();
  assert.equal(f.watchers.length, 2);
  fs.appendFileSync(f.file, line(text("After restart baseline")));
  f.watcher.readFile(f.resolved, previousGeneration);
  assert.equal(f.reader.files.size, 0);
  f.watcher.readFile(f.resolved);
  assert.equal(f.activity.snapshot().entries.length, 0);
  f.watchers[0].emit("error", new Error("Stale watcher"));
  assert.equal(f.watcher.running, true);
});

test("unavailable roots, unsupported hosts and watch failures leave no active watcher", () => {
  const missing = new ClaudeActivityWatcher({ fs: { existsSync: () => false }, platform: "win32" });
  assert.equal(missing.start(), false);
  const unsupported = new ClaudeActivityWatcher({ platform: "linux" });
  assert.equal(unsupported.start(), false);
  const failure = new ClaudeActivityWatcher({
    platform: "win32",
    fs: {
      existsSync: () => true,
      watch: () => {
        throw new Error("Unavailable");
      },
    },
    onError: () => {
      throw new Error("Logger unavailable");
    },
    activity: new ClaudeActivity(),
  });
  assert.equal(failure.start(), false);
  assert.equal(failure.running, false);
  assert.doesNotThrow(() => failure.stop());
});

test("a current watch error stops the watcher and cleans pending work safely", (t) => {
  const f = fixture(t);
  f.notify("change", path.relative(f.dir, f.file));
  assert.equal(f.watcher.pendingTimers.size, 1);
  f.watchers[0].emit("error", new Error("Recursive watch failed"));
  assert.equal(f.watcher.running, false);
  assert.equal(f.watchers[0].closed, 1);
  assert.equal(f.watcher.pendingTimers.size, 0);
  assert.equal(f.reader.files.size, 0);
  assert.equal(f.errors.length, 1);
});
