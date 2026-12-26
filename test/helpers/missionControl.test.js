const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createMissionReader } = require("../../src/helpers/missionData");
const fs = require("node:fs");
const vm = require("node:vm");
const esbuild = require("esbuild");

test("each Workshop worker gets two distinct choices per project, independent of the lead", () => {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [require.resolve("../../src/components/mission/workshopVotes.ts")],
    format: "iife",
    globalName: "votes",
    write: false,
  });
  const { readPoll, votersFor } = vm.runInNewContext(outputFiles[0].text + "\nvotes");
  const rows = ["a", "b", "c"].map((id) => ({ id }));
  const ballot = {
    workers: {
      Claude: ["b", "a"],
      Codex: ["a", "b"],
      Gemini: ["a", "a", "b"],
      Grok: ["b", "a"],
    },
    lead: { name: "ASTRA", ideaId: "b" },
  };
  const poll = readPoll(ballot, rows);
  assert.equal(Object.values(poll.workers).flat().length, 8);
  assert.deepEqual([...votersFor(poll, "a")], ["Claude", "Codex", "Gemini", "Grok"]);
  assert.equal(votersFor(poll, "b").length, 5);
  assert.equal(votersFor(poll, "c").length, 0);
  assert.equal(votersFor(readPoll(undefined, rows), "a").length, 0);
  assert.equal(votersFor(readPoll(poll, [{ id: "another-project" }]), "b").length, 0);
  const removed = readPoll(poll, [rows[2], rows[0]]);
  assert.equal(votersFor(removed, "b").length, 0);
  assert.equal(votersFor(removed, "a").length, 4);
  const invalid = readPoll(
    { workers: { Codex: ["a", "a"], Claude: ["a", "b", "c"], Guest: ["a"], Grok: "b" } },
    rows
  );
  assert.deepEqual([...votersFor(invalid, "a")], ["Codex"]);
  assert.equal(votersFor(invalid, "b").length, 0);
});

test("snapshot reader bounds processes and keys by exact run, keeps search on stdin", async () => {
  let now = 1;
  const calls = [];
  const read = createMissionReader({
    now: () => now,
    exec: (exe, args, opts, cb) => {
      assert.equal(opts.windowsHide, true);
      assert.ok(!args.join(" ").includes("private"));
      const stdin = new EventEmitter();
      stdin.end = (value) => calls.push({ value: JSON.parse(value), cb });
      return { stdin };
    },
  });
  const a = read(),
    b = read({});
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].value, {});
  const success = JSON.stringify({ runs: [], tasks: [], run: { id: "first" } });
  calls[0].cb(null, success);
  assert.deepEqual(await a, await b);
  await read();
  assert.equal(calls.length, 1);
  const search = read({ run: "first", search: "private" });
  assert.deepEqual(calls[1].value, { run: "first", search: "private" });
  calls[1].cb(null, success);
  await search;
  const c = read({ run: "second" });
  calls[2].cb(null, success);
  await assert.rejects(c, /unavailable/);
  now += 10000;
  const d = read();
  calls[3].cb(new Error());
  await assert.rejects(d);
  await assert.rejects(read({ run: "../other" }), /Invalid/);
  await assert.rejects(read({ search: "x".repeat(241) }), /Invalid/);
  const more = ["a", "b", "c", "d"].map((run) => read({ run }));
  await assert.rejects(read(), /busy/);
  for (const { cb } of calls.slice(4)) cb(new Error());
  await Promise.allSettled(more);
});

test("new voice actions require explicit complete commands and never run from a partial preview", async () => {
  const p = await import("../../src/helpers/spokenCommands.js");
  for (const [text, type, id] of [
    ["what did I miss?", "brief", ""],
    ["open workshop", "open", "Workshop"],
    ["focus the run controls", "open", "Run controls"],
    ["show me unproven goals", "goals", "unproven"],
    ["run workflow Project delivery", "workflow", "project delivery"],
    ["pin this prompt to the Map", "pin", "map"],
    ["focus pinned window", "focusPin", ""],
    ["draft prompt: Review XC-15. Keep v2.1!", "draft", "Review XC-15. Keep v2.1!"],
    ["review pinned prompt", "reviewPin", ""],
    ["send pinned prompt", "sendPin", ""],
    ["open mission control", "open", "Overview"],
    ["run routine coding session", "routine", "coding session"],
    ["search workspace microphone", "search", "microphone"],
    ["give me the short version", "navigate", "short"],
    ["go back two sentences", "navigate", "back"],
    ["continue where you stopped", "navigate", "continue"],
    ["skip the code", "navigate", "skip-code"],
  ]) {
    const cmd = p.resolveSpokenTranscriptCommand("Clanker " + text);
    assert.deepEqual(cmd.mission, { type, id });
    assert.equal(p.shouldStopForSpokenPreviewCommand(cmd), false);
    assert.notEqual(p.resolveSpokenTranscriptCommand(text)?.type, "mission");
    assert.notEqual(p.resolveSpokenTranscriptCommand("I said Clanker " + text)?.type, "mission");
  }
  assert.notEqual(p.resolveSpokenTranscriptCommand("Clanker skip the code today")?.type, "mission");
  for (const text of ["send", "send pinned", "send pinned prompt to someone", "don't send pinned prompt"])
    assert.notEqual(p.resolveSpokenTranscriptCommand("Clanker " + text)?.mission?.type, "sendPin");
});
test("only raw, unpaused Mission Control speech reaches the intended receiver", async () => {
  const { extractFunctionSource } = require("./harness/functionSource");
  const source = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");
  const parser = await import("../../src/helpers/spokenCommands.js");
  const calls = [];
  const paused = { current: false };
  const feedback = [];
  const handle = vm.runInNewContext(
    "(" + extractFunctionSource(source, "handleSpokenTranscriptCommand") + ")",
    {
      ...parser,
      pendingSpokenCommandRef: { current: null },
      handsFreePausedRef: paused,
      speakFeedback: async (text) => feedback.push(text),
      window: {
        electronAPI: {
          missionCommand: async ({ type, id }) => calls.push(["panel", type, id]),
          handsFreeAction: async ({ type, id }) => calls.push(["session", type, id]),
        },
      },
      logger: { info() {} },
    }
  );
  const settings = {
    handsFreeSpokenCommands: true,
    responseReadbackEnabled: true,
    spokenFeedbackEnabled: true,
  };
  const phrase = "Clanker run routine coding session";
  assert.equal((await handle(phrase, settings, "ordinary dictation")).text, phrase);
  assert.equal((await handle(phrase, { handsFreeSpokenCommands: false })).text, phrase);
  paused.current = true;
  assert.equal((await handle(phrase, settings)).paused, true);
  paused.current = false;
  await handle("Clanker skip code", { ...settings, responseReadbackEnabled: false });
  assert.match(feedback.at(-1), /readback/);
  assert.equal(calls.length, 0);
  assert.equal((await handle(phrase, settings)).discard, true);
  await handle("Clanker give me the short version", settings);
  assert.deepEqual(calls, [
    ["panel", "routine", "coding session"],
    ["session", "navigate", "short"],
  ]);
});

test("routine storage admits only known steps; briefings honor cutoff but keep unresolved blockers", () => {
  const bundle = esbuild.buildSync({
    entryPoints: [require.resolve("../../src/components/mission/routineLogic.ts")],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "logic",
  });
  const ctx = {
    localStorage: {
      getItem: () =>
        JSON.stringify([
          { name: "blocked", steps: ["execute shell"] },
          { name: "approved", steps: ["Open Home", "Read briefing"] },
        ]),
    },
  };
  vm.runInNewContext(bundle.outputFiles[0].text, ctx);
  assert.equal(ctx.logic.routines().length, 1);
  const data = {
    run: { project: "test", lead: "A", completed: [], next: [] },
    tasks: [
      { title: "old", status: "done", updated: "2026-01-01" },
      { title: "recent", status: "done", updated: "2026-02-01" },
      { title: "issue", status: "blocked", updated: "2026-01-01" },
    ],
    warnings: [],
  };
  const text = ctx.logic.briefing(data, Date.parse("2026-01-15"));
  assert.match(text, /recent/);
  assert.match(text, /issue/);
  assert.doesNotMatch(text, /old/);
  assert.equal(ctx.logic.describe("execute shell", data), "");

  data.tasks.push(
    { title: "quiet", status: "stale" },
    { title: "expired", status: "timeout" },
    { title: "crashed", status: "failed" },
    { title: "declined", status: "rejected", updated: "2026-02-01" }
  );
  const amended = ctx.logic.briefing(data, Date.parse("2026-01-15"));
  assert.match(amended, /1 blocked, 1 timed out, 1 stale, 1 failed/);
  assert.match(amended, /1 rejected in review/);
  assert.doesNotMatch(ctx.logic.briefing(data, Date.parse("2026-02-15")), /rejected/);
  assert.equal(
    ctx.logic.describe("Read blockers", data),
    "issue, blocked. quiet, stale. expired, timed out. crashed, failed"
  );
});
test("mission events only bridge exact main frames in the permitted direction", async () => {
  const raw = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
  const part = raw.slice(
    raw.indexOf("const isStartupGreetingSender ="),
    raw.indexOf('ipcMain.handle("resolve-startup-greeting"')
  );
  const calls = [],
    handlers = {};
  const win = () => ({
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, mainFrame: {}, send: (...args) => calls.push(args) },
  });
  const mainWindow = win(),
    controlPanelWindow = win();
  const event = (win) => ({ sender: win.webContents, senderFrame: win.webContents.mainFrame });
  vm.runInNewContext(part, {
    windowManager: { mainWindow, controlPanelWindow },
    ipcMain: { handle: (key, fn) => (handlers[key] = fn) },
  });
  const send = handlers["mission-command"];
  assert.equal(send(event(mainWindow), { type: "brief", id: "" }), true);
  assert.equal(send(event(controlPanelWindow), { type: "speak", id: "read" }), true);
  assert.equal(send(event(controlPanelWindow), { type: "routine", id: "test" }), false);
  assert.equal(
    send({ ...event(mainWindow), senderFrame: {} }, { type: "open", id: "Workshop" }),
    false
  );
  assert.equal(send(event(mainWindow), { type: "speak", id: "hello" }), false);
  assert.equal(send(event(mainWindow), { type: "open", id: "x".repeat(201) }), false);
  assert.throws(() => handlers["mission-snapshot"](event(mainWindow), {}), /control panel/);
  assert.equal(calls.length, 2);
  const pin = handlers["mission-pin"];
  await assert.rejects(pin(event(mainWindow), { type: "list" }), /control panel/);
  await assert.rejects(pin({ ...event(controlPanelWindow), senderFrame: {} }, { type: "send" }), /control panel/);
  assert.equal(send(event(controlPanelWindow), { type: "sendPin", id: "" }), false);
  assert.equal(send(event(mainWindow), { type: "draft", id: "a".repeat(20001) }), false);
  assert.equal(send(event(mainWindow), { type: "draft", id: "a".repeat(500) }), true);
  assert.equal(send(event(mainWindow), { type: "sendPin", id: "" }), true);
});
