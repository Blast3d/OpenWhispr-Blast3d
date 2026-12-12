const test = require("node:test");
const assert = require("node:assert/strict");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");

test("conversation filtering never changes send configuration or replays history", () => {
  const session = new HandsFreeSession();
  const a = session.receive("codex", { text: "A", sessionId: "a" });
  const b = session.receive("codex", { text: "B", sessionId: "b" });
  session.selectConversation(a.conversationId);
  assert.equal(session.canRead(a), true);
  assert.equal(session.canRead(b), false);
  assert.equal(session.snapshot().items[1].status, "filtered");
  assert.equal(session.receive("codex", { text: "New B", sessionId: "b" }).status, "filtered");
  assert.throws(() => session.selectConversation("nonexistent"));
});

test("helper summaries follow their parent conversation and preserve identity on replay", () => {
  const session = new HandsFreeSession();
  const parent = session.receive("codex", { text: "Lead answer", sessionId: "parent" });
  session.selectConversation(parent.conversationId);
  const helper = session.receive("codex", {
    text: "Echo: I checked the implementation.",
    sessionId: "parent",
    helperSessionId: "worker",
    speakerRole: "helper",
    speakerName: "Echo",
  });
  assert.equal(helper.conversationId, parent.conversationId);
  assert.equal(helper.status, "pending");
  assert.equal(session.canRead(helper), true);
  assert.equal(session.snapshot().conversations.length, 1);
  const unrelated = session.receive("codex", {
    text: "Other helper result",
    sessionId: "other-parent",
    helperSessionId: "other-worker",
    speakerRole: "helper",
    speakerName: "Fern",
  });
  assert.equal(unrelated.status, "filtered");
  assert.equal(session.canRead(unrelated), false);
  assert.throws(() => session.replay(unrelated.id), /Select this conversation/);
  const snapshot = session.snapshot();
  assert.equal(snapshot.items.find((item) => item.id === helper.id).speakerName, "Echo");
  snapshot.items.find((item) => item.id === helper.id).speakerName = "Changed";
  session.ack(helper, "read");
  let dispatched;
  session.once("dispatch", (item) => { dispatched = item; });
  const replay = session.replay(helper.id);
  assert.equal(replay.speakerRole, "helper");
  assert.equal(replay.speakerName, "Echo");
  assert.equal(replay.helperSessionId, "worker");
  assert.equal(replay.sessionId, "parent");
  assert.deepEqual(dispatched, replay);
  assert.equal(session.canRead(helper), false, "old attempts stay invalid");
});

test("invalid helper metadata cannot enter the inbox as a lead reply", () => {
  const session = new HandsFreeSession();
  const valid = {
    text: "Helper result", sessionId: "parent", helperSessionId: "worker",
    speakerRole: "helper", speakerName: "Echo",
  };
  for (const patch of [
    { speakerRole: undefined }, { speakerRole: "lead" }, { speakerRole: null },
    { speakerName: undefined }, { speakerName: " " }, { speakerName: "x".repeat(81) },
    { helperSessionId: undefined }, { helperSessionId: 1 }, { helperSessionId: "x".repeat(513) },
    { helperSessionId: "parent" }, { sessionId: undefined }, { sessionId: "x".repeat(513) },
  ])
    assert.equal(session.receive("codex", { ...valid, ...patch }), null);
  // Only targets with a verified helper source may carry helper identity.
  assert.equal(session.receive("cursor", valid), null);
  assert.equal(session.snapshot().items.length, 0);
  assert.equal(session.snapshot().conversations.length, 0);
  const root = session.receive("codex", { text: "Ordinary answer", sessionId: "parent" });
  assert.equal(Object.hasOwn(root, "speakerRole"), false);
});

test("skip and replay reject stale acknowledgements and duplicate replay", () => {
  const session = new HandsFreeSession();
  const first = session.receive("codex", { text: "Answer", sessionId: "a" });
  session.ack(first, "queued");
  assert.throws(() => session.replay(first.id));
  session.skip(first.id);
  assert.equal(session.canRead(first), false);
  const replay = session.replay(first.id);
  assert.notEqual(replay.attempt, first.attempt);
  session.ack(first, "read");
  assert.equal(session.snapshot().items[0].status, "pending");
  assert.equal(session.canRead(replay), true);
  session.ack(replay, "reading");
  session.stop();
  assert.equal(session.canRead(replay), false);
});

test("timings reset on a new recording and invalid telemetry is rejected", () => {
  const session = new HandsFreeSession();
  session.pipeline({ stage: "sending", timings: { transcription: 0, cleanup: 100, send: 20 } });
  assert.equal(session.snapshot().pipeline.timings.transcription, 0);
  session.pipeline({ stage: "listening" });
  assert.deepEqual(session.snapshot().pipeline.timings, {});
  session.pipeline({ stage: "delivered", timings: { send: -1 } });
  assert.equal(session.snapshot().pipeline.stage, "listening");
  session.pipeline(null);
  assert.equal(session.snapshot().pipeline.stage, "listening");
});

test("auto-rearming preserves the last completed timings and prunes only completed history", () => {
  const session = new HandsFreeSession();
  session.pipeline({ stage: "idle", timings: { transcription: 300, cleanup: 800, send: 90 } });
  session.pipeline({ stage: "listening" });
  assert.deepEqual(session.snapshot().pipeline.lastTimings, {
    transcription: 300,
    cleanup: 800,
    send: 90,
  });
  for (let i = 0; i < 130; i++) {
    const item = session.receive("codex", { text: `Answer ${i}` });
    session.ack(item, "read");
  }
  assert.equal(session.snapshot().items.length, 100);
});

test("session snapshots are isolated and pending messages are not evicted", () => {
  const session = new HandsFreeSession();
  for (let i = 0; i < 220; i++)
    session.receive("discord", { text: `Message ${i}`, contactAlias: "friend" });
  const snapshot = session.snapshot();
  snapshot.items[0].text = "mutated";
  assert.equal(session.snapshot().items.length, 220);
  assert.equal(session.snapshot().items[0].text, "Message 0");
});

test("overflow is durable, bounded in memory, and loads without automatic historical speech", () => {
  const stored = new Map();
  const archive = {
    get count() {
      return stored.size;
    },
    save(item) {
      stored.set(item.id, { ...item, archiveKey: item.id });
    },
    load(limit, excluded) {
      return [...stored.values()].filter((item) => !excluded.has(item.archiveKey)).slice(0, limit);
    },
    remove(key) {
      stored.delete(key);
    },
  };
  const session = new HandsFreeSession({ maxActive: 2, archive });
  const spoken = [];
  session.on("dispatch", (item) => spoken.push(item));
  const a = session.receive("codex", { text: "A", sessionId: "a" });
  const b = session.receive("codex", { text: "B", sessionId: "b" });
  assert.equal(session.receive("codex", { text: "C", sessionId: "c" }).status, "saved");
  session.receive("codex", { text: "D", sessionId: "d" });
  assert.equal(session.items.length, 2);
  assert.equal(session.snapshot().archive.pending, 2);
  session.ack(a, "read");
  session.loadSaved();
  const c = session.items.find((item) => item.text === "C");
  assert.ok(c);
  assert.equal(session.snapshot().archive.pending, 1);
  assert.equal(spoken.length, 0);
  assert.equal(stored.size, 2, "loaded replies survive a crash until acknowledged");
  session.ack(c, "read");
  assert.equal(stored.size, 1);
  session.skip(b.id);
  session.loadSaved();
  assert.ok(session.items.some((item) => item.text === "D"));
  session.stop({ preserveSaved: true });
  assert.equal(stored.size, 1, "renderer reload preserves a loaded durable reply");
  assert.equal(session.snapshot().archive.pending, 1);
  session.loadSaved();
  const d = session.items.find((item) => item.text === "D");
  session.ack(d, "error");
  assert.equal(stored.size, 1, "failed speech is not an acknowledgement");
  session.replay(d.id);
  session.skip(d.id);
  assert.equal(stored.size, 0);
});

test("archive failures report a visible error without growing the active inbox", () => {
  const session = new HandsFreeSession({
    maxActive: 1,
    archive: {
      count: 0,
      save() {
        throw new Error("Disk full");
      },
    },
  });
  const first = session.receive("codex", { text: "First" });
  session.receive("codex", { text: "Second" });
  assert.equal(session.items.length, 1);
  assert.equal(session.items[0].id, first.id);
  assert.match(session.snapshot().archive.error, /could not be saved/);
});

test("completed conversation metadata is pruned but the selected conversation is retained", () => {
  const session = new HandsFreeSession();
  const selected = session.receive("codex", { text: "Selected", sessionId: "selected" });
  session.selectConversation(selected.conversationId);
  session.ack(selected, "read");
  for (let i = 0; i < 500; i++)
    session.receive("codex", { text: "Filtered", sessionId: `other-${i}` });
  assert.ok(session.conversations.size <= 101);
  assert.ok(session.conversations.has(selected.conversationId));
});

test("Orchestrator question and final events enter the inbox once", () => {
  const saved = [];
  const session = new HandsFreeSession({ archive: { count: 0, save(item) { saved.push(item.sourceEventId); return item.sourceEventId; } } });
  const question = session.receive("orchestrator", {
    text: "Which project?", sessionId: "voice-1", responseType: "question", sourceEventId: "voice-1:question:1",
  });
  assert.equal(question.responseType, "question");
  assert.equal(session.receive("orchestrator", {
    text: "Which project?", sessionId: "voice-1", responseType: "question", sourceEventId: "voice-1:question:1",
  }), null);
  const final = session.receive("orchestrator", {
    text: "Fixed", sessionId: "voice-1", sourceEventId: "voice-1:final:job",
  });
  assert.equal(final.responseType, "final");
  assert.equal(final.conversationId, question.conversationId);
  assert.deepEqual(saved, ["voice-1:question:1", "voice-1:final:job"]);
});

test("Relay question and final are archived before readback and enter the inbox once", () => {
  const saved = [];
  const session = new HandsFreeSession({ archive: { count: 0, save(item) { saved.push(item.sourceEventId); return item.sourceEventId; } } });
  const question = session.receive("relay", {
    text: "Relay asks: Which day?", sessionId: "voice-1", responseType: "question", sourceEventId: "relay:abc123def456",
  });
  assert.equal(question.responseType, "question");
  assert.equal(session.receive("relay", {
    text: "Relay asks: Which day?", sessionId: "voice-1", responseType: "question", sourceEventId: "relay:abc123def456",
  }), null);
  const final = session.receive("relay", { text: "Relay says: Friday works.", sessionId: "voice-1",
    responseType: "failure-is-not-a-relay-type", sourceEventId: "relay:fed654cba321" });
  assert.equal(final.responseType, "final");
  assert.equal(final.conversationId, question.conversationId);
  assert.deepEqual(saved, ["relay:abc123def456", "relay:fed654cba321"]);
});

test("Claude Code helpers join the lead conversation and simultaneous finishes both wait their turn", () => {
  const session = new HandsFreeSession();
  const lead = session.receive("claude-code", { text: "Lead answer", sessionId: "lead-session" });
  session.selectConversation(lead.conversationId);
  const helper = (agentId, speakerName, text) =>
    session.receive("claude-code", {
      text,
      sessionId: "lead-session",
      helperSessionId: agentId,
      speakerRole: "helper",
      speakerName,
      sourceEventId: `claude-code-helper:lead-session:${agentId}:digest`,
    });
  // Two subagents finishing in the same instant must not collapse into one.
  const first = helper("a16c43ea762a4df34", "Brain subsystem code audit", "Helper Brain. Done.");
  const second = helper("a24c01f78d8df0956", "Gemini worker", "Helper Gemini worker. Done.");
  for (const item of [first, second]) {
    assert.equal(item.status, "pending");
    assert.equal(item.speakerRole, "helper");
    assert.equal(item.conversationId, lead.conversationId);
  }
  assert.deepEqual(
    session.items.filter((item) => item.speakerRole === "helper").map((item) => item.id),
    [first.id, second.id]
  );
  // A repeated delivery of the same report is ignored rather than spoken twice.
  assert.equal(helper("a16c43ea762a4df34", "Brain subsystem code audit", "Helper Brain. Done."), null);
});

test("the reply being read identifies its speaker only by its exact text", () => {
  const session = new HandsFreeSession();
  const lead = session.receive("claude-code", { text: "Claude's answer.", sessionId: "lead" });
  const codex = session.receive("codex", { text: "Codex's answer.", sessionId: "other" });
  assert.equal(session.readingSpeaker("Claude's answer."), null, "pending is not reading");
  session.ack(lead, "reading");
  assert.deepEqual(session.readingSpeaker("Claude's answer."), {
    kind: "claude-code",
    speakerRole: "main",
  });
  assert.equal(session.readingSpeaker("Paused."), null, "prompts keep the main voice");
  assert.equal(session.readingSpeaker("Codex's answer."), null);
  session.ack(lead, "read");
  session.ack(codex, "reading");
  assert.deepEqual(session.readingSpeaker("Codex's answer."), { kind: "codex", speakerRole: "main" });
});

test("identical texts resolve to the reply most recently marked reading", () => {
  const session = new HandsFreeSession();
  const helper = session.receive("claude-code", {
    text: "Done.",
    sessionId: "lead",
    helperSessionId: "agent-1",
    speakerRole: "helper",
    speakerName: "Audit",
  });
  const lead = session.receive("claude-code", { text: "Done.", sessionId: "lead" });
  session.ack(helper, "reading");
  session.ack(lead, "reading");
  assert.deepEqual(session.readingSpeaker("Done."), { kind: "claude-code", speakerRole: "main" });
  session.ack(lead, "read");
  assert.equal(session.readingSpeaker("Done."), null, "a finished reply no longer names the speaker");
});

test("only a local Codex final can assign the verified Astra model to a matching readback", () => {
  const session = new HandsFreeSession();
  const accepted = { text: "Finished.", sessionId: "parent", speakerModel: "gpt-6.3-astra" };
  const final = session.receive("codex", accepted);
  session.ack(final, "reading");
  assert.equal(session.readingSpeaker(final.text).speakerModel, "gpt-6.3-astra");
  assert.equal(session.readingSpeaker("Different text."), null);
  session.ack(final, "read");
  for (const [kind, overrides] of [
    ["codex", { speakerModel: "gpt-6-sol" }],
    ["codex", { speakerModel: "gpt-6-astra-extra" }],
    ["codex", { responseType: "question" }],
    ["codex", { responseType: "acknowledgment" }],
    ["codex", { remoteDelivery: true }],
    ["codex", { recovered: true }],
    ["codex", { speakerRole: "helper", speakerName: "Helper", helperSessionId: "child" }],
    ["claude-code", {}],
  ]) {
    const item = session.receive(kind, { ...accepted, ...overrides });
    session.ack(item, "reading");
    assert.equal(item.speakerModel, undefined);
    assert.equal(session.readingSpeaker(item.text).speakerModel, undefined);
    session.ack(item, "read");
  }
});

test("a Relay reply that cannot be saved is refused so the mailbox poll retries it", () => {
  const session = new HandsFreeSession({ archive: null });
  assert.throws(() => session.receive("relay", { text: "Relay says: hi", sessionId: "voice-1",
    sourceEventId: "relay:abc123def456" }), /storage is unavailable/);
  assert.match(session.archiveError, /A Cogo reply could not be saved/);
  assert.equal(session.items.length, 0);
});
