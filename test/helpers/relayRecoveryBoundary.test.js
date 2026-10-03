const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { RelayTarget } = require("../../src/helpers/relayTarget");
const { ReadbackArchive } = require("../../src/helpers/readbackArchive");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");

for (const type of ["question", "final"]) {
  for (const acknowledged of [false, true]) {
    test(`${type}: archive succeeds and pending save fails; restart ${acknowledged ? "after acknowledgment" : "before history load"} does not duplicate`, async (t) => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ow-relay-boundary-"));
      const statePath = path.join(directory, "requests.json");
      const archivePath = path.join(directory, "archive");
      const mailbox = [
        { id: "request0001", seq: 1, from: "user", to: "relay", subject: "Request", body: "Test" },
      ];
      fs.writeFileSync(
        statePath,
        JSON.stringify({
          "voice-boundary": { messageIds: ["request0001"], after: 1, question: null },
        })
      );
      const session = new HandsFreeSession({ archive: new ReadbackArchive(archivePath) });
      const emitInto = (inbox) => (responseType, event) => {
        const item = inbox.receive("relay", {
          ...event,
          responseType,
          sessionId: event.requestId,
          sourceEventId: `${event.requestId}:${responseType}:${event.messageId}`,
        });
        if (acknowledged && item) inbox.ack(item, "read");
      };
      const target = new RelayTarget({ statePath, read: () => mailbox, emit: emitInto(session) });
      mailbox.push({
        id: "response0001",
        seq: 2,
        from: "relay",
        to: "user",
        subject: "Reply",
        body: "Cobalt",
        kind: type === "question" ? "question" : "reply",
        reply_to: "request0001",
      });
      target.save = () => {
        throw new Error("pending state write failed");
      };
      await assert.rejects(target.poll(), /pending state write failed/);
      assert.ok(target.pending["voice-boundary"], "failed consumed save rolls back in memory");
      assert.equal(session.items.length, 1);
      const restartedSession = new HandsFreeSession({ archive: new ReadbackArchive(archivePath) });
      const restarted = new RelayTarget({
        statePath,
        read: () => mailbox,
        emit: emitInto(restartedSession),
      });
      t.after(() => {
        clearInterval(target.timer);
        clearInterval(restarted.timer);
        fs.rmSync(directory, { recursive: true, force: true });
      });
      await restarted.poll();
      assert.equal(restartedSession.items.length, 0, "duplicate is not re-emitted");
      assert.equal(restartedSession.archive.count, acknowledged ? 0 : 1);
      restartedSession.loadSaved();
      assert.equal(restartedSession.items.length, acknowledged ? 0 : 1);
      const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (type === "final") assert.deepEqual(saved, {});
      else assert.equal(saved["voice-boundary"].question.armed, false);
    });
  }
}
