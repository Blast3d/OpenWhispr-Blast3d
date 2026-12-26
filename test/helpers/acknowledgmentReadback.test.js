const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { codexAcknowledgment, claudeAcknowledgment } = require("../../src/helpers/acknowledgmentReadback");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
const { spokenUpdate } = require("../../src/helpers/spokenUpdate");
const { bindReadbackContext } = require("../../src/helpers/awayReadback");

const user = (timestamp = "2026-10-23T23:01:00Z") => ({
  type: "event_msg",
  timestamp,
  payload: { type: "user_message", message: "Check the model." },
});
const comment = (text) => ({
  type: "response_item",
  payload: {
    type: "message",
    role: "assistant",
    channel: "commentary",
    content: [{ type: "output_text", text }],
  },
});
const state = (metadata = {}) => ({
  metadata: { id: "lead", source: "vscode", timestamp: "2026-10-23T23:00:00Z", ...metadata },
  metadataHeader: { status: "complete" },
});

test("Away keeps all sentences, even if two updates begin alike, and Home stays brief", (t) => {
  const profile = { away: true };
  t.after(bindReadbackContext(() => profile));
  const current = state();
  codexAcknowledgment(user(), current);
  const start = "The kettle is already on. Tuesday's mail is on the counter. ";
  const first = start + "The blue envelope is from the zoo.";
  const next = start + "The giraffe stamp is upside down.";
  assert.equal(codexAcknowledgment(comment(first), current).text, first);
  assert.equal(codexAcknowledgment(comment(next), current).text, next);
  assert.equal(codexAcknowledgment(comment(next), current), null);
  assert.equal(codexAcknowledgment(comment("All set."), current).text, "All set.");
  const testLine = "Your words came through clearly. This is a playback test. The test word is **sunrise**.";
  assert.equal(spokenUpdate(testLine), testLine.replaceAll("**", ""));
  assert.equal(spokenUpdate("Ready?"), "Ready?");
  assert.equal(spokenUpdate("The microphone is on.\n- First line.\n- Last line."), "The microphone is on. First line. Last line.");
  profile.away = false;
  assert.equal(spokenUpdate(testLine, true), "Your words came through clearly.");
  assert.equal(spokenUpdate("I found the cause. The microphone was muted."), "The microphone was muted.");
});

test("Away reads Claude progress across public text blocks once, only after a tool proves it is progress", (t) => {
  const sessionId = "12345678-1234-4234-8234-1234567890ab";
  const entry = {
    sessionId,
    uuid: "12345678-1234-4234-8234-1234567890ac",
    entrypoint: "claude-vscode",
    isSidechain: false,
    timestamp: "2026-10-23T23:01:00Z",
  };
  const current = {};
  t.after(bindReadbackContext(() => ({ away: true })));
  const accept = (type, content) => claudeAcknowledgment({
    ...entry, type, message: { role: type, id: "a", content },
  }, current, sessionId);
  assert.equal(accept("user", "Any news?"), null);
  const first = { type: "text", text: "I found the problem. The sound was off." };
  const last = { type: "text", text: "It is on again." };
  assert.equal(accept("assistant", [first]), null);
  const blocks = [first, { type: "thinking", thinking: "private" }, last, { type: "tool_use" }];
  assert.equal(accept("assistant", blocks).text, first.text + " " + last.text);
  assert.equal(accept("assistant", blocks), null);
});

test("full Away prose still excludes commands, machine results and private blocks", () => {
  const full = (text) => spokenUpdate(text, true, true);
  assert.equal(full("Ready.\n~~~js\nHidden line.\n~~~\nThe rest is here."), "Ready. The rest is here.");
  assert.equal(full("Ready.\n$ list\nprivate output\n\nLast question?"), "Ready. Last question?");
  assert.equal(full("Ready.\n    Hidden line.\nAfterwards."), "Ready. Afterwards.");
  for (const text of [
    '["tool", "record"]', '{"outcome":"allow"}', "[tool_call] hidden", "[tool_result] done",
    "<analysis>\nPrivate text.\n</analysis>", "~~~js\nCode.", "::browser-complete{title='secret'}",
    "function_call: hidden", "a".repeat(4001),
  ]) assert.equal(full(text), "", text);
  assert.equal(full("A decision.\n<oai-mem-citation>\nPrivate metadata."), "A decision.");
});

test("new requests each get one acknowledgment; repeated boundaries do not rearm it", () => {
  const current = state();
  codexAcknowledgment(user(), current);
  const first = codexAcknowledgment(comment("I'll check that."), current);
  codexAcknowledgment(user(), current);
  assert.equal(codexAcknowledgment(comment("More file details."), current), null);
  codexAcknowledgment(user("2026-10-23T23:02:00Z"), current);
  const next = codexAcknowledgment(comment("I'll check that."), current);
  assert.equal(first.text, "I'll check that.");
  assert.equal(next.text, first.text);
  assert.notEqual(first.sourceEventId, next.sourceEventId);
});

test("copied history, helpers and unverified session headers never announce acknowledgments", () => {
  for (const current of [
    state({ timestamp: "2026-10-23T23:02:00Z" }),
    state({ source: { subagent: { thread_spawn: { parent_thread_id: "parent", depth: 1 } } } }),
    { ...state(), metadataHeader: { status: "invalid" } },
  ]) {
    codexAcknowledgment(user(), current);
    assert.equal(codexAcknowledgment(comment("I'll do the work."), current), null);
  }
  assert.equal(codexAcknowledgment(comment("Existing progress."), state()), null);
});

test("machine output, long openings and routine progress stay silent", () => {
  for (const text of [
    '{"outcome":"allow"}',
    "Very long opening ".repeat(40) + ".",
    "```js\nconsole.log('work');\n``` ",
  ]) {
    const current = state();
    codexAcknowledgment(user(), current);
    assert.equal(codexAcknowledgment(comment(text), current), null);
    assert.equal(codexAcknowledgment(comment("A later progress note."), current), null);
  }
});

test("short useful findings and decisions survive mixed technical commentary", () => {
  for (const [input, expected] of [
    ["I found the cause. The microphone was muted.", "The microphone was muted."],
    [
      "I'll use the build skill. The preview is ready for review.",
      "The preview is ready for review.",
    ],
    [
      "Running npm test.\n```\nThe report is broken.\n```\nYour changes are saved.",
      "Your changes are saved.",
    ],
    [
      "The recording was silent during the count.\nError at src/app.js:54",
      "The recording was silent during the count.",
    ],
    [
      "Still working. I'm blocked because the account password was rejected.",
      "I'm blocked because the account password was rejected.",
    ],
    [
      "The build finished with 54 passing tests. The audio sounds clear.",
      "The audio sounds clear.",
    ],
    [
      "I'll quickly check the settings. I decided to keep the original audio.",
      "I decided to keep the original audio.",
    ],
    ["Your **recording** is safe. I saved a copy.", "Your recording is safe."],
    ["I fixed 3 broken links.", "I fixed 3 broken links."],
  ])
    assert.equal(spokenUpdate(input), expected, input);
});

test("technical text stays silent before paths, code and metadata can be flattened", () => {
  for (const input of [
    "I updated src/app.js and fixed the crash.",
    "I fixed `startCapture()`.",
    "The build finished with 54 passing tests.",
    "The callback is ready.",
    "The value of voiceEnabled is true.",
    "I'll use the build skill.",
    "Running npm test.",
    "I saved C:\\temp\\voice.log.",
    "The result is at https://example.com.",
    "The new URL is ready.",
    '::browser-complete{title="The voice is ready"}',
    "~~~js\nYour changes are saved.\n~~~",
    "    Your changes are saved.",
    "```\nYour changes are saved.",
    '{"outcome":"allow","message":"Your changes are saved."}',
    "<oai-mem-citation>\nI found the issue.\n</oai-mem-citation>",
    "The recording was " + "very ".repeat(60) + "quiet.",
  ]) {
    assert.equal(spokenUpdate(input), "", input);
    assert.equal(spokenUpdate(input, true), "", input);
  }
  for (const input of [
    "Still working.",
    "I'll check the files.",
    "What now?",
    "I'm reading more files.",
  ])
    assert.equal(spokenUpdate(input), "");
});

test("fresh public progress is distinct from openings, private messages and final answers", () => {
  const current = state();
  const send = (event) => codexAcknowledgment(event, current);
  send(user());
  const first = send(comment("The audio is working."));
  const update = comment("The recording is silent.");
  for (const override of [
    { phase: "analysis" },
    { role: "user" },
    { channel: "analysis" },
    { status: "in_progress" },
    { content: [{ type: "reasoning", text: "The recording is silent." }] },
    { type: "function_call_output" },
  ])
    assert.equal(send({ ...update, payload: { ...update.payload, ...override } }), null);
  assert.equal(send({ ...update, timestamp: "2026-10-20T00:00:00Z" }), null);
  assert.equal(send({ ...update, timestamp: "2999-01-01T00:00:00Z" }), null);
  assert.equal(send(comment("The audio is working!")), null);
  const second = send(update);
  assert.match(second.sourceEventId, /^progress:codex:/);
  assert.equal(second.responseType, "acknowledgment");
  assert.notEqual(first.sourceEventId, second.sourceEventId);
  assert.equal(send(update), null);
  assert.equal(
    send(comment("The recording is working again.")).text,
    "The recording is working again."
  );
  send({ type: "event_msg", payload: { type: "task_complete" } });
  assert.equal(send(comment("The preview is ready.")), null);
  send(user());
  assert.equal(send(comment("The preview is ready.")), null);
});

test("tool-first turns allow plain updates but a question reply, abort or fork cannot reopen speech", () => {
  const current = state();
  const send = (entry) => codexAcknowledgment(entry, current);
  send(user());
  send({ type: "response_item", payload: { type: "function_call" } });
  const update = send(comment("The first checks passed."));
  assert.match(update.sourceEventId, /^progress:codex:/);
  const answer = user("2026-10-23T23:02:00Z");
  answer.payload.message =
    "<send_user_message_question_reply>[]</send_user_message_question_reply>";
  send(answer);
  assert.equal(send(comment("The first checks passed.")), null);
  send({ type: "event_msg", payload: { type: "turn_aborted" } });
  assert.equal(send(comment("The draft is ready.")), null);
  for (const blocked of [
    state({ parent_thread_id: "other" }),
    state({ thread_source: "review" }),
    state({ source: "exec" }),
    { ...state(), copiedQuestionHistory: true },
  ]) {
    codexAcknowledgment(user(), blocked);
    assert.equal(codexAcknowledgment(comment("The draft is ready."), blocked), null);
  }
});

test("new lead news replaces only waiting automatic speech in its own conversation", () => {
  for (const kind of ["codex", "claude-code"]) {
    const session = new HandsFreeSession();
    const progress = (id, extra = {}) =>
      session.receive(kind, {
        text: "The preview is ready.",
        sessionId: "lead",
        responseType: "acknowledgment",
        sourceEventId: `progress:${kind}:${id}`,
        ...extra,
      });
    const opening = progress("open", { sourceEventId: `ack:${kind}:open` });
    session.ack(opening, "queued");
    const first = progress("one");
    assert.equal(session.canRead(opening), false);
    session.ack(first, "queued");
    const other = progress("other", { sessionId: "other" });
    const assistant = session.receive(kind, {
      text: "Helper done.",
      sessionId: "lead",
      speakerRole: "helper",
      helperSessionId: "child",
      speakerName: "Helper",
    });
    assert.equal(assistant.speakerRole, "helper");
    assert.equal(progress("one"), null);
    assert.equal(session.canRead(first), true);
    const second = progress("two");
    assert.equal(session.canRead(first), false);
    session.ack(second, "reading");
    const replay = session.replay(first.id);
    const waiting = progress("three");
    session.ack(waiting, "queued");
    const final = session.receive(kind, { text: "Finished.", sessionId: "lead" });
    assert.equal(session.canRead(waiting), false);
    for (const item of [other, assistant, second, replay, final])
      assert.equal(session.canRead(item), true);
  }
});

test("a question can replace pending progress even at the inbox limit", () => {
  const session = new HandsFreeSession({ maxActive: 1 });
  const progress = session.receive("codex", {
    text: "The preview is ready.",
    sessionId: "lead",
    responseType: "acknowledgment",
    sourceEventId: "progress:codex:one",
  });
  const question = session.receive("codex", {
    text: "Which version?",
    sessionId: "lead",
    responseType: "question",
  });
  assert.equal(question.responseType, "question");
  assert.equal(session.canRead(progress), false);
  assert.equal(session.canRead(question), true);
});

test("acknowledgments use the normal provider voice and deduplicate independently of finals", () => {
  for (const kind of ["codex", "claude-code"]) {
    const session = new HandsFreeSession();
    const ack = session.receive(kind, {
      text: "I'll check that.",
      sessionId: "lead",
      responseType: "acknowledgment",
      sourceEventId: `ack:${kind}:one`,
    });
    assert.equal(ack.responseType, "acknowledgment");
    session.ack(ack, "reading");
    assert.deepEqual(session.readingSpeaker(ack.text), { kind, speakerRole: "main" });
    assert.equal(session.receive(kind, { ...ack, text: ack.text }), null);
    const final = session.receive(kind, {
      text: "The check is complete.",
      sessionId: "lead",
      sourceEventId: `final:${kind}:one`,
    });
    assert.equal(final.responseType, "final");
  }
});

test("local acknowledgments never trigger remote completion delivery", () => {
  const session = new HandsFreeSession();
  const sent = [],
    observed = [];
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../../src/helpers/windowBroadcast.js"), "utf8"),
    {
      module,
      require: (name) =>
        name === "electron"
          ? {
              BrowserWindow: {
                getAllWindows: () => [
                  {
                    isDestroyed: () => false,
                    webContents: { send: (channel, item) => sent.push({ channel, item }) },
                  },
                ],
              },
            }
          : { handsFreeSession: session, RESPONSE_CHANNELS: { "codex-response-ready": "codex" } },
    }
  );
  const broadcast = module.exports.broadcastToWindows;
  module.exports.setCompletionNotificationObserver((kind, original) => {
    observed.push({ kind, original });
    return true;
  });
  const ack = {
    text: "I'll check it.",
    sessionId: "lead",
    responseType: "acknowledgment",
    sourceEventId: "ack:one",
  };
  broadcast("codex-response-ready", ack);
  broadcast("codex-response-ready", ack);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].item.remoteDelivery, undefined);
  assert.equal(observed.length, 0);
  broadcast("codex-response-ready", {
    text: "Finished.",
    sessionId: "lead",
    sourceEventId: "final:one",
  });
  assert.equal(observed.length, 1);
  assert.equal(sent[1].item.remoteDelivery, true);
});
