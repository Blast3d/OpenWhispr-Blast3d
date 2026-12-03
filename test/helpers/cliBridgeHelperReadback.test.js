const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const Module = require("node:module");

const originalLoad = Module._load;
const broadcasts = [];
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "electron") {
    return {
      app: {
        getPath: () => os.tmpdir(),
        getAppPath: () => process.cwd(),
        isReady: () => false,
      },
    };
  }
  if (request === "./windowBroadcast") {
    return { broadcastToWindows: (channel, payload) => broadcasts.push({ channel, payload }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const CliBridge = require("../../src/helpers/cliBridge.js");

// The helper route never touches the database, so a stub keeps this test
// independent of the native SQLite binding.
function post(body, path = "/v1/readback/claude-code-helper") {
  const bridge = new CliBridge({ databaseManager: {} });
  const route = bridge.routes.find((entry) => entry.method === "POST" && entry.match(path));
  return route.handler({ params: {}, query: new URLSearchParams(), body });
}

function withHelperReadback(t, value) {
  const saved = process.env.OPENWHISPR_HELPER_READBACK_ENABLED;
  process.env.OPENWHISPR_HELPER_READBACK_ENABLED = value;
  broadcasts.length = 0;
  t.after(() => {
    if (saved === undefined) delete process.env.OPENWHISPR_HELPER_READBACK_ENABLED;
    else process.env.OPENWHISPR_HELPER_READBACK_ENABLED = saved;
  });
}

const report = {
  text: "Found three stale indexes and fixed them. All tests pass. A third sentence stays unread.",
  sessionId: "e3ea58e0-8f81-478b-921d-ca1e26d19220",
  agentId: "a16c43ea762a4df34",
  agentType: "general-purpose",
  description: "Brain subsystem code audit",
  project: "C:\\Users\\jacob\\openwhispr",
};

test("main hook routes preserve bounded event identity for identical later answers", () => {
  broadcasts.length = 0;
  const bridge = new CliBridge({ databaseManager: {} });
  for (const kind of ["claude-code", "cursor"]) {
    const route = bridge.routes.find(
      (entry) => entry.method === "POST" && entry.match(`/v1/readback/${kind}-response`)
    );
    for (const sourceEventId of [`${kind}:turn-one`, `${kind}:turn-two`, `${kind}:turn-one`]) {
      route.handler({ body: { text: "Done.", sessionId: "session", sourceEventId } });
      assert.equal(broadcasts.at(-1).payload.sourceEventId, sourceEventId);
    }
    for (const sourceEventId of ["x".repeat(257), "bad\nidentity", 42]) {
      assert.throws(
        () => route.handler({ body: { text: "Done.", sourceEventId } }),
        (error) => error.code === "VALIDATION"
      );
    }
  }
});

test("a Claude helper report becomes a short helper summary in the lead conversation", (t) => {
  withHelperReadback(t, "true");
  assert.deepEqual(post(report), { data: { accepted: true } });
  assert.equal(broadcasts.length, 1);
  const { channel, payload } = broadcasts[0];
  assert.equal(channel, "claude-code-response-ready");
  assert.equal(
    payload.text,
    "Helper Brain subsystem code audit. Found three stale indexes and fixed them. All tests pass."
  );
  assert.equal(payload.speakerRole, "helper");
  assert.equal(payload.speakerName, "Brain subsystem code audit");
  assert.equal(payload.sessionId, report.sessionId);
  assert.equal(payload.helperSessionId, report.agentId);
  assert.equal(payload.project, report.project);
  assert.match(
    payload.sourceEventId,
    /^claude-code-helper:e3ea58e0-8f81-478b-921d-ca1e26d19220:a16c43ea762a4df34:[a-f\d]{16}$/
  );
});

test("simultaneous helpers stay distinct; an identical repeat keeps its event identity", (t) => {
  withHelperReadback(t, "true");
  post(report);
  post({ ...report, agentId: "a24c01f78d8df0956", description: "Gemini worker" });
  post(report);
  const [first, second, repeat] = broadcasts.map((entry) => entry.payload);
  assert.notEqual(first.sourceEventId, second.sourceEventId);
  assert.equal(repeat.sourceEventId, first.sourceEventId);
  assert.equal(second.speakerName, "Gemini worker");
});

test("dispatch completions use the owning lead and the same helper as the activity cards", (t) => {
  withHelperReadback(t, "true");
  const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
  const job = "f".repeat(32);
  const worker = { ...report, agentId: job, agentType: "orchestrator-worker" };
  for (const kind of ["antigravity", "codex", "claude-code"]) {
    const session = new HandsFreeSession();
    const path = "/v1/readback/orchestrator-worker";
    const run = `helper-run:${"b".repeat(64)}`;
    const main = session.receive(kind, { text: "Lead answer", sessionId: report.sessionId });
    session.selectConversation(main.conversationId);
    assert.deepEqual(post({ ...worker, leadKind: kind }, path), { data: { accepted: true } });
    const { channel, payload } = broadcasts.at(-1);
    assert.equal(channel, `${kind}-response-ready`);
    assert.equal(payload.helperSessionId, `orchestrator:${job}`);
    assert.equal(session.receive(kind, payload).speakerRole, "helper");
    assert.equal(session.receive(kind, payload), null);
    const unrelated = { ...worker, agentId: "a".repeat(32), sessionId: run, leadKind: kind };
    post(unrelated, path);
    assert.equal(session.receive(kind, broadcasts.at(-1).payload).status, "filtered");
  }
  assert.throws(() => post({ ...worker, leadKind: "cursor" }, "/v1/readback/orchestrator-worker"));
  assert.throws(() =>
    post(
      { ...worker, leadKind: "codex", sessionId: "unidentified" },
      "/v1/readback/orchestrator-worker"
    )
  );
});

test("helper summaries stay silent while the setting is off", (t) => {
  withHelperReadback(t, "false");
  assert.deepEqual(post(report), {
    data: { accepted: false, reason: "helper_readback_disabled" },
  });
  assert.equal(broadcasts.length, 0);
});

test("links and paths are never spoken as a helper name", (t) => {
  withHelperReadback(t, "true");
  post({ ...report, description: "Read https://example.test/secret" });
  post({ ...report, agentId: "b2", description: "Audit app/dispatch_worker.py" });
  post({ ...report, agentId: "b3", description: "", agentType: "Explore" });
  assert.deepEqual(
    broadcasts.map((entry) => entry.payload.speakerName),
    ["General", "General", "Explore"]
  );
});

test("malformed helper reports are rejected before anything is spoken", (t) => {
  withHelperReadback(t, "true");
  for (const patch of [
    { text: " " },
    { text: 42 },
    { sessionId: "" },
    { agentId: undefined },
    { agentId: report.sessionId },
    { sessionId: "x".repeat(513) },
  ]) {
    assert.throws(
      () => post({ ...report, ...patch }),
      (error) => error.code === "VALIDATION"
    );
  }
  assert.equal(broadcasts.length, 0);
});
