const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getUnseenDiscordMessages,
  normalizeDiscordAuthor,
  normalizeDiscordReadbackAuthors,
} = require("../../src/helpers/responseReadback");

test("Discord readback author matching only accepts configured contact names", () => {
  assert.deepEqual(
    normalizeDiscordReadbackAuthors(["Preacher Streamin", "@preacher_streamin", "preacher streamin"]),
    ["preacher streamin", "preacher_streamin"]
  );
  assert.equal(normalizeDiscordAuthor(" @Preacher   Streamin "), "preacher streamin");
});

test("Discord readback only emits messages it has not already seen", () => {
  const seen = new Set(["earlier-message"]);
  const messages = [
    { key: "earlier-message", author: "Preacher", text: "Earlier." },
    { key: "new-message", author: "Preacher", text: "New." },
    { author: "Preacher", text: "Ignored because it has no key." },
  ];

  assert.deepEqual(getUnseenDiscordMessages(messages, seen), [messages[1]]);
});
