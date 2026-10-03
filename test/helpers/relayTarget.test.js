const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  RelayTarget,
  describeLastActivity,
  readMailbox,
  sendViaBridge,
} = require("../../src/helpers/relayTarget");

function harness(t, { saved, initial = [] } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-relay-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const statePath = path.join(directory, "relay-requests.json");
  if (saved) fs.writeFileSync(statePath, JSON.stringify(saved));
  const mailbox = [...initial];
  const sent = [];
  const emitted = [];
  let seq = initial.reduce((max, row) => Math.max(max, row.seq), 0);
  const send = async (message) => {
    sent.push(message);
    const earlier = mailbox.find(
      (row) => row.from === "user" && row.client_ref === message.clientRef
    );
    if (earlier) return earlier;
    const row = {
      id: `user${String(++seq).padStart(8, "0")}`,
      seq,
      from: "user",
      to: "relay",
      kind: message.kind,
      subject: message.subject,
      body: message.body,
      client_ref: message.clientRef,
      ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      at: "2026-10-02T03:00:00Z",
    };
    mailbox.push(row);
    return row;
  };
  const relay = (fields) => {
    const row = {
      id: `relay${String(++seq).padStart(7, "0")}`,
      seq,
      from: "relay",
      subject: "Re",
      at: "2026-10-02T03:30:00Z",
      ...fields,
    };
    mailbox.push(row);
    return row;
  };
  const target = new RelayTarget({
    statePath,
    emit: (type, event) => emitted.push([type, event]),
    send,
    read: () => mailbox,
    intervalMs: 60000,
    now: () => Date.parse("2026-10-02T03:35:00Z"),
  });
  t.after(() => {
    if (target.timer) clearInterval(target.timer);
  });
  return { target, statePath, mailbox, sent, emitted, relay };
}

test("failed confirmation save never arms ordinary dictation", async (t) => {
  const { target, relay } = harness(t);
  const request = await target.submit("Check it", "voice-confirm-save");
  relay({ to: "user", kind: "question", reply_to: request.messageId, body: "Which one?" });
  await target.poll();
  target.save = () => {
    throw new Error("disk full");
  };
  assert.throws(() => target.confirmQuestion(), /disk full/);
  assert.equal(target.answerableQuestion(), null);
  await assert.rejects(target.answer("ordinary speech"), /No single Relay question/);
});

test("maximum request and question identities produce a stable bounded answer ref", async (t) => {
  const { target, relay, sent, statePath, mailbox } = harness(t);
  const requestId = "x".repeat(128);
  const request = await target.submit("Check it", requestId);
  const question = relay({
    id: "q".repeat(64),
    to: "user",
    kind: "question",
    reply_to: request.messageId,
    body: "Which one?",
  });
  await target.poll();
  target.confirmQuestion();
  const normalSend = target.send;
  target.send = async (message) => {
    sent.push(message);
    throw new Error("uncertain result");
  };
  await assert.rejects(target.answer("Cobalt"), /uncertain result/);
  const ref = sent.at(-1).clientRef;
  assert.match(ref, /^[a-zA-Z0-9_-]{8,128}$/);
  assert.equal(target.pending[requestId].answerRef, ref);
  const restarted = new RelayTarget({
    statePath,
    emit() {},
    read: () => mailbox,
    send: normalSend,
    intervalMs: 60000,
  });
  t.after(() => clearInterval(restarted.timer));
  restarted.confirmQuestion();
  await assert.rejects(restarted.answer("Cobalt"), /still unconfirmed/);
  assert.equal(restarted.pending[requestId].answerRef, ref);
  const receipt = await normalSend({
    subject: "Answer: Cobalt",
    body: "Cobalt",
    kind: "reply",
    replyTo: question.id,
    clientRef: ref,
  });
  restarted.reconcileWrites(mailbox);
  assert.ok(restarted.pending[requestId].messageIds.includes(receipt.id));
  assert.equal(restarted.pending[requestId].answerRef, undefined);
});

test("legacy persisted answer refs are reconciled without replacement or resend", (t) => {
  const legacy = "voice-legacy-question0001";
  const { target, sent } = harness(t, {
    saved: {
      "voice-legacy": {
        messageIds: ["user0001"],
        after: 2,
        question: { messageId: "question0001", text: "Which?", armed: true },
        answerRef: legacy,
      },
    },
    initial: [
      {
        id: "answer0001",
        seq: 3,
        from: "user",
        to: "relay",
        kind: "reply",
        subject: "Answer",
        body: "Cobalt",
        client_ref: legacy,
        reply_to: "question0001",
      },
    ],
  });
  assert.deepEqual(target.pending["voice-legacy"].messageIds, ["user0001", "answer0001"]);
  assert.equal(target.currentQuestion(), null);
  assert.equal(sent.length, 0);
});

test("Relay request: question, spoken answer and correlated final are each delivered once", async (t) => {
  const { target, statePath, sent, emitted, relay } = harness(t);
  const { messageId } = await target.submit("  Plan my afternoon  ", "voice-1234");
  assert.deepEqual(sent[0], {
    subject: "Voice: Plan my afternoon",
    body: "Plan my afternoon",
    kind: "request",
    clientRef: "voice-1234",
  });
  relay({ to: "user", kind: "reply", reply_to: "someone-else", body: "Not yours" });
  relay({ to: "lead", kind: "note", reply_to: messageId, body: "For the lead" });
  const question = relay({
    to: "user",
    kind: "question",
    reply_to: messageId,
    body: "Before or after 3?",
  });
  await target.poll();
  await target.poll();
  assert.deepEqual(
    emitted.map(([type, event]) => [type, event.text]),
    [["question", "Before or after 3?"]]
  );
  assert.equal(target.currentQuestion().text, "Before or after 3?");
  assert.equal(target.answerableQuestion(), null, "a question never captures dictation on its own");
  await assert.rejects(target.answer("After three"), /No single Relay question/);
  assert.equal(target.confirmQuestion().text, "Before or after 3?");

  assert.equal(await target.answer("After three"), "voice-1234");
  assert.deepEqual(sent[1], {
    subject: "Answer: After three",
    body: "After three",
    kind: "reply",
    replyTo: question.id,
    clientRef: `voice-1234-${question.id}`,
  });
  assert.equal(target.currentQuestion(), null);
  relay({
    to: "user",
    kind: "reply",
    reply_to: target.pending["voice-1234"].messageIds[1],
    body: "Booked 3:30.",
  });
  await target.poll();
  assert.deepEqual(emitted.at(-1), [
    "final",
    {
      requestId: "voice-1234",
      messageId: emitted.at(-1)[1].messageId,
      text: "Booked 3:30.",
      recovered: false,
    },
  ]);
  assert.deepEqual(target.pending, {});
  assert.deepEqual(JSON.parse(fs.readFileSync(statePath, "utf8")), {});
  assert.equal(target.timer, null);
});

test("a retried submit reuses the original mailbox message", async (t) => {
  const { target, mailbox } = harness(t);
  const first = await target.submit("Hello Relay", "voice-1234");
  const second = await target.submit("Hello Relay", "voice-1234");
  assert.equal(second.messageId, first.messageId);
  assert.equal(mailbox.length, 1);
  assert.deepEqual(Object.keys(target.pending), ["voice-1234"]);
});

test("a bridge content-conflict error cannot become a successful request receipt", async (t) => {
  const { target, mailbox, statePath } = harness(t);
  const first = await target.submit("Original content", "voice-payload-conflict");
  target.send = async () => {
    throw new Error("client_ref already belongs to a different message");
  };
  await assert.rejects(
    target.submit("Changed content", "voice-payload-conflict"),
    /different (?:message|content)/
  );
  assert.equal(mailbox.length, 1);
  assert.equal(mailbox[0].body, "Original content");
  assert.deepEqual(target.pending["voice-payload-conflict"].messageIds, [first.messageId]);
  assert.deepEqual(JSON.parse(fs.readFileSync(statePath, "utf8")), target.pending);
});

test("an unresolved request rejects changed retry content before clearing its durable intent", async (t) => {
  const { target, mailbox, sent, statePath } = harness(t);
  const realSend = target.send;
  const realRead = target.read;
  target.send = async (message) => {
    await realSend(message);
    throw new Error("receipt lost");
  };
  target.read = () => {
    throw new Error("mailbox unreadable");
  };
  await assert.rejects(
    target.submit("Original content", "voice-unresolved-payload"),
    /receipt lost/
  );
  const savedIntent = fs.readFileSync(statePath, "utf8");
  target.read = realRead;
  await assert.rejects(
    target.submit("Changed content", "voice-unresolved-payload"),
    /different (?:message|content)/
  );
  assert.equal(sent.length, 1, "a conflicting retry must not send again");
  assert.equal(mailbox[0].body, "Original content");
  assert.equal(fs.readFileSync(statePath, "utf8"), savedIntent);
  const receipt = await target.submit("  Original content  ", "voice-unresolved-payload");
  assert.equal(receipt.messageId, mailbox[0].id);
  assert.equal(sent.length, 1, "same-content recovery uses the canonical receipt");
});

for (const field of ["subject", "kind", "reply_to"]) {
  test(`request reconciliation checks canonical ${field} before accepting a retry`, async (t) => {
    const { target, mailbox, statePath } = harness(t);
    target.send = async () => {
      throw new Error("receipt unknown");
    };
    await assert.rejects(
      target.submit("Original content", "voice-semantic-payload"),
      /receipt unknown/
    );
    const savedIntent = fs.readFileSync(statePath, "utf8");
    mailbox.push({
      id: "canonical0001",
      seq: 1,
      from: "user",
      to: "relay",
      subject: "Voice: Original content",
      body: "Original content",
      kind: "request",
      client_ref: "voice-semantic-payload",
      [field]: field === "kind" ? "reply" : "different-value",
    });
    await assert.rejects(
      target.submit("Original content", "voice-semantic-payload"),
      /different (?:message|content)/
    );
    assert.equal(fs.readFileSync(statePath, "utf8"), savedIntent);
  });
}

test("an unresolved answer rejects changed retry content and retains the question until matching recovery", async (t) => {
  const { target, relay, mailbox, sent, statePath } = harness(t);
  const request = await target.submit("Synthetic request", "voice-answer-payload");
  const question = relay({
    to: "user",
    kind: "question",
    reply_to: request.messageId,
    body: "Which fixture?",
  });
  await target.poll();
  target.confirmQuestion();
  const realSend = target.send;
  const realRead = target.read;
  target.send = async (message) => {
    await realSend(message);
    throw new Error("answer receipt lost");
  };
  target.read = () => {
    throw new Error("mailbox unreadable");
  };
  await assert.rejects(target.answer("Original answer"), /answer receipt lost/);
  const savedIntent = fs.readFileSync(statePath, "utf8");
  target.read = realRead;
  await assert.rejects(target.answer("Changed answer"), /different (?:message|content)/);
  assert.equal(sent.length, 2, "only the request and original answer were sent");
  assert.equal(mailbox.at(-1).body, "Original answer");
  assert.equal(target.currentQuestion().messageId, question.id);
  assert.equal(fs.readFileSync(statePath, "utf8"), savedIntent);
  assert.equal(await target.answer("  Original answer  "), "voice-answer-payload");
  assert.equal(target.currentQuestion(), null);
  assert.equal(sent.length, 2, "same-content recovery must not resend the answer");
});

test("a proven pre-spawn failure leaves nothing pending and never falls back", async (t) => {
  const { target } = harness(t);
  target.send = async () => {
    throw Object.assign(new Error("python was not found"), { relaySendOutcome: "not-sent" });
  };
  await assert.rejects(target.submit("Do this", "voice-1234"), /python was not found/);
  assert.deepEqual(target.pending, {});
  assert.equal(target.timer, null);
  await assert.rejects(target.submit("   ", "voice-5678"), /Empty Relay request/);
  await assert.rejects(target.submit("x".repeat(16 * 1024 + 1), "voice-5678"), /too long/);
});

test("after a restart, replies already in the mailbox are silent and later ones are live", async (t) => {
  const saved = {
    "voice-1234": { messageIds: ["user00000001"], after: 1, question: null },
    "voice-5678": { messageIds: ["user00000002"], after: 2, question: null },
  };
  const initial = [
    { id: "user00000001", seq: 1, from: "user", to: "relay", subject: "s", body: "first" },
    { id: "user00000002", seq: 2, from: "user", to: "relay", subject: "s", body: "second" },
    {
      id: "relay0000003",
      seq: 3,
      from: "relay",
      to: "user",
      kind: "reply",
      reply_to: "user00000001",
      subject: "Re",
      body: "While you were away",
    },
  ];
  const { target, emitted, relay } = harness(t, { saved, initial });
  assert.equal(target.liveAfterSeq, 3);
  relay({ to: "user", kind: "reply", reply_to: "user00000002", body: "Live reply" });
  await target.poll();
  assert.deepEqual(
    emitted.map(([, event]) => [event.text, event.recovered]),
    [
      ["While you were away", true],
      ["Live reply", false],
    ]
  );
  assert.deepEqual(target.pending, {});
});

test("a question recovered after a restart is answered only after the user asks to hear it", async (t) => {
  const saved = {
    "voice-1234": {
      messageIds: ["user00000001"],
      after: 2,
      question: { messageId: "relay0000002", text: "Which day?", armed: true },
    },
  };
  const { target, sent } = harness(t, { saved });
  assert.equal(target.currentQuestion().text, "Which day?");
  assert.equal(target.answerableQuestion(), null);
  await assert.rejects(target.answer("Friday"), /No single Relay question/);
  assert.equal(sent.length, 0);
  assert.equal(target.confirmQuestion().text, "Which day?");
  assert.equal(target.answerableQuestion().messageId, "relay0000002");
  await target.answer("Friday");
  assert.equal(sent[0].replyTo, "relay0000002");
});

test("damaged saved questions cannot arm replies and retain their pending request", async (t) => {
  for (const question of [
    { messageId: "wrong/id", text: "Which day?" },
    { messageId: ["relay0000002"], text: "Which day?" },
    { messageId: "relay0000002", text: { secret: "invalid shape" } },
    { messageId: "relay0000002", text: " " },
    { messageId: "relay0000002", text: "x".repeat(16 * 1024 + 1) },
  ]) {
    await t.test(JSON.stringify(question).slice(0, 80), async (t) => {
      const { target, sent } = harness(t, {
        saved: {
          "voice-1234": {
            messageIds: ["user00000001"],
            after: 2,
            question: { ...question, armed: true },
          },
        },
      });
      assert.deepEqual(target.pending["voice-1234"], {
        messageIds: ["user00000001"],
        after: 2,
        question: null,
      });
      assert.equal(target.currentQuestion(), null);
      assert.equal(target.confirmQuestion(), null);
      await assert.rejects(target.answer("Friday"), /No single Relay question/);
      assert.equal(sent.length, 0);
    });
  }
});

test("saved question text at the mailbox limit remains available but unarmed", (t) => {
  const text = "x".repeat(16 * 1024);
  const { target } = harness(t, {
    saved: {
      "voice-1234": {
        messageIds: ["user00000001"],
        after: 2,
        question: { messageId: "relay0000002", text, armed: true },
      },
    },
  });
  assert.equal(target.currentQuestion().text, text);
  assert.equal(target.answerableQuestion(), null);
});

test("disarming retains every question, persists once, and rolls back on save failure", (t) => {
  const { target, statePath } = harness(t);
  target.pending = {
    "voice-first-1": {
      messageIds: ["user00000001"],
      after: 3,
      question: { messageId: "relay0000003", text: "Which day?", armed: true },
    },
    "voice-second-1": {
      messageIds: ["user00000002"],
      after: 4,
      question: { messageId: "relay0000004", text: "Which time?", armed: true },
    },
  };
  target.save();
  const before = JSON.parse(fs.readFileSync(statePath, "utf8"));
  const realSave = target.save.bind(target);
  target.save = () => {
    throw new Error("disk unavailable");
  };
  assert.throws(() => target.disarmQuestions(), /disk unavailable/);
  assert.deepEqual(target.pending, before, "all armed flags must roll back together");
  assert.deepEqual(JSON.parse(fs.readFileSync(statePath, "utf8")), before);
  let saves = 0;
  target.save = () => {
    saves++;
    realSave();
  };
  assert.equal(target.disarmQuestions(), true);
  assert.equal(saves, 1);
  const expected = structuredClone(before);
  for (const state of Object.values(expected)) state.question.armed = false;
  assert.deepEqual(target.pending, expected);
  assert.deepEqual(JSON.parse(fs.readFileSync(statePath, "utf8")), expected);
  assert.equal(target.questionCount(), 2);
  assert.equal(target.disarmQuestions(), false);
  assert.equal(saves, 1, "already unarmed questions need no additional save");
});

test("a pre-spawn answer failure returning after a target switch cannot rearm the question", async (t) => {
  const { target, statePath, relay } = harness(t);
  const request = await target.submit("Synthetic request", "voice-answer-1");
  relay({ to: "user", kind: "question", reply_to: request.messageId, body: "Which fixture?" });
  await target.poll();
  target.confirmQuestion();
  let rejectSend;
  target.send = () =>
    new Promise((_resolve, reject) => {
      rejectSend = reject;
    });
  const answering = target.answer("Fixture A");
  const rejected = assert.rejects(answering, /python unavailable/);
  target.disarmQuestions();
  rejectSend(Object.assign(new Error("python unavailable"), { relaySendOutcome: "not-sent" }));
  await rejected;
  assert.equal(target.answerableQuestion(), null);
  assert.equal(target.currentQuestion().text, "Which fixture?");
  assert.equal(
    JSON.parse(fs.readFileSync(statePath, "utf8"))["voice-answer-1"].question.armed,
    false
  );
});

test("a write interrupted by a crash is reconciled by client_ref on restart", (t) => {
  const saved = {
    "voice-sent-1": { messageIds: [], after: 0, question: null, sendRef: "voice-sent-1" },
    "voice-lost-1": { messageIds: [], after: 0, question: null, sendRef: "voice-lost-1" },
    "voice-ans-01": {
      messageIds: ["user00000002"],
      after: 3,
      answerRef: "voice-ans-01-relay0000003",
      question: { messageId: "relay0000003", text: "Which?" },
    },
  };
  const initial = [
    {
      id: "user00000001",
      seq: 1,
      from: "user",
      to: "relay",
      subject: "s",
      body: "b",
      client_ref: "voice-sent-1",
    },
    {
      id: "user00000002",
      seq: 2,
      from: "user",
      to: "relay",
      subject: "s",
      body: "b",
      client_ref: "voice-ans-01",
    },
    {
      id: "relay0000003",
      seq: 3,
      from: "relay",
      to: "user",
      kind: "question",
      reply_to: "user00000002",
      subject: "q",
      body: "Which?",
    },
    {
      id: "user00000004",
      seq: 4,
      from: "user",
      to: "relay",
      subject: "s",
      body: "b",
      reply_to: "relay0000003",
      client_ref: "voice-ans-01-relay0000003",
    },
  ];
  const { target, statePath } = harness(t, { saved, initial });
  assert.deepEqual(Object.keys(target.pending).sort(), [
    "voice-ans-01",
    "voice-lost-1",
    "voice-sent-1",
  ]);
  assert.equal(
    target.pending["voice-lost-1"].sendRef,
    "voice-lost-1",
    "an absent receipt must stay unresolved, not be discarded or resent"
  );
  assert.deepEqual(target.pending["voice-sent-1"], {
    messageIds: ["user00000001"],
    after: 1,
    question: null,
  });
  assert.deepEqual(target.pending["voice-ans-01"].messageIds, ["user00000002", "user00000004"]);
  assert.equal(target.pending["voice-ans-01"].question, null);
  assert.equal(target.pending["voice-ans-01"].answerRef, undefined);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(statePath, "utf8"))).sort(), [
    "voice-ans-01",
    "voice-lost-1",
    "voice-sent-1",
  ]);
});

test("a request append with a lost helper receipt is reconciled without another write", async (t) => {
  const { target, statePath, sent, emitted, relay } = harness(t);
  const realSend = target.send;
  target.send = async (message) => {
    await realSend(message);
    throw new Error("receipt lost after append");
  };
  const accepted = await target.submit("Synthetic request", "voice-lost-1");
  assert.equal(sent.length, 1);
  assert.equal(accepted.messageId, target.pending["voice-lost-1"].messageIds[0]);
  assert.equal(JSON.parse(fs.readFileSync(statePath, "utf8"))["voice-lost-1"].sendRef, undefined);
  relay({ to: "user", kind: "reply", reply_to: accepted.messageId, body: "Synthetic result" });
  await target.poll();
  await target.poll();
  assert.deepEqual(
    emitted.map(([type, event]) => [type, event.text, event.recovered]),
    [["final", "Synthetic result", false]]
  );
  assert.equal(sent.length, 1);
});

test("unknown request writes survive an unreadable mailbox and restart, and never auto-resend", async (t) => {
  const first = harness(t);
  first.target.send = async () => {
    first.sent.push("attempt");
    throw new Error("helper outcome unknown");
  };
  first.target.read = () => {
    throw new Error("mailbox unreadable");
  };
  await assert.rejects(first.target.submit("Synthetic request", "voice-lost-1"), /outcome unknown/);
  await assert.rejects(
    first.target.submit("Synthetic request", "voice-lost-1"),
    /still unconfirmed/
  );
  assert.equal(first.sent.length, 1);
  const saved = JSON.parse(fs.readFileSync(first.statePath, "utf8"));
  assert.equal(saved["voice-lost-1"].sendRef, "voice-lost-1");
  const restarted = harness(t, { saved });
  restarted.target.send = () => assert.fail("uncertain work must not be resent");
  await restarted.target.poll();
  await assert.rejects(
    restarted.target.submit("Synthetic request", "voice-lost-1"),
    /still unconfirmed/
  );
  restarted.mailbox.push({
    id: "user00000001",
    seq: 1,
    from: "user",
    to: "relay",
    subject: "s",
    body: "Synthetic request",
    client_ref: "voice-lost-1",
  });
  restarted.mailbox.push({
    id: "relay0000002",
    seq: 2,
    from: "relay",
    to: "user",
    subject: "Re",
    body: "Synthetic result",
    kind: "reply",
    reply_to: "user00000001",
  });
  await restarted.target.poll();
  await restarted.target.poll();
  assert.equal(restarted.emitted.length, 1);
  assert.equal(
    restarted.emitted[0][1].recovered,
    false,
    "later reconciled replies keep the original startup boundary"
  );
  assert.deepEqual(restarted.target.pending, {});
});

test("a failed initial intent save cannot be bypassed by retrying the request ID", async (t) => {
  const { target, statePath } = harness(t);
  const realSave = target.save.bind(target);
  const realSend = target.send;
  let saves = 0;
  let sends = 0;
  target.save = () => {
    if (++saves === 1) throw new Error("disk unavailable");
    realSave();
  };
  target.send = (message) => {
    sends++;
    assert.equal(
      JSON.parse(fs.readFileSync(statePath, "utf8"))[message.clientRef].sendRef,
      message.clientRef
    );
    return realSend(message);
  };
  await assert.rejects(target.submit("Synthetic request", "voice-save-1"), /disk unavailable/);
  assert.equal(sends, 0);
  assert.deepEqual(target.pending, {});
  await target.submit("Synthetic request", "voice-save-1");
  assert.equal(sends, 1);
});

test("a receipt-state save failure leaves the persisted intent recoverable without another send", async (t) => {
  const first = harness(t);
  const realSave = first.target.save.bind(first.target);
  let saves = 0;
  first.target.save = () => {
    if (++saves === 2) throw new Error("receipt persistence unavailable");
    realSave();
  };
  await assert.rejects(
    first.target.submit("Synthetic request", "voice-save-1"),
    /receipt persistence unavailable/
  );
  assert.equal(first.sent.length, 1);
  assert.equal(first.target.pending["voice-save-1"].sendRef, "voice-save-1");
  const saved = JSON.parse(fs.readFileSync(first.statePath, "utf8"));
  assert.equal(saved["voice-save-1"].sendRef, "voice-save-1");
  first.relay({
    to: "user",
    kind: "reply",
    reply_to: first.mailbox[0].id,
    body: "Synthetic result",
  });
  const restarted = harness(t, { saved, initial: first.mailbox });
  restarted.target.send = () => assert.fail("durable intent recovery must not send again");
  await restarted.target.poll();
  assert.equal(restarted.emitted.length, 1);
  assert.equal(restarted.emitted[0][1].recovered, true);
});

test("an uncertain answer retains its intent through restart and correlates its final once", async (t) => {
  const first = harness(t);
  const request = await first.target.submit("Synthetic request", "voice-answer-1");
  const question = first.relay({
    to: "user",
    kind: "question",
    reply_to: request.messageId,
    body: "Which fixture?",
  });
  await first.target.poll();
  first.target.confirmQuestion();
  const realSend = first.target.send;
  first.target.send = async (message) => {
    await realSend(message);
    throw new Error("answer receipt lost");
  };
  first.target.read = () => {
    throw new Error("mailbox unreadable");
  };
  await assert.rejects(first.target.answer("Fixture A"), /answer receipt lost/);
  await assert.rejects(first.target.answer("Fixture A"), /still unconfirmed/);
  assert.equal(first.sent.length, 2, "only the original request and single answer were written");
  const saved = JSON.parse(fs.readFileSync(first.statePath, "utf8"));
  assert.equal(saved["voice-answer-1"].answerRef, `voice-answer-1-${question.id}`);
  const answer = first.mailbox.at(-1);
  first.relay({
    to: "user",
    kind: "reply",
    reply_to: answer.id,
    body: "Synthetic completed result",
  });
  const restarted = harness(t, { saved, initial: first.mailbox });
  restarted.target.send = () => assert.fail("restart must never resend an uncertain answer");
  assert.equal(restarted.target.currentQuestion(), null);
  await restarted.target.poll();
  await restarted.target.poll();
  assert.deepEqual(
    restarted.emitted.map(([type, event]) => [type, event.text, event.recovered]),
    [["final", "Synthetic completed result", true]]
  );
});

test("reconciling a lost answer receipt retains a newer question by canonical reply_to", async (t) => {
  const { target, statePath, emitted, relay } = harness(t);
  const request = await target.submit("Synthetic request", "voice-answer-1");
  const firstQuestion = relay({
    to: "user",
    kind: "question",
    reply_to: request.messageId,
    body: "First fixture question?",
  });
  await target.poll();
  target.confirmQuestion();
  const realSend = target.send;
  let finishSend;
  target.send = (message) =>
    new Promise((_resolve, reject) => {
      finishSend = async () => {
        assert.equal(message.replyTo, firstQuestion.id);
        await realSend(message);
        reject(new Error("answer receipt lost"));
      };
    });
  const answering = target.answer("Synthetic first answer");
  const newerQuestion = relay({
    to: "user",
    kind: "question",
    reply_to: request.messageId,
    body: "New fixture question?",
  });
  await target.poll();
  assert.equal(target.currentQuestion().messageId, newerQuestion.id);
  await finishSend();
  assert.equal(await answering, "voice-answer-1");
  assert.equal(target.currentQuestion().messageId, newerQuestion.id);
  assert.equal(target.currentQuestion().armed, false);
  assert.equal(target.answerableQuestion(), null);
  const saved = JSON.parse(fs.readFileSync(statePath, "utf8"))["voice-answer-1"];
  assert.equal(saved.question.messageId, newerQuestion.id);
  assert.equal(saved.question.armed, false);
  assert.equal(saved.answerRef, undefined);
  await target.poll();
  assert.equal(
    emitted.length,
    2,
    "neither question is emitted twice during receipt reconciliation"
  );
});

test("an answer intent save failure restores arming and prevents a write until a durable retry", async (t) => {
  const { target, statePath, sent, relay } = harness(t);
  const request = await target.submit("Synthetic request", "voice-answer-1");
  const question = relay({
    to: "user",
    kind: "question",
    reply_to: request.messageId,
    body: "Which fixture?",
  });
  await target.poll();
  target.confirmQuestion();
  const realSave = target.save.bind(target);
  const realSend = target.send;
  let saves = 0;
  target.save = () => {
    if (++saves === 1) throw new Error("disk unavailable");
    realSave();
  };
  target.send = (message) => {
    assert.equal(
      JSON.parse(fs.readFileSync(statePath, "utf8"))["voice-answer-1"].answerRef,
      message.clientRef
    );
    return realSend(message);
  };
  await assert.rejects(target.answer("Fixture A"), /disk unavailable/);
  assert.equal(sent.length, 1);
  assert.equal(target.pending["voice-answer-1"].answerRef, undefined);
  assert.equal(target.answerableQuestion().messageId, question.id);
  await target.answer("Fixture A");
  assert.equal(sent.length, 2);
  assert.equal(target.currentQuestion(), null);
});

test("a poll during an in-flight write neither drops nor misroutes the request", async (t) => {
  const { target, relay, emitted } = harness(t);
  const realSend = target.send;
  let release;
  target.send = (message) =>
    new Promise((resolve) => {
      release = () => resolve(realSend(message));
    });
  const submitted = target.submit("Hello", "voice-1234");
  assert.equal(target.pending["voice-1234"].sendRef, "voice-1234");
  await target.poll();
  assert.ok(target.pending["voice-1234"], "the in-flight request stays recorded");
  release();
  const { messageId } = await submitted;
  assert.deepEqual(target.pending["voice-1234"].messageIds, [messageId]);
  relay({ to: "user", kind: "reply", reply_to: messageId, body: "Hi" });
  await target.poll();
  assert.deepEqual(
    emitted.map(([type, event]) => [type, event.text, event.recovered]),
    [["final", "Hi", false]]
  );
});

test("damaged saved state is ignored rather than trusted", (t) => {
  const saved = {
    "../bad": { messageIds: ["x1234567"], after: 0 },
    "voice-1234": { after: 0 },
    "voice-5678": { messageIds: [], after: 0 },
  };
  const { target } = harness(t, { saved });
  assert.deepEqual(target.pending, {});
});

test("an unreadable mailbox keeps requests pending and is reported", async (t) => {
  const { target } = harness(t);
  await target.submit("Hello", "voice-1234");
  target.read = () => {
    throw new Error("EACCES");
  };
  await target.poll();
  assert.deepEqual(Object.keys(target.pending), ["voice-1234"]);
  assert.equal(target.status().mailboxError, "EACCES");
  assert.equal(target.statusPhrase(), "Relay's mailbox can't be read right now.");
});

test("status names waiting requests, questions and Relay's last activity honestly", async (t) => {
  const { target, relay } = harness(t);
  assert.match(
    target.statusPhrase(),
    /^No Relay requests are waiting\. Relay hasn't written to the mailbox yet\./
  );
  const { messageId } = await target.submit("Hello", "voice-1234");
  relay({ to: "user", kind: "question", reply_to: messageId, body: "Which day?" });
  await target.poll();
  assert.equal(
    target.statusPhrase(),
    "1 Relay request is waiting, 1 with a question for you. Relay last wrote 5 minutes ago. Relay answers when it next checks in."
  );
  const now = Date.parse("2026-10-02T12:00:00Z");
  assert.equal(
    describeLastActivity("2026-10-02T11:59:40Z", now),
    "Relay wrote less than a minute ago."
  );
  assert.equal(describeLastActivity("2026-10-02T09:00:00Z", now), "Relay last wrote 3 hours ago.");
  assert.equal(describeLastActivity("2026-09-29T12:00:00Z", now), "Relay last wrote 3 days ago.");
});

test("readMailbox skips malformed and half-written lines and enforces its size limit", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-relay-mailbox-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "mailbox.jsonl");
  assert.deepEqual(readMailbox(file), []);
  const good = { id: "abc123def456", seq: 1, from: "relay", to: "user", subject: "s", body: "b" };
  fs.writeFileSync(file, `${JSON.stringify(good)}\r\nnull\n{"seq":"2"}\nnot json\n{"id":"half`);
  assert.deepEqual(readMailbox(file), [good]);
  const row = (id, seq) =>
    JSON.stringify({ id, seq, from: "relay", to: "user", subject: "s", body: "b" });
  fs.writeFileSync(
    file,
    [
      row("aaaaaa01", 1),
      row("aaaaaa02", 2),
      row("aaaaaa03", 2),
      JSON.stringify({ seq: 3 }),
      row("aaaaaa05", 9),
      row("aaaaaa06", 4),
    ].join("\n")
  );
  assert.deepEqual(
    readMailbox(file).map((message) => [message.id, message.seq]),
    [
      ["aaaaaa01", 1],
      ["aaaaaa02", 2],
      ["aaaaaa03", 3],
      ["aaaaaa05", 9],
      ["aaaaaa06", 10],
    ]
  );
  fs.writeFileSync(file, "x".repeat(5 * 1024 * 1024 + 64 * 1024 + 1));
  assert.throws(() => readMailbox(file), /size limit/);
});

test("sendViaBridge passes the body on stdin and surfaces bridge errors", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-relay-bridge-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // Node stands in for Python; the fake entry point echoes what the bridge would receive.
  fs.writeFileSync(
    path.join(root, "orchestrator.py"),
    `
    let input = "";
    process.stdin.on("data", (d) => { input += d; });
    process.stdin.on("end", () => {
      const args = process.argv.slice(2);
      if (input.includes("fail")) { console.error(JSON.stringify({ error: "relay is full" })); process.exit(2); }
      console.log(JSON.stringify({ id: "abc123def456", seq: 7, from: "user", to: "relay", subject: args[args.indexOf("--subject") + 1],
        body: input, args, utf8: process.env.PYTHONUTF8 }));
    });`
  );
  const env = {
    ...process.env,
    OPENWHISPR_RELAY_PYTHON: process.execPath,
    OPENWHISPR_RELAY_ORCHESTRATOR_ROOT: root,
  };
  const message = await sendViaBridge(
    {
      subject: "Voice: café",
      body: 'Café at 3 — "quoted"',
      kind: "reply",
      replyTo: "relay0000001",
      clientRef: "voice-1234",
    },
    env
  );
  assert.equal(message.body, 'Café at 3 — "quoted"');
  assert.equal(message.subject, "Voice: café");
  assert.deepEqual(message.args, [
    "relay",
    "send",
    "--from",
    "user",
    "--kind",
    "reply",
    "--subject",
    "Voice: café",
    "--body-stdin",
    "--client-ref",
    "voice-1234",
    "--reply-to",
    "relay0000001",
  ]);
  assert.equal(message.utf8, "1");
  await assert.rejects(
    sendViaBridge({ subject: "s", body: "fail", kind: "request", clientRef: "voice-5678" }, env),
    /relay is full/
  );
  await assert.rejects(
    sendViaBridge(
      { subject: "s", body: "b", kind: "request", clientRef: "voice-5678" },
      { ...env, OPENWHISPR_RELAY_PYTHON: path.join(root, "missing-python.exe") }
    ),
    (error) => error.relaySendOutcome === "not-sent"
  );
  // A bridge that exits without reading its body must reject, not crash the app with EPIPE.
  const quitter = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-relay-quit-"));
  t.after(() => fs.rmSync(quitter, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(quitter, "orchestrator.py"),
    'console.error(JSON.stringify({ error: "bad arguments" })); process.exit(2);'
  );
  await assert.rejects(
    sendViaBridge(
      { subject: "s", body: "x".repeat(4 * 1024 * 1024), kind: "request", clientRef: "voice-5678" },
      { ...env, OPENWHISPR_RELAY_ORCHESTRATOR_ROOT: quitter }
    ),
    /bad arguments|exited/
  );
});
