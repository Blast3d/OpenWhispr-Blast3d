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
  let events = [{ seq: 1, type: "accepted", payload: {} },
    { seq: 2, type: "question", payload: { question_id: "question-1", text: "Which project?" } }];
  const request = async (method, route, body) => {
    calls.push({ method, route, body });
    if (method === "GET") return { events: events.filter((event) => event.seq > Number(route.split("after=")[1])) };
    return method === "POST" && route === "/v1/requests" ? { request_id: body.request_id } : { status: "answered" };
  };
  const target = new OrchestratorTarget({ statePath, emit: (type, event) => emitted.push([type, event]), request });
  await target.submit("Investigate this", "voice-1234");
  await target.poll();
  assert.equal(target.currentQuestion().text, "Which project?");
  assert.equal(emitted.filter(([type]) => type === "question").length, 1);
  await target.answer("OpenWhispr");
  assert.deepEqual(calls.find(({ route }) => route.endsWith("/answers")).body,
    { question_id: "question-1", text: "OpenWhispr" });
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
    statePath: path.join(directory, "state.json"), emit: () => {},
    request: async () => { throw new Error("offline"); },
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
  const target = new OrchestratorTarget({ statePath, emit: (type, event) => emitted.push([type, event]),
    request: async () => ({ events: [{ seq: 1, type: "final", payload: { text: "Late reply", job_id: "job" } }] }) });
  await target.poll();
  assert.equal(emitted[0][0], "final");
  assert.equal(emitted[0][1].recovered, true);
});
