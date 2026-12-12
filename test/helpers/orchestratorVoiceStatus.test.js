const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { OrchestratorTarget } = require("../../src/helpers/orchestratorTarget");
const { registerHandsFreeIpc } = require("../../src/helpers/handsFreeIpc");
const { handsFreeSession } = require("../../src/helpers/handsFreeSession");

function fixture(t, request = async () => ({ events: [] })) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-voice-preview-"));
  const target = new OrchestratorTarget({
    statePath: path.join(dir, "state.json"),
    emit() {},
    request,
  });
  t.after(() => {
    clearInterval(target.timer);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return target;
}

test("voice preview identifies the exact pending question, ambiguity and new-request destination", (t) => {
  const target = fixture(t);
  assert.equal(target.voiceStatus().mode, "new-request");
  target.pending["voice-one"] = {
    after: 0,
    question: { questionId: "question-one", text: "Which project?" },
  };
  assert.deepEqual(target.voiceStatus().question, {
    requestId: "voice-one",
    questionId: "question-one",
    text: "Which project?",
  });
  assert.equal(target.voiceStatus().mode, "answer");
  target.pending["voice-two"] = {
    after: 0,
    question: { questionId: "question-two", text: "Which scope?" },
  };
  assert.equal(target.voiceStatus().mode, "blocked");
  assert.equal(target.voiceStatus().question, null);
  assert.equal(target.voiceStatus().questionCount, 2);
});

test("answer completion cannot erase a newer question that arrived during the request", async (t) => {
  let finish;
  const target = fixture(
    t,
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  target.pending["voice-one"] = {
    after: 0,
    question: { questionId: "question-old", text: "Old?" },
  };
  const answering = target.answer("Yes");
  target.pending["voice-one"].question = { questionId: "question-new", text: "Next?" };
  finish({ status: "answered" });
  await answering;
  assert.equal(target.voiceStatus().question.questionId, "question-new");
});

test("only a matching successful admission exposes an ID, never a failed/unknown response", async (t) => {
  let result = { request_id: "voice-one" };
  const target = fixture(t, async (method) => (method === "GET" ? { events: [] } : result));
  await target.submit("Synthetic task", "voice-one");
  assert.equal(target.voiceStatus().admission.requestId, "voice-one");
  for (result of [
    { request_id: "wrong-id" },
    { request_id: "voice-two", status: "outcome_unknown" },
    { request_id: "voice-two", success: false },
    null,
  ]) {
    await assert.rejects(target.submit("Synthetic task", "voice-two"), /admission/i);
    assert.equal(target.voiceStatus().admission, null);
    assert.equal(target.pending["voice-two"], undefined);
  }
});

test("main-frame status refresh includes preview changes without requiring a session mutation", (t) => {
  const old = process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE;
  const oldEnabled = process.env.OPENWHISPR_AUTO_SUBMIT_VSCODE;
  process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = "orchestrator";
  process.env.OPENWHISPR_AUTO_SUBMIT_VSCODE = "true";
  handsFreeSession.removeAllListeners();
  t.after(() => {
    if (old === undefined) delete process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE;
    else process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = old;
    if (oldEnabled === undefined) delete process.env.OPENWHISPR_AUTO_SUBMIT_VSCODE;
    else process.env.OPENWHISPR_AUTO_SUBMIT_VSCODE = oldEnabled;
    handsFreeSession.removeAllListeners();
  });
  const sender = new EventEmitter();
  sender.mainFrame = {};
  const handlers = new Map();
  let status = { mode: "new-request", questionCount: 0, question: null, admission: null };
  registerHandsFreeIpc({
    ipcMain: { handle: (key, fn) => handlers.set(key, fn), on() {} },
    windowManager: { mainWindow: { isDestroyed: () => false, webContents: sender } },
    broadcast() {},
    stopSpeech() {},
    getOrchestratorStatus: () => status,
  });
  const read = handlers.get("hands-free-state");
  const event = { sender, senderFrame: sender.mainFrame };
  const initial = read(event);
  assert.equal(initial.target.orchestrator.mode, "new-request");
  assert.equal(read(event, initial), null);
  status = {
    ...status,
    mode: "answer",
    questionCount: 1,
    question: { requestId: "voice-one", questionId: "question-one", text: "Which project?" },
  };
  const changed = read(event, initial);
  assert.equal(changed.target.orchestrator.question.questionId, "question-one");
  assert.throws(() => read({ sender, senderFrame: {} }), /Unauthorized/);
});

test("only the current panel can submit a copied skill request through a free Orchestrator target", async (t) => {
  const env = process.env;
  const original = [env.OPENWHISPR_AUTO_SUBMIT_VSCODE, env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE];
  t.after(() => {
    for (const [i, key] of [
      "OPENWHISPR_AUTO_SUBMIT_VSCODE",
      "OPENWHISPR_AUTO_SUBMIT_TARGET_MODE",
    ].entries()) {
      if (original[i] === undefined) delete env[key];
      else env[key] = original[i];
    }
    handsFreeSession.removeAllListeners();
  });
  env.OPENWHISPR_AUTO_SUBMIT_VSCODE = "true";
  env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = "orchestrator";
  const sent = [];
  const target = fixture(t, async (method, route, body) => {
    if (method === "GET") return { events: [] };
    assert.equal(route, "/v1/requests");
    sent.push(body);
    return {
      request_id: body.request_id,
      status: sent.length > 1 ? "final" : "accepted",
      reused: sent.length > 1,
    };
  });
  const sender = { mainFrame: {} };
  const event = { sender, senderFrame: sender.mainFrame };
  const handlers = new Map();
  registerHandsFreeIpc({
    ipcMain: { handle: (key, fn) => handlers.set(key, fn), on() {} },
    windowManager: { controlPanelWindow: { isDestroyed: () => false, webContents: sender } },
    broadcast() {},
    stopSpeech() {},
    getOrchestratorStatus: () => target.voiceStatus(),
    submitOrchestratorPlan: (text, id) => target.submit(text, id),
  });
  const submit = handlers.get("orchestrator-submit-plan");
  const plan = "a".repeat(32);
  const text = "use skill plan " + plan + ": Check this\nworkspace";
  await assert.rejects(submit({ ...event, senderFrame: {} }, text), /Unauthorized/);
  for (const bad of [
    null,
    "Ordinary text",
    "use skill plan invalid: test",
    text + "x".repeat(4100),
  ]) {
    await assert.rejects(submit(event, bad), /copied request/i);
  }
  env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = "relay";
  await assert.rejects(submit(event, text), /target/i);
  env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = "orchestrator";
  target.pending.one = { question: { text: "Which?" } };
  await assert.rejects(submit(event, text), /question/i);
  delete target.pending.one;
  assert.equal(sent.length, 0);
  const first = submit(event, text);
  await assert.rejects(submit(event, text), /in progress/i);
  const receipt = await first;
  assert.equal(receipt.requestId, "skill-plan-" + plan);
  assert.deepEqual(sent, [
    {
      schema_version: 1,
      text: "Check this\nworkspace",
      request_id: receipt.requestId,
      project_id: "openwhispr",
      skill_plan_id: plan,
    },
  ]);
  delete target.pending[receipt.requestId];
  assert.equal((await submit(event, text)).reused, true);
  assert.equal(sent[0].request_id, sent[1].request_id);
  assert.equal(target.pending[receipt.requestId], undefined);
});
