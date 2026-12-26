const assert = require("node:assert/strict");
const test = require("node:test");
const { isDeepStrictEqual } = require("node:util");
const { voiceCommandSections } = require("../../src/helpers/voiceCommandCatalog.js");
const {
  resolveSpokenTranscriptCommand: parse,
  shouldStopForSpokenPreviewCommand: stops,
} = require("../../src/helpers/spokenCommands.js");

const settings = { spokenCommandPrefixRequired: true };
const homophones = { to: "two", two: "to", on: "in", readback: "reed back", codex: "codec" };
// These aliases are checked against the actual target in voiceCommandEndpoints.test.js.
function identity({ commandText, ...rest }) {
  if (rest.type !== "autoSubmit") return rest;
  return {
    ...rest,
    commandText: commandText
      .replace(/^switch to code$/, "switch to codex")
      .replace(/^switch to (claud code|claude)$/, "switch to claude code")
      .replace(/^switch to note pad$/, "switch to notepad")
      .replace(/^switch to cursors$/, "switch to cursor"),
  };
}

// Single changes only. Keep the wake word and avoid changing user payloads.
function variants(phrase) {
  const words = phrase.toLowerCase().replace(/[,?]/g, "").split(" ");
  const cases = new Set();
  const edit = (i, count, ...values) => {
    cases.add(words.toSpliced(i, count, ...values).join(" "));
  };
  edit(1, 0, "uh");
  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    const mid = Math.floor(word.length / 2);
    if (i > 1) {
      edit(i - 1, 2, words[i - 1] + word);
      edit(i - 1, 2, word, words[i - 1]);
    }
    if (words.length > 2) edit(i, 1);
    edit(i, 0, word);
    if (homophones[word]) edit(i, 1, homophones[word]);
    if (word.length < 3) continue;
    edit(i, 1, word.slice(0, -1));
    edit(i, 1, word + "s");
    edit(i, 1, word.slice(0, mid) + word.slice(mid + 1));
    edit(i, 1, word.slice(0, mid) + " " + word.slice(mid));
    edit(i, 1, word.slice(0, mid - 1) + word[mid] + word[mid - 1] + word.slice(mid + 1));
  }
  cases.delete(words.join(" "));
  return cases;
}

test("close variants of fixed controls either match a valid command or hold for retry", (t) => {
  const errors = [];
  let count = 0;
  let hints = 0;
  let tested = 0;
  const fixed = voiceCommandSections(null).flatMap(([, , rows]) =>
    rows.filter(([, , stem]) => !stem).map(([phrase]) => phrase)
  );
  // A dropped word can leave a different, complete command. "Switch to code"
  // is deliberately Codex even if a recognizer dropped "Claude".
  const exact = new Map(
    fixed.map((phrase) => [phrase.toLowerCase().replace(/[,?]/g, ""), parse(phrase, settings)])
  );
  exact.set("clanker switch to code", exact.get("clanker switch to codex"));
  let neighbors = 0;
  for (const phrase of fixed) {
    const original = parse(phrase, settings);
    const cases = variants(phrase);
    assert.ok(cases.size, phrase);
    tested++;
    for (const text of cases) {
      const result = parse(text, settings);
      count++;
      if (exact.has(text)) {
        neighbors++;
        assert.deepEqual(identity(result), identity(exact.get(text)), text);
        continue;
      }
      if (result?.suggestion) hints++;
      if (result?.type === "unrecognizedCommand" || result?.type === "incompleteCommand") {
        assert.ok(!stops(result) && !result.body && !result.contactMessage, text);
        continue;
      }
      if (!result || !isDeepStrictEqual(identity(result), identity(original))) {
        errors.push([text, result?.type, result?.commandText, result?.body]);
      }
    }
  }
  t.diagnostic(
    count +
      " variants of " +
      tested +
      " fixed commands, " +
      hints +
      " retry hints, " +
      neighbors +
      " exact matches"
  );
  assert.deepEqual(errors, []);
});

test("short pause and resume previews wait for Spotify, with dictation controls still available", () => {
  for (const verb of ["pause", "resume"]) {
    const text = "Clanker. " + verb;
    const control = parse(text, settings);
    assert.equal(control.type, verb === "pause" ? "pause" : "unpause");
    assert.equal(stops(control), false);
    assert.equal(stops(parse(text + " dictation", settings)), true);
    const music = parse(text + " Spotify.", settings);
    assert.equal(music.type, "spotify");
    assert.equal(stops(music), false);
    assert.equal(parse(verb + " Spotify", settings), null);
  }
});

test("a name can still be selected explicitly even when it sounds like a control", () => {
  assert.equal(stops(parse("Clanker switch to note", settings)), false);
  assert.equal(stops(parse("Clanker switch to note pad", settings)), true);
  for (const alias of ["start", "open", "cody", "spotify", "memory", "tasks", "go"]) {
    const contact = parse("Clanker message " + alias + " hello there", settings);
    assert.equal(contact.commandText, "message " + alias);
    assert.equal(contact.body, "hello there");
    assert.equal(contact.contactMessage, true);
  }
  assert.equal(parse("Clanker switch to AJ", settings).commandText, "switch to aj");
});
