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
