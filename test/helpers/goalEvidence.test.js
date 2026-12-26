const test = require("node:test");
const assert = require("node:assert/strict");
const {
  LIMITS,
  addEvidence,
  checkDraft,
  claimFor,
  createGoal,
  currentClaim,
  evidenceCounts,
  goalStatus,
  goalsKey,
  loadGoals,
  requestCheck,
  resultSources,
  retractEvidence,
  reviseClaim,
  saveGoals,
  spokenUnprovenSummary,
  statusCounts,
} = require("../../src/components/mission/goalEvidence.ts");

const time = "2026-12-12T10:00:00Z";
const setup = "Setup takes under five minutes";
function must(result) {
  assert.equal(result.ok, true, result.error);
  return result.value;
}
const base = (id = "g1", claim = setup) => must(createGoal(id, claim));
const trial = (id, duration = "4:10", outcome = "pass") => ({
  id,
  recordedAt: time,
  description: `Elapsed time ${duration}`,
  sourceRef: `Trial log ${id}`,
  outcome,
});
const first = must(addEvidence(base(), trial("first")));
const second = must(addEvidence(first, trial("second", "4:41")));
const failed = must(addEvidence(second, trial("third", "5:31", "fail")));
const requested = must(requestCheck(second, "request", time));

test("two trials support only the reviewed goal", () => {
  const preference = base("g2", "People prefer this version");
  assert.equal(goalStatus(base()), "unproven");
  assert.equal(goalStatus(second), "supported");
  assert.equal(evidenceCounts(second).pass, 2);
  assert.deepEqual(statusCounts([second, preference]), {
    total: 2,
    supported: 1,
    unproven: 1,
    failed: 0,
    requested: 0,
  });
  assert.equal(
    spokenUnprovenSummary([second, preference]),
    "1 goal is unproven. People prefer this version."
  );
});

test("entry sequence resolves equal timestamps and retractions preserve history", () => {
  assert.equal(goalStatus(failed), "failed");
  const corrected = must(retractEvidence(failed, "third", time));
  assert.equal(goalStatus(corrected), "supported");
  assert.deepEqual(evidenceCounts(corrected), {
    total: 3,
    active: 2,
    pass: 2,
    fail: 0,
    retracted: 1,
    earlierWording: 0,
  });
  assert.equal(corrected.evidence[2].description, "Elapsed time 5:31");
  assert.equal(retractEvidence(corrected, "third", time).ok, false);
  assert.equal(retractEvidence(corrected, "missing", time).ok, false);
  assert.equal(goalStatus(must(retractEvidence(first, "first", time))), "unproven");
  assert.equal(goalStatus(must(addEvidence(failed, trial("retry")))), "supported");
});

test("drafting a new check leaves old results visible but requires a fresh result", () => {
  assert.equal(goalStatus(requested), "requested");
  assert.equal(evidenceCounts(requested).pass, 2);
  const answered = must(addEvidence(requested, trial("answer")));
  assert.equal(goalStatus(answered), "supported");
  assert.equal(goalStatus(must(retractEvidence(answered, "answer", time))), "requested");
  const later = must(requestCheck(answered, "later", time));
  assert.equal(goalStatus(later), "requested");
  assert.equal(goalStatus(must(addEvidence(later, trial("new", "5:50", "fail")))), "failed");
});

test("edited goals keep earlier evidence tied to its original wording", () => {
  assert.equal(goalStatus(must(reviseClaim(second, " " + setup + " "))), "supported");
  const changed = must(reviseClaim(requested, "Setup takes under four minutes"));
  assert.equal(goalStatus(changed), "unproven");
  assert.equal(evidenceCounts(changed).earlierWording, 2);
  assert.equal(evidenceCounts(changed).active, 0);
  assert.equal(claimFor(changed, changed.evidence[0]).text, setup);
  assert.equal(currentClaim(changed).revision, 2);
  assert.equal(goalStatus(must(reviseClaim(changed, setup))), "unproven");
});

test("unsupported goals include failed checks and drafts, and speech excludes private evidence", () => {
  const goals = [
    failed,
    must(requestCheck(base("r", "Draft needed"), "r1", time)),
    base("b", "Preference"),
    base("c", "Another goal"),
  ];
  assert.equal(
    spokenUnprovenSummary(goals),
    `4 goals are unproven. ${setup}. Draft needed. Preference. And 1 more.`
  );
  assert.match(spokenUnprovenSummary([]), /No goals saved/);
  assert.match(spokenUnprovenSummary([first]), /supporting results/);
  const lots = Array.from({ length: 100 }, (_, i) => base(String(i), "a".repeat(500)));
  assert.ok(spokenUnprovenSummary(lots).length < 300);
  const draft = checkDraft("Project A", requested);
  assert.ok(draft.includes(setup) && draft.includes("Project A"));
  assert.doesNotMatch(draft, /Trial log|Elapsed time/);
});

test("only explicit outcomes with bounded descriptions and sources can be attached", () => {
  assert.equal(createGoal("g", "   ").ok, false);
  assert.equal(reviseClaim(first, "x".repeat(LIMITS.claim + 1)).ok, false);
  for (const bad of [
    { id: "first" },
    { description: "  " },
    { description: "x".repeat(LIMITS.description + 1) },
    { sourceRef: " " },
    { sourceRef: undefined },
    { sourceRef: "x".repeat(LIMITS.sourceRef + 1) },
    { recordedAt: "unknown" },
    { outcome: "done" },
    { outcome: undefined },
  ]) {
    assert.equal(addEvidence(first, { ...trial("next"), ...bad }).ok, false);
  }
});

test("saved statuses round-trip and inconsistent or partial histories are rejected", () => {
  const changed = must(reviseClaim(requested, "Another setup claim"));
  const goal = must(retractEvidence(must(addEvidence(changed, trial("new"))), "first", time));
  assert.deepEqual(loadGoals(saveGoals([goal])), { goals: [goal], rejected: [] });
  for (const corrupt of [
    (g) => {
      g.evidence[0].outcome = "maybe";
    },
    (g) => {
      g.evidence[0].sourceRef = "";
    },
    (g) => {
      g.evidence[1].id = "first";
    },
    (g) => {
      g.evidence[2].revision = 99;
    },
    (g) => {
      g.evidence[2].seq = 2;
    },
    (g) => {
      g.retractions[0].evidenceId = "missing";
    },
    (g) => {
      g.requests[0].id = "first";
    },
    (g) => {
      g.requests = [];
    },
    (g) => {
      g.claims = [];
    },
  ]) {
    const copy = structuredClone(goal);
    corrupt(copy);
    const result = loadGoals(saveGoals([copy, base("keep")]));
    assert.equal(result.rejected.length, 1);
    assert.deepEqual(
      result.goals.map((g) => g.id),
      ["keep"]
    );
  }
  assert.equal(loadGoals(saveGoals([goal, goal])).rejected.length, 1);
  assert.equal(loadGoals("{oops").rejected[0].index, -1);
  assert.deepEqual(loadGoals(null), { goals: [], rejected: [] });
});

test("run references survive reordering and stay within the selected project", () => {
  const data = {
    run: { id: "run-a", project: "Project A", completed: ["Finish calibration"] },
    results: [{ kind: "Memory", title: "Timing", text: "A".repeat(1200) }],
    tasks: [{ id: "task-a", status: "working", title: "Measure latency", progress: "Trial 2" }],
  };
  assert.notEqual(goalsKey("Project A"), goalsKey("Project B"));
  assert.deepEqual(resultSources("Project B", data), []);
  assert.deepEqual(resultSources("Project A", {}), []);
  const refs = resultSources("Project A", data);
  assert.equal(refs.length, 3);
  assert.ok(refs.every((s) => s.length <= LIMITS.sourceRef && s.endsWith("Run run-a")));
  assert.match(refs[0], /Timing/);
  assert.match(refs[1], /Finish calibration/);
  assert.match(refs[2], /task-a · working · Measure latency · Trial 2/);
  data.results.unshift({ kind: "Test", title: "Extra", text: "New" });
  assert.deepEqual(resultSources("Project A", data).slice(1), refs);
  data.tasks[0].status = "done";
  assert.ok(!resultSources("Project A", data).includes(refs[2]));
  assert.equal(goalStatus(base()), "unproven");
});
