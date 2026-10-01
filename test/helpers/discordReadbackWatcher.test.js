const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getUnseenDiscordMessages,
  normalizeCapturedDiscordMessages,
  normalizeDiscordAuthor,
  normalizeDiscordReadbackAuthors,
} = require("../../src/helpers/responseReadback");

test("Discord readback author matching only accepts configured contact names", () => {
  assert.deepEqual(
    normalizeDiscordReadbackAuthors(["Preacher Streamin", "@preacher_streamin", "preacher streamin"]),
    ["preacher streamin", "preacher_streamin"]
  );
  assert.equal(normalizeDiscordAuthor(" @Preacher   Streamin "), "preacher streamin");
  assert.equal(normalizeDiscordAuthor(" @Alex Server Tag: TEAM "), "alex");
  assert.equal(normalizeDiscordAuthor("Alexis Server Tag: TEAM"), "alexis");
});

test("Discord readback accepts PowerShell capture field casing", () => {
  const captured = normalizeCapturedDiscordMessages([
    { Author: "Alex", Text: "Received.", Key: "reply-1", Y: 42 },
  ]);
  assert.deepEqual(getUnseenDiscordMessages(captured, new Set()), [
    { author: "Alex", text: "Received.", key: "reply-1", y: 42 },
  ]);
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
