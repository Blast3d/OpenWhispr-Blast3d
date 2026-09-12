const test = require("node:test");
const assert = require("node:assert/strict");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");

function reply(number, sessionId = "sample") {
  const id = `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  return {
    id,
    archiveKey: `${String(number).padStart(13, "0")}-${id}.json`,
    attempt: 1,
    kind: "codex",
    text: `Saved reply ${number}`,
    sessionId,
    conversationId: JSON.stringify(["codex", sessionId]),
    project: "Sample project",
    receivedAt: number,
    status: "pending",
  };
}

function page(items = [], damagedCount = 0, nextCursor = null) {
  return {
    items,
    damagedCount,
    nextCursor,
    inspected: items.length + damagedCount,
    hasMore: nextCursor !== null,
  };
}

function archiveWith(read, count = 500) {
  const calls = [];
  const removed = [];
  return {
    count,
    calls,
    removed,
    loadPage(limit, excluded, cursor) {
      calls.push({ limit, excluded: new Set(excluded), cursor });
      return structuredClone(read(limit, excluded, cursor));
    },
    load() {
      throw new Error("The paged adapter must be used when available.");
    },
    remove(key) {
      removed.push(key);
      this.count--;
    },
  };
}

test("explicit loading progresses past a damaged-only page without speaking or deleting", () => {
  const cursor = reply(200).archiveKey;
  const durable = reply(202);
  const archive = archiveWith((_limit, _excluded, after) =>
    after === null ? page([], 200, cursor) : page([durable], 1)
  );
  const session = new HandsFreeSession({ archive });
  const dispatched = [];
  session.on("dispatch", (item) => dispatched.push(item));
  session.archiveError = "An earlier reply could not be saved.";

  session.loadSaved();
  let state = session.snapshot();
  assert.equal(state.items.length, 0);
  assert.equal(state.archive.hasMore, true);
  assert.match(state.archive.warning, /^200 saved replies could not be opened/);
  assert.match(state.archive.warning, /Continue loading/);
  assert.equal(state.archive.error, "An earlier reply could not be saved.");
  assert.equal("cursor" in state.archive, false);

  session.loadSaved();
  state = session.snapshot();
  assert.equal(archive.calls[1].cursor, cursor);
  assert.equal(state.items[0].text, durable.text);
  assert.equal(state.items[0].status, "pending");
  assert.equal(state.archive.hasMore, false);
  assert.match(state.archive.warning, /^201 saved replies could not be opened/);
  assert.doesNotMatch(state.archive.warning, /Continue loading/);
  assert.deepEqual(dispatched, []);
  assert.deepEqual(archive.removed, []);
  assert.equal(durable.attempt, 1, "loading changes only the returned live copy");

  const replayed = session.replay(durable.id);
  assert.equal(dispatched.length, 1, "speech dispatch still needs explicit Replay");
  session.ack(replayed, "error");
  assert.deepEqual(archive.removed, [], "failed speech retains the durable copy");
  const retried = session.replay(durable.id);
  session.ack(retried, "read");
  assert.deepEqual(archive.removed, [durable.archiveKey]);
});

test("a new scan excludes loaded copies so repeated explicit loading does not duplicate them", () => {
  const durable = reply(1);
  const archive = archiveWith((_limit, excluded) =>
    page(excluded.has(durable.archiveKey) ? [] : [durable])
  );
  const session = new HandsFreeSession({ archive });
  session.loadSaved();
  session.loadSaved();
  assert.equal(archive.calls[1].cursor, null);
  assert.equal(archive.calls[1].excluded.has(durable.archiveKey), true);
  assert.equal(session.items.length, 1);
  assert.deepEqual(archive.removed, []);
});

test("preserveSaved lifecycle reset starts recovery from the beginning and keeps durable files", () => {
  const durable = reply(1);
  const cursor = reply(2).archiveKey;
  const archive = archiveWith((_limit, _excluded, after) => {
    assert.equal(after, null, "the restored renderer starts at the first page");
    return page([durable], 1, cursor);
  });
  const session = new HandsFreeSession({ archive });
  session.loadSaved();
  session.stop({ preserveSaved: true });
  assert.equal(session.items.length, 0);
  assert.equal(session.snapshot().archive.hasMore, false);
  assert.equal(session.snapshot().archive.warning, "");
  assert.deepEqual(archive.removed, []);
  session.loadSaved();
  assert.equal(session.items[0].id, durable.id);
  assert.equal(archive.calls[1].excluded.size, 0);
  assert.match(session.snapshot().archive.warning, /^1 saved reply could not be opened/);
  assert.deepEqual(archive.removed, []);
});

test("directory failure preserves progress and current replies for a later explicit retry", () => {
  const durable = reply(1);
  const cursor = reply(2).archiveKey;
  let unavailable = true;
  const archive = archiveWith((_limit, _excluded, after) => {
    if (after === null) return page([durable], 1, cursor);
    if (unavailable) throw new Error("Saved replies are unavailable.");
    return page([reply(3)]);
  });
  const session = new HandsFreeSession({ archive });
  session.loadSaved();
  const before = session.snapshot();
  assert.throws(() => session.loadSaved(), /Saved replies are unavailable/);
  assert.deepEqual(session.snapshot(), before);
  unavailable = false;
  session.loadSaved();
  assert.equal(archive.calls[2].cursor, cursor);
  assert.deepEqual(
    session.items.map((item) => item.text),
    [durable.text, "Saved reply 3"]
  );
  assert.match(session.snapshot().archive.warning, /^1 saved reply could not be opened/);
  assert.deepEqual(archive.removed, []);
});

test("explicit pages fit the remaining active capacity and a full inbox does not read storage", () => {
  const archive = archiveWith((limit) => {
    assert.equal(limit, 2);
    return page([reply(2), reply(3)]);
  });
  const session = new HandsFreeSession({ maxActive: 3, archive });
  session.receive("codex", { text: "Live reply", sessionId: "live" });
  session.loadSaved();
  assert.equal(session.items.filter((item) => item.status === "pending").length, 3);
  assert.throws(() => session.loadSaved(), /Read or skip pending replies/);
  assert.equal(archive.calls.length, 1);

  const roomyArchive = archiveWith((limit) => {
    assert.equal(limit, 50, "large inboxes still request at most 50 healthy replies");
    return page();
  });
  new HandsFreeSession({ maxActive: 500, archive: roomyArchive }).loadSaved();
});

test("a completed clean rescan clears recovered-entry warnings without hiding storage errors", () => {
  let damaged = true;
  const archive = archiveWith(() => page([], damaged ? 1 : 0));
  const session = new HandsFreeSession({ archive });
  session.archiveError = "A completed reply could not be removed.";
  session.loadSaved();
  assert.match(session.snapshot().archive.warning, /No saved files were changed/);
  damaged = false;
  session.loadSaved();
  assert.equal(session.snapshot().archive.warning, "");
  assert.equal(session.snapshot().archive.error, "A completed reply could not be removed.");
});

test("existing load-only adapters retain explicit loading and acknowledgement behavior", () => {
  const durable = reply(1);
  const removed = [];
  const archive = {
    count: 1,
    load(limit, excluded) {
      assert.equal(limit, 50);
      return excluded.has(durable.archiveKey) ? [] : [structuredClone(durable)];
    },
    remove(key) {
      removed.push(key);
    },
  };
  const session = new HandsFreeSession({ archive });
  session.on("dispatch", () => assert.fail("Loading must never dispatch speech"));
  session.loadSaved();
  assert.equal(session.snapshot().archive.hasMore, false);
  assert.equal(session.snapshot().archive.warning, "");
  assert.equal(session.items[0].status, "pending");
  assert.deepEqual(removed, []);
  session.skip(durable.id);
  assert.deepEqual(removed, [durable.archiveKey]);
});

test("loading another conversation does not change selection or grant automatic read permission", () => {
  const durable = reply(1, "other");
  const archive = archiveWith(() => page([durable]));
  const session = new HandsFreeSession({ archive });
  const selected = session.receive("codex", { text: "Selected reply", sessionId: "selected" });
  session.selectConversation(selected.conversationId);
  session.on("dispatch", () => assert.fail("Loading must never dispatch speech"));
  session.loadSaved();
  const loaded = session.items.find((item) => item.id === durable.id);
  assert.equal(session.selectedConversation, selected.conversationId);
  assert.equal(session.canRead(loaded), false);
  assert.throws(() => session.replay(loaded.id), /Select this conversation/);
  assert.deepEqual(archive.removed, []);
});
