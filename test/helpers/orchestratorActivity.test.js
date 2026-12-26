const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const {
  projectWorkerActivity,
  workerSessionId,
} = require("../../src/helpers/orchestratorActivity");
const { OrchestratorActivityWatcher } = require("../../src/helpers/orchestratorActivityWatcher");
const { CodexActivity } = require("../../src/helpers/codexActivity");
const { ClaudeActivity } = require("../../src/helpers/claudeActivity");
const { AgentActivity } = require("../../src/helpers/agentActivity");

const ONE = "1234567890abcdef1234567890abcdef";
const TWO = "abcdef1234567890abcdef1234567890";
const THREE = "33333333333333333333333333333333";
const START = Date.parse("2026-11-13T02:00:00Z");

test("restoring an older worker leaves a newer conversation selected in each card", () => {
  for (const [provider, store] of [["codex", new CodexActivity()], ["claude", new ClaudeActivity()],
    ["gemini", new AgentActivity("AG")], ["grok", new AgentActivity("Grok")]]) {
    const put = store.upsertWorker?.bind(store) || store.upsert.bind(store);
    const latest = workerSessionId(provider, ONE);
    const entry = { id: "worker-status", kind: "commentary", status: "finished", text: "Finished" };
    put(latest, { ...entry, timestamp: new Date(START + 1000).toISOString() });
    put(workerSessionId(provider, TWO), { ...entry, timestamp: new Date(START).toISOString() }, "", { restored: true });
    assert.equal(store.snapshot().selectedSessionId, latest, provider);
  }
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ow-orchestrator-activity-"));
  fs.mkdirSync(path.join(root, "runs", "tasks"), { recursive: true });
  let now = START;
  const activities = {
    codex: new CodexActivity(),
    claude: new ClaudeActivity(),
    gemini: new AgentActivity("Antigravity"),
    grok: new AgentActivity("Grok"),
  };
  const watcher = new OrchestratorActivityWatcher({
    root,
    activities,
    now: () => now,
    intervalMs: 60000,
  });
  t.after(() => {
    watcher.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });
  function task(id = ONE, worker = "codex", answer = "", options = {}) {
    const directory = path.join(root, "runs", "tasks", id);
    const work = path.join(root, "runtime", "workspaces", "tasks", id);
    fs.mkdirSync(directory, { recursive: true });
    fs.mkdirSync(work, { recursive: true });
    let created = new Date(now).toISOString();
    try {
      created = JSON.parse(fs.readFileSync(path.join(directory, "record.json"))).created_at;
    } catch {
      /* First write. */
    }
    const record = {
      job_id: id,
      worker,
      created_at: created,
      execution_progress_path: path.join(work, "execution-progress.json"),
      partial_response_path: path.join(work, "partial-response.txt"),
      orchestration_context: { execution_requested: true },
      ...options.record,
    };
    const progress = {
      output_mode: "stream-json",
      state: "answering",
      event_count: 1,
      retained_answer_chars: [...answer].length,
      terminal_received: false,
      process_status: "running",
      ...options.progress,
    };
    fs.writeFileSync(path.join(directory, "record.json"), JSON.stringify(record));
    fs.writeFileSync(path.join(work, "execution-progress.json"), JSON.stringify(progress));
    fs.writeFileSync(path.join(work, "partial-response.txt"), answer);
    return { record, progress, directory, work };
  }
  return {
    root,
    activities,
    watcher,
    task,
    advance: () => {
      now += 1000;
    },
  };
}

test("projection exposes only public answer and fixed status, never prompt, thought, or tool fields", () => {
  const record = {
    job_id: ONE,
    worker: "gemini",
    orchestration_context: { execution_requested: true },
    prompt: "PRIVATE PROMPT",
  };
  const progress = {
    output_mode: "stream-json",
    state: "thinking",
    event_count: 4,
    retained_answer_chars: 2,
    thought: "PRIVATE THOUGHT",
    tool: "PRIVATE TOOL",
  };
  const projected = projectWorkerActivity(
    record,
    progress,
    "🙂a",
    ONE,
    new Date(START).toISOString()
  );
  assert.equal(projected.entries[1].text, "🙂a");
  assert.doesNotMatch(JSON.stringify(projected), /PRIVATE|thinking/);
  assert.equal(
    projectWorkerActivity(record, { ...progress, retained_answer_chars: 3 }, "🙂a", ONE),
    null
  );
  assert.equal(projectWorkerActivity({ ...record, worker: "unknown" }, progress, "🙂a", ONE), null);
  assert.equal(projectWorkerActivity(record, { ...progress, state: "unknown" }, "🙂a", ONE), null);
});

test("watcher baselines old jobs, routes new Codex and Gemini jobs silently, and updates stable rows", (t) => {
  const f = fixture(t);
  f.task(ONE, "codex", "Historical answer");
  f.watcher.start();
  assert.equal(f.activities.codex.snapshot().sequence, 0);
  f.advance();
  f.task(TWO, "gemini", "First");
  f.watcher.poll();
  assert.equal(f.activities.gemini.snapshot().entries.at(-1).text, "First");
  assert.equal(f.activities.codex.snapshot().sequence, 0);
  const firstId = f.activities.gemini.snapshot().entries.at(-1).id;
  f.task(TWO, "gemini", "First public answer", {
    progress: { state: "finished", terminal_received: true },
  });
  f.task(THREE, "codex", "Codex public answer");
  f.watcher.poll();
  assert.equal(f.activities.gemini.snapshot().entries.length, 2);
  assert.equal(f.activities.gemini.snapshot().entries.at(-1).id, firstId);
  assert.equal(f.activities.gemini.snapshot().entries.at(-1).kind, "final");
  assert.match(f.activities.codex.snapshot().sessions[0].label, /CLI worker/);
  assert.equal(f.activities.codex.snapshot().entries.at(-1).text, "Codex public answer");
  const sequence = f.activities.codex.sequence;
  f.watcher.poll();
  assert.equal(f.activities.codex.sequence, sequence);
  // The adapter receives only activity stores: no readback queue or speech API exists.
  assert.deepEqual(Object.keys(f.watcher.activities), ["codex", "claude", "gemini", "grok"]);
});

test("two concurrent Codex workers retain distinct snapshots and respect a pinned session", (t) => {
  const f = fixture(t);
  f.watcher.start();
  f.advance();
  f.task(ONE, "codex", "One");
  f.task(TWO, "codex", "Two");
  f.watcher.poll();
  const one = workerSessionId("codex", ONE),
    two = workerSessionId("codex", TWO);
  assert.equal(f.activities.codex.snapshot().sessions.length, 2);
  f.activities.codex.selectSession(one);
  assert.equal(f.activities.codex.snapshot().entries.at(-1).text, "One");
  f.task(TWO, "codex", "Two continued");
  f.watcher.poll();
  assert.equal(f.activities.codex.snapshot().selectedSessionId, one);
  assert.equal(f.activities.codex.snapshot().entries.at(-1).text, "One");
  f.activities.codex.selectSession(two);
  assert.equal(f.activities.codex.snapshot().entries.at(-1).text, "Two continued");
  assert.equal(f.activities.codex.snapshot().entries.length, 2);
});

test("all four leads publish the same worker identity and lifecycle through their own cards", (t) => {
  const f = fixture(t);
  f.watcher.start();
  f.advance();
  for (const [index, worker] of ["codex", "claude", "gemini", "grok"].entries()) {
    const id = String(index + 1).repeat(32);
    const buffered = worker === "grok";
    const options = {
      progress: buffered ? { output_mode: "buffered-json", state: "waiting", event_count: 0 } : {},
    };
    f.task(id, worker, "", options);
    f.watcher.poll();
    const feed = f.activities[worker];
    const first = feed.snapshot();
    const meta = first.sessions[0].worker;
    assert.deepEqual(meta, {
      id,
      provider: worker,
      status: "in_progress",
      startedAt: new Date(START + 1000).toISOString(),
      updatedAt: new Date(START + 1000).toISOString(),
      restored: false,
    });
    const ending = { ...options.progress, process_status: "exited" };
    f.task(id, worker, buffered ? "" : "Done", {
      record: { execution_status: "succeeded" },
      progress: ending,
    });
    f.watcher.poll();
    const final = feed.snapshot();
    assert.equal(final.selectedSessionId, first.selectedSessionId);
    assert.equal(final.sessions[0].worker.status, "finished");
    assert.equal(final.entries[0].id, first.entries[0].id);
    assert.match(final.entries[0].text, /finished/);
    if (buffered) assert.equal(final.entries.length, 1);
    else assert.equal(final.entries.at(-1).kind, "final");
  }
});

function teamRecord(root, stage, generation = 1, team = "private-plan") {
  const run_id = "demo-20261113T020000Z-1234abcd";
  const run_path = path.join(root, ".orchestration", run_id);
  const coordinator = { owner: "astra", session: "private-session", generation };
  const key = createHash("sha256").update([run_id, team, stage].join("/")).digest("hex");
  return {
    run_id,
    orchestration_startup: { run_id, run_path, coordinator },
    requested_output: path.join(run_path, "helper-teams", team, stage + ".json"),
    assignment_id: "team-" + key.slice(0, 32),
  };
}

test("helper children and synthesis share an opaque identity through activity and VS Code feeds", (t) => {
  const VisualizerLink = require("../../src/helpers/visualizerLink");
  const { FeedState } = require("../../tools/vscode-voice-visualizer/src/feedState");
  const f = fixture(t);
  const link = new VisualizerLink({}, { logger: {} });
  link.feeds = { activity: f.activities.codex };
  f.task(ONE, "codex", "Earlier response", {
    record: { ...teamRecord(f.root, "child-private-key"), execution_status: "succeeded" },
  });
  f.watcher.start();
  const wire = JSON.parse(JSON.stringify(link.wire("activity")));
  const packet = new FeedState().observe("activity", wire, "test").packet;
  const child = packet.sessions[0].worker;
  assert.equal(child.restored, true);
  assert.equal(child.teamRole, "child");
  assert.match(child.teamId, /^[a-f\d]{32}$/);
  assert.doesNotMatch(JSON.stringify(packet), /Earlier response|private-|helper-teams|\.orchestration/);
  f.advance();
  f.task(TWO, "grok", "", { record: teamRecord(f.root, "child-beta") });
  f.task(THREE, "claude", "", { record: teamRecord(f.root, "synthesis") });
  f.watcher.poll();
  const second = f.activities.grok.snapshot().sessions[0].worker;
  const synthesis = f.activities.claude.snapshot().sessions[0].worker;
  assert.equal(second.teamRole, "child");
  assert.equal(second.teamId, child.teamId);
  assert.equal(synthesis.teamRole, "synthesis");
  assert.equal(synthesis.teamId, child.teamId);
});

test("helper metadata changes independently of status and never joins unrelated teams", (t) => {
  const f = fixture(t);
  f.watcher.start();
  for (const [id, worker] of [[ONE, "gemini"], [TWO, "codex"]]) {
    const emit = (record) => {
      f.task(id, worker, "", { record });
      f.watcher.poll();
      return f.activities[worker].snapshot().sessions[0].worker;
    };
    const record = teamRecord(f.root, "child-alpha");
    const team = emit(record);
    assert.equal(team.teamRole, "child");
    for (const other of [
      teamRecord(f.root, "child-alpha", 2),
      teamRecord(f.root, "child-alpha", 1, "different"),
      teamRecord(path.join(f.root, "different"), "child-alpha"),
    ]) {
      const otherTeam = emit(other);
      assert.equal(otherTeam.teamRole, "child");
      assert.notEqual(otherTeam.teamId, team.teamId);
    }
    const binding = record.orchestration_startup;
    for (const invalid of [
      teamRecord(f.root, "selection"),
      teamRecord(f.root, "child-"),
      teamRecord(f.root, "child-alpha", 0),
      teamRecord(f.root, "child-alpha", 1, "invalid.name"),
      { ...record, assignment_id: teamRecord(f.root, "synthesis").assignment_id },
      { ...record, orchestration_startup: { ...binding, run_id: "unrelated" } },
      { ...record, requested_output: record.requested_output + ".bak" },
      { ...record, requested_output: record.requested_output.replace("helper-teams", "other") },
      { ...record, requested_output: record.requested_output.replace("helper-teams", "x/../helper-teams") },
    ]) {
      const ordinary = emit(invalid);
      assert.equal(Object.hasOwn(ordinary, "teamRole"), false);
      assert.equal(Object.hasOwn(ordinary, "teamId"), false);
    }
  }
});

test("recent run status restores in execution order without publishing an old answer on a later heartbeat", (t) => {
  const f = fixture(t);
  const run = "demo-20261113T020000Z-1234abcd";
  const details = {
    run_id: run,
    orchestration_startup: { run_path: path.join(f.root, ".orchestration", run) },
  };
  f.task(ONE, "claude", "Old answer", { record: details });
  f.advance();
  f.task(TWO, "claude", "Still working", { record: details });
  f.task(THREE, "grok", "", {
    record: {
      ...details,
      created_at: new Date(START - 7200000).toISOString(),
      execution_status: "succeeded",
    },
  });
  f.watcher.start();
  const feed = f.activities.claude;
  assert.equal(feed.snapshot().selectedSessionId, workerSessionId("claude", TWO));
  assert.equal(feed.snapshot().sessions.length, 2);
  assert.equal(feed.snapshot().entries.length, 1);
  assert.equal(feed.snapshot().sessions[0].worker.restored, true);
  assert.match(feed.snapshot().sessions[0].project, /demo$/);
  assert.doesNotMatch(JSON.stringify(feed.snapshot()), /Old answer|Still working/);
  assert.equal(f.activities.grok.sequence, 0);
  f.task(TWO, "claude", "Still working", { record: details, progress: { event_count: 2 } });
  f.watcher.poll();
  assert.equal(feed.snapshot().entries.length, 1);
  assert.match(feed.snapshot().entries[0].text, /2 updates/);
  feed.selectSession(workerSessionId("claude", ONE));
  f.task(TWO, "claude", "New reply", {
    record: { ...details, execution_status: "succeeded" },
    progress: { event_count: 3 },
  });
  f.watcher.poll();
  assert.equal(feed.snapshot().selectedSessionId, workerSessionId("claude", ONE));
  const finished = feed.snapshot().sessions.find((s) => s.worker.id === TWO).worker;
  assert.equal(finished.status, "finished");
  assert.equal(finished.restored, false);
  feed.selectSession(workerSessionId("claude", TWO));
  assert.equal(feed.snapshot().entries.at(-1).text, "New reply");
});

test("clear, unchanged polls, and watcher restarts do not replay historical answers", (t) => {
  const f = fixture(t);
  f.watcher.start();
  f.advance();
  f.task(ONE, "codex", "Answer");
  f.watcher.poll();
  f.activities.codex.clear();
  f.watcher.poll();
  assert.deepEqual(f.activities.codex.snapshot().entries, []);
  f.watcher.stop();
  f.advance();
  f.watcher.start();
  f.watcher.poll();
  assert.deepEqual(f.activities.codex.snapshot().entries, []);
  f.task(ONE, "codex", "A genuinely new public update");
  f.watcher.poll();
  assert.equal(f.activities.codex.snapshot().entries.at(-1).text, "A genuinely new public update");
});

test("mismatched, oversized, redirected, and incomplete artifacts fail closed and can retry", (t) => {
  const f = fixture(t);
  f.watcher.start();
  f.advance();
  const job = f.task(ONE, "codex", "Answer", { progress: { retained_answer_chars: 2 } });
  f.watcher.poll();
  assert.equal(f.activities.codex.sequence, 0);
  f.task(ONE, "codex", "Answer", { record: { job_id: TWO } });
  f.watcher.poll();
  assert.equal(f.activities.codex.sequence, 0);
  f.task(ONE, "codex", "Answer", {
    record: { partial_response_path: path.join(f.root, "private.log") },
  });
  f.watcher.poll();
  assert.equal(f.activities.codex.sequence, 0);
  f.task(ONE, "codex", "x".repeat(128 * 1024 + 1));
  f.watcher.poll();
  assert.equal(f.activities.codex.sequence, 0);
  f.task(ONE, "codex", "Answer");
  fs.writeFileSync(path.join(job.work, "execution-progress.json"), "{unfinished");
  f.watcher.poll();
  assert.equal(f.activities.codex.sequence, 0);
  f.task(ONE, "codex", "Answer");
  f.watcher.poll();
  assert.equal(f.activities.codex.snapshot().entries.at(-1).text, "Answer");
});

test("task identity namespaces and Codex native filters remain independent", () => {
  const activity = new CodexActivity();
  assert.notEqual(workerSessionId("gemini", ONE), workerSessionId("codex", ONE));
  assert.equal(
    activity.upsertWorker("native", { id: "worker-answer", kind: "final", text: "Invalid" }),
    false
  );
  assert.equal(
    activity.observe(
      {
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          channel: "analysis",
          content: [{ type: "output_text", text: "Private" }],
        },
      },
      { id: ONE, source: "cli" }
    ),
    false
  );
  const entry = {
    id: "worker-answer",
    kind: "final",
    status: "finished",
    text: "Safe",
    timestamp: new Date(START).toISOString(),
  };
  const id = workerSessionId("codex", ONE);
  activity.upsertWorker(id, entry, "CLI worker");
  activity.clear();
  assert.equal(activity.upsertWorker(id, entry, "CLI worker"), false);
  assert.deepEqual(activity.snapshot().entries, []);
  activity.reset();
  assert.equal(activity.workerEntries.size, 0);
  assert.equal(activity.workerSeen.size, 0);
});

test("a terminal progress write waits for the matching answer flush, including equal-length replacements", (t) => {
  const f = fixture(t);
  f.watcher.start();
  f.advance();
  const job = f.task(ONE, "codex", "First", { progress: { event_count: 2 } });
  f.watcher.poll();
  const sequence = f.activities.codex.sequence;
  const answerPath = path.join(job.work, "partial-response.txt");
  const progressPath = path.join(job.work, "execution-progress.json");
  fs.writeFileSync(
    progressPath,
    JSON.stringify({ ...job.progress, state: "finished", terminal_received: true, event_count: 3 })
  );
  fs.utimesSync(answerPath, new Date(START - 1000), new Date(START - 1000));
  f.watcher.poll();
  assert.equal(f.activities.codex.sequence, sequence);
  assert.equal(f.activities.codex.snapshot().entries.at(-1).kind, "commentary");
  fs.writeFileSync(answerPath, "Final");
  f.watcher.poll();
  assert.equal(f.activities.codex.snapshot().entries.at(-1).text, "Final");
  assert.equal(f.activities.codex.snapshot().entries.at(-1).kind, "final");
});

test("empty snapshots retain the last answer and failed canonical execution never displays success", (t) => {
  const f = fixture(t);
  f.watcher.start();
  f.advance();
  f.task(ONE, "codex", "Visible answer");
  f.watcher.poll();
  f.task(ONE, "codex", "");
  f.watcher.poll();
  assert.equal(f.activities.codex.snapshot().entries.at(-1).text, "Visible answer");
  f.task(ONE, "codex", "Visible answer", {
    record: { execution_status: "failed" },
    progress: { state: "finished", terminal_received: true, process_status: "exited" },
  });
  f.watcher.poll();
  assert.equal(f.activities.codex.snapshot().entries.at(-1).status, "failed");
  assert.equal(f.activities.codex.snapshot().entries.at(-1).kind, "commentary");
  assert.match(f.activities.codex.snapshot().entries[0].text, /failed/);
});

test("identity changes and repeatedly stale event sequences cannot lower the accepted watermark", (t) => {
  const f = fixture(t);
  f.watcher.start();
  f.advance();
  f.task(ONE, "codex", "Current", { progress: { event_count: 12 } });
  f.watcher.poll();
  f.task(ONE, "codex", "Old reset history", { progress: { event_count: 1 } });
  f.watcher.poll();
  assert.equal(f.activities.codex.snapshot().entries.at(-1).text, "Current");
  f.watcher.poll();
  f.task(ONE, "codex", "More stale history", { progress: { event_count: 2 } });
  f.watcher.poll();
  assert.equal(f.activities.codex.snapshot().entries.at(-1).text, "Current");
  f.task(ONE, "gemini", "Wrong provider", { progress: { event_count: 2 } });
  f.watcher.poll();
  assert.equal(f.activities.gemini.sequence, 0);
  f.task(ONE, "codex", "New update", { progress: { event_count: 13 } });
  f.watcher.poll();
  assert.equal(f.activities.codex.snapshot().entries.at(-1).text, "New update");
});
