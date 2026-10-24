const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const { codexAcknowledgment } = require("../../src/helpers/acknowledgmentReadback");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");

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

test("machine output and long opening sentences never turn later progress into speech", () => {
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
