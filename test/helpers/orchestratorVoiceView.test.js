const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

test("the real voice status shows exact answer IDs, blocked ambiguity, and a copyable admission", async (t) => {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t);
  const { default: View } = await vite.ssrLoadModule("/components/OrchestratorVoiceStatus.tsx");
  const { copyAdmissionId } = await vite.ssrLoadModule("/utils/orchestratorAdmission.ts");
  const status = {
    mode: "answer",
    questionCount: 1,
    question: { requestId: "voice-test", questionId: "question-test", text: "Which project?" },
    admission: { requestId: "voice-admission", acceptedAt: 1 },
  };
  const render = (value) => renderToStaticMarkup(React.createElement(View, { status: value }));
  const html = render(status);
  for (const text of [
    "Next voice submission answers",
    "Which project?",
    "voice-test",
    "question-test",
    "Admitted request",
    "voice-admission",
    "Copy admission ID",
  ])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /Completed|Delivered|Resend/);
  assert.match(
    render({ ...status, mode: "blocked", question: null, questionCount: 2 }),
    /2 questions await answers/
  );
  assert.match(
    render({ ...status, mode: "new-request", question: null, admission: null }),
    /New request/
  );
  assert.doesNotMatch(
    render({ ...status, mode: "new-request", question: null, admission: null }),
    /Copy admission ID/
  );
  assert.doesNotMatch(html, /Send reviewed plan/);
  const ready = render({ ...status, mode: "new-request", question: null, admission: null });
  assert.match(ready, /Use a reviewed skill plan/);
  assert.match(ready, /Send reviewed plan/);
  assert.match(ready, /disabled/);
  const writes = [];
  await copyAdmissionId(status.admission, async (id) => {
    writes.push(id);
    return { success: true };
  });
  assert.deepEqual(writes, ["voice-admission"]);
  await assert.rejects(
    copyAdmissionId(null, async () => assert.fail("No ID must not write")),
    /admission/i
  );
  await assert.rejects(
    copyAdmissionId(status.admission, async () => ({ success: false })),
    /clipboard/i
  );
});
