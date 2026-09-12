const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");

// Exercise real response preparation without Electron, contact files, or audio.
const sourcePath = path.join(__dirname, "../../src/helpers/responseReadback.js");
const responseModule = { exports: {} };
vm.runInNewContext(fs.readFileSync(sourcePath, "utf8"), {
  module: responseModule,
  require(name) {
    if (name === "./debugLogger") return {};
    if (name === "./approvedContacts") return {};
    if (name.startsWith(".")) return require(path.resolve(path.dirname(sourcePath), name));
    return require(name);
  },
});
const { truncateForSpeech } = responseModule.exports;

test("a long final answer keeps its last paragraph through preparation and the inbox", () => {
  const input = "The project has several parts that work together. ".repeat(100) +
    "This is the final paragraph for Bob.";
  const prepared = truncateForSpeech(input);
  assert.ok(prepared.endsWith("This is the final paragraph for Bob."));
  assert.equal(prepared.length, input.length);
  const item = new HandsFreeSession().receive("codex", { text: prepared });
  assert.ok(item.text.endsWith("This is the final paragraph for Bob."));
  assert.equal(item.text.length, input.length);
});

test("oversized readback explicitly announces the missing remainder within the inbox bound", () => {
  const input = "An unusually large response contains more detail. ".repeat(500);
  const prepared = truncateForSpeech(input);
  assert.ok(prepared.length <= 12000);
  assert.match(prepared, /Readback limit reached\. The rest of this reply is available in the source app\.$/);
  const item = new HandsFreeSession().receive("codex", { text: prepared });
  assert.equal(item.text, prepared);
});

test("direct inbox ingress also announces an oversized reply instead of silently slicing it", () => {
  const item = new HandsFreeSession().receive("claude-code", {
    text: "Long direct response. ".repeat(1000),
  });
  assert.ok(item.text.length <= 12000);
  assert.match(item.text, /Readback limit reached\. The rest of this reply is available in the source app\.$/);
});

test("a reply exactly at the existing inbox bound remains complete", () => {
  const input = "word ".repeat(2399) + "done.";
  assert.equal(input.length, 12000);
  assert.equal(truncateForSpeech(input), input);
  assert.equal(new HandsFreeSession().receive("codex", { text: input }).text, input);
});
