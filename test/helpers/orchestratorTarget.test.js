const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { OrchestratorTarget } = require("../../src/helpers/orchestratorTarget");

test("Orchestrator target submits once, recovers question, and forwards the answer", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-orchestrator-"));
  const statePath = path.join(directory, "state.json");
  const calls = [];
  const emitted = [];
  let events = [
    { seq: 1, type: "accepted", payload: {} },
    { seq: 2, type: "question", payload: { question_id: "question-1", text: "Which project?" } },
  ];
  const request = async (method, route, body) => {
    calls.push({ method, route, body });
    if (method === "GET")
      return { events: events.filter((event) => event.seq > Number(route.split("after=")[1])) };
    return method === "POST" && route === "/v1/requests"
      ? { request_id: body.request_id }
      : { status: "answered" };
  };
  const target = new OrchestratorTarget({
    statePath,
    emit: (type, event) => emitted.push([type, event]),
    request,
  });
  await target.submit("Investigate this", "voice-1234");
  await target.poll();
  assert.equal(target.currentQuestion().text, "Which project?");
  assert.equal(emitted.filter(([type]) => type === "question").length, 1);
  await assert.rejects(
    target.answer("  Use skill plan " + "a".repeat(32) + ": Investigate this"),
    /pending Orchestrator question/
  );
  assert.equal(
    calls.some(({ route }) => route.endsWith("/answers")),
    false
  );
  assert.equal(target.currentQuestion().text, "Which project?");
  await target.answer("OpenWhispr");
  assert.deepEqual(calls.find(({ route }) => route.endsWith("/answers")).body, {
    question_id: "question-1",
    text: "OpenWhispr",
  });
  events = [{ seq: 3, type: "final", payload: { text: "Done", job_id: "job" } }];
  await target.poll();
  assert.equal(emitted.at(-1)[0], "final");
  assert.deepEqual(target.pending, {});
  assert.deepEqual(JSON.parse(fs.readFileSync(statePath, "utf8")), {});
  fs.rmSync(directory, { recursive: true, force: true });
});

test("an unavailable gateway leaves no accepted request to replay", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-orchestrator-offline-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const target = new OrchestratorTarget({
    statePath: path.join(directory, "state.json"),
    emit: () => {},
    request: async () => {
      throw new Error("offline");
    },
  });
  await assert.rejects(target.submit("Do this", "voice-1234"), /offline/);
  assert.deepEqual(target.pending, {});
  assert.equal(target.timer, null);
});

test("events recovered after an app restart are marked for silent inbox delivery", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-orchestrator-recovery-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const statePath = path.join(directory, "state.json");
  fs.writeFileSync(statePath, JSON.stringify({ "voice-1234": { after: 0, question: null } }));
  const emitted = [];
  const target = new OrchestratorTarget({
    statePath,
    emit: (type, event) => emitted.push([type, event]),
    request: async () => ({
      events: [{ seq: 1, type: "final", payload: { text: "Late reply", job_id: "job" } }],
    }),
  });
  await target.poll();
  assert.equal(emitted[0][0], "final");
  assert.equal(emitted[0][1].recovered, true);
});

function submitHarness(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-skill-plan-"));
  const calls = [];
  const target = new OrchestratorTarget({
    statePath: path.join(directory, "state.json"),
    emit: () => {},
    request: async (method, route, body) => {
      calls.push({ method, route, body });
      return method === "GET" ? { events: [] } : { request_id: body.request_id };
    },
  });
  t.after(() => {
    clearInterval(target.timer);
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { target, calls, submissions: () => calls.filter((call) => call.method === "POST") };
}

test("an explicitly provided reviewed skill plan is sent only with that request", async (t) => {
  const h = submitHarness(t);
  const plan = "a".repeat(32);
  await h.target.submit("Inspect voice routing", "voice-plan-1234", { skillPlanId: plan });
  await h.target.submit("Legacy request", "voice-legacy-1234");
  assert.deepEqual(h.submissions()[0].body, {
    schema_version: 1,
    request_id: "voice-plan-1234",
    text: "Inspect voice routing",
    project_id: "openwhispr",
    skill_plan_id: plan,
  });
  assert.equal(Object.hasOwn(h.submissions()[1].body, "skill_plan_id"), false);
});

test("the deliberate skill-plan prefix strips only the prefix and preserves the task", async (t) => {
  const h = submitHarness(t);
  const plan = "b".repeat(32);
  await h.target.submit(`  use skill plan ${plan}: Inspect\n voice routing  `, "voice-prefix-1234");
  assert.equal(h.submissions()[0].body.skill_plan_id, plan);
  assert.equal(h.submissions()[0].body.text, "Inspect\n voice routing");
});

test("invalid or conflicting explicit skill selection stops before network delivery", async (t) => {
  const h = submitHarness(t);
  for (const skillPlanId of [null, 8, "a".repeat(31), "A".repeat(32), "../plan", ""]) {
    await assert.rejects(
      h.target.submit("Inspect it", "voice-invalid-1234", { skillPlanId }),
      /skill plan/i
    );
  }
  await assert.rejects(
    h.target.submit(`use skill plan ${"a".repeat(32)}: Inspect it`, "voice-conflict-1234", {
      skillPlanId: "b".repeat(32),
    }),
    /conflict/i
  );
  assert.equal(h.submissions().length, 0);
  assert.deepEqual(h.target.pending, {});
});

test("malformed skill-plan prefix cannot silently become an ordinary request", async (t) => {
  const h = submitHarness(t);
  for (const text of [
    "use skill plan bad: Do this",
    `use skill plan ${"a".repeat(32)}:`,
    `use skill plan ${"a".repeat(32)} Do this`,
  ]) {
    await assert.rejects(h.target.submit(text, "voice-malformed-1234"), /skill plan/i);
  }
  assert.equal(h.submissions().length, 0);
});

test("skill-plan prose later in a request stays ordinary text", async (t) => {
  const h = submitHarness(t);
  const text = `Explain how to use skill plan ${"a".repeat(32)}: without sending it`;
  await h.target.submit(text, "voice-explain-1234");
  assert.equal(h.submissions()[0].body.text, text);
  assert.equal(Object.hasOwn(h.submissions()[0].body, "skill_plan_id"), false);
});
