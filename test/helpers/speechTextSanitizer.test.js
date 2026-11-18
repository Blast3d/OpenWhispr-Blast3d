const test = require("node:test");
const assert = require("node:assert/strict");

const { toSpokenText, humanizeHandle } = require("../../src/helpers/speechTextSanitizer");

const ESC = String.fromCharCode(27);

test("leaves a plain spoken confirmation alone", () => {
  assert.equal(toSpokenText("Docked."), "Docked.");
  assert.equal(toSpokenText("Sent."), "Sent.");
  assert.equal(toSpokenText("Listening resumed."), "Listening resumed.");
});

test("drops curly double quotes the same way as straight ones", () => {
  assert.equal(toSpokenText("He said “hello” and left."), "He said hello and left.");
  assert.equal(toSpokenText('He said "hello" and left.'), "He said hello and left.");
});

test("returns empty for blank input", () => {
  assert.equal(toSpokenText(""), "");
  assert.equal(toSpokenText("   \n\t "), "");
  assert.equal(toSpokenText(null), "");
  assert.equal(toSpokenText(undefined), "");
});

test("removes memory citation metadata while preserving the complete spoken answer", () => {
  const input =
    "Here is the answer.\n<oai-mem-citation>\n" +
    "<citation_entries>notes.md:1-4|note=[lookup]</citation_entries>\n" +
    "<rollout_ids>internal-reference</rollout_ids>\n</oai-mem-citation>\n" +
    "Here is the final sentence.";
  assert.equal(toSpokenText(input), "Here is the answer. Here is the final sentence.");
});

test("an unfinished memory citation trailer is not spoken", () => {
  assert.equal(
    toSpokenText("The answer is complete.\n<oai-mem-citation>\n<citation_entries>private metadata"),
    "The answer is complete."
  );
});

test("mentioning a memory citation tag inline does not hide the rest of the answer", () => {
  const input =
    "The literal tag <oai-mem-citation> starts a metadata block. " +
    "This final sentence is useful explanation.";
  assert.ok(toSpokenText(input).endsWith("This final sentence is useful explanation."));
});

test("drops markdown emphasis, headings, and bullet markers", () => {
  const input = [
    "## Summary",
    "",
    "- **Fixed** the `speakText` path",
    "- Added _tests_ for it",
  ].join("\n");

  assert.equal(toSpokenText(input), "Summary. Fixed the speakText path. Added tests for it");
});

test("strips leaked PowerShell escape artifacts that SAPI reads as grave", () => {
  const input = "First line`r`nSecond line`r`nThird line";
  assert.equal(toSpokenText(input), "First line. Second line. Third line");
});

test("strips leaked backslash escape artifacts", () => {
  assert.equal(toSpokenText("First\\nSecond"), "First. Second");
  assert.equal(toSpokenText("Col A\\tCol B"), "Col A Col B");
});

test("strips ANSI escape sequences from terminal-flavored output", () => {
  const input = ESC + "[32mBuild passed" + ESC + "[0m";
  assert.equal(toSpokenText(input), "Build passed");
});

test("reads a file path as its last segment only", () => {
  assert.equal(
    toSpokenText("Updated src/helpers/clipboard.js today"),
    "Updated clipboard.js today"
  );
  assert.equal(toSpokenText("See C:\\Users\\jacob\\openwhispr\\main.js"), "See main.js");
});

test("keeps prose that merely contains a slash", () => {
  assert.equal(toSpokenText("Use and/or here"), "Use and/or here");
  assert.equal(toSpokenText("Runs 24/7 fine"), "Runs 24/7 fine");
});

test("drops repeated risk-level and status metadata lines", () => {
  const input = [
    "Found one problem.",
    "Risk: low",
    "Severity: medium",
    "Confidence: high",
    "The handler never releases the mic.",
  ].join("\n");

  assert.equal(toSpokenText(input), "Found one problem. The handler never releases the mic.");
});

test("unwraps fenced code blocks and sanitizes their contents", () => {
  const input = [
    "Try this:",
    "```js",
    "const x = 1;",
    "console.log(x);",
    "```",
    "That should work.",
  ].join("\n");

  assert.equal(toSpokenText(input), "Try this: const x = 1;. console.log(x);. That should work.");
});

test("sanitizes back-to-back code block contents", () => {
  const input = ["```js", "a();", "```", "```js", "b();", "```"].join("\n");

  assert.equal(toSpokenText(input), "a();. b()");
});

test("keeps link text and drops the destination", () => {
  assert.equal(
    toSpokenText("See [the docs](https://example.com/a/b) for more"),
    "See the docs for more"
  );
  assert.equal(toSpokenText("Open https://example.com/very/long/path now"), "Open link now");
});

test("drops horizontal rules and punctuation-only lines", () => {
  const input = ["Before", "---", "***", "...", "After"].join("\n");
  assert.equal(toSpokenText(input), "Before. After");
});

test("flattens a markdown table into spoken clauses", () => {
  const input = ["| Platform | Status |", "| --- | --- |", "| Windows | ready |"].join("\n");

  assert.equal(toSpokenText(input), "Platform, Status. Windows, ready");
});

test("turns dashes into pauses instead of spoken hyphens", () => {
  assert.equal(toSpokenText("It works - mostly - on Windows"), "It works, mostly, on Windows");
  assert.equal(
    toSpokenText("It works \u2014 mostly \u2014 on Windows"),
    "It works, mostly, on Windows"
  );
});

test("speaks hyphenated words as normal words", () => {
  assert.equal(
    toSpokenText("The always listening push to talk path"),
    "The always listening push to talk path"
  );
});

test("keeps numbered steps numbered", () => {
  const input = ["1. Open settings", "2. Enable readback"].join("\n");
  assert.equal(toSpokenText(input), "1. Open settings. 2. Enable readback");
});

test("drops emoji", () => {
  assert.equal(toSpokenText("Done \u2705 shipped \u{1F680}"), "Done shipped");
});

test("strips task-list checkboxes but keeps the item text", () => {
  const input = ["- [x] Wire the hook", "- [ ] Add the toggle"].join("\n");
  assert.equal(toSpokenText(input), "Wire the hook. Add the toggle");
});

test("is idempotent", () => {
  const input = [
    "## Result",
    "- Fixed `src/helpers/speechFeedback.js` \u2014 **done**",
    "```js",
    "run();",
    "```",
  ].join("\n");

  const once = toSpokenText(input);
  assert.equal(toSpokenText(once), once);
});

test("does not eat the first letter of inline code starting with n or r", () => {
  // Regression: a lone `n escape pattern also matched the opening backtick of
  // `npm test`, which read aloud as "pm test".
  assert.equal(toSpokenText("Run `npm test` now"), "Run npm test now");
  assert.equal(
    toSpokenText("Call `normalizeSpeechText()` first"),
    "Call normalizeSpeechText() first"
  );
  assert.equal(toSpokenText("See `refresh()` there"), "See refresh() there");
});

test("expands lone escapes only in text with no real line breaks", () => {
  const BACKSLASH = String.fromCharCode(92);
  // A flattened blob: the only "line break" it has is a leaked escape.
  assert.equal(toSpokenText("Alpha" + BACKSLASH + "nBeta"), "Alpha. Beta");
  // Real newlines present, so a backslash sequence is likelier a path.
  const path = "C:" + BACKSLASH + "notes" + BACKSLASH + "readme.md";
  assert.equal(toSpokenText("Header\n" + path), "Header. readme.md");
});

test("separates snake_case instead of deleting the underscores", () => {
  // Deleting produced "mannythedev", which is worse aloud than either form.
  assert.equal(toSpokenText("manny_the_dev shipped it"), "manny the dev shipped it");
  assert.equal(toSpokenText("Big-Rig_Manny is here"), "Big Rig Manny is here");
});

test("drops leading dashes from CLI flags", () => {
  assert.equal(toSpokenText("use --force here"), "use force here");
  assert.equal(toSpokenText("pass -v to it"), "pass v to it");
  assert.equal(toSpokenText("run npm run dev -- --port 5183"), "run npm run dev port 5183");
});

test("keeps numeric slashes and dots that carry meaning", () => {
  assert.equal(toSpokenText("it is 50/50 today"), "it is 50/50 today");
  assert.equal(toSpokenText("shipped in v1.8.3"), "shipped in v1.8.3");
  assert.equal(toSpokenText("at 10:30 sharp"), "at 10:30 sharp");
});

test("speaks proposal separators as normal words", () => {
  assert.equal(
    toSpokenText("legal/title commitment wording and price-range rules"),
    "legal or title commitment wording and price range rules"
  );
  assert.equal(
    toSpokenText('```text\n"AI suggested it" is weak. legal/title and price-range rules.\n```'),
    "AI suggested it is weak. legal or title and price range rules."
  );
});

test("humanizeHandle says a chat handle the way a person would", () => {
  assert.equal(humanizeHandle("manny_the_dev"), "manny the dev");
  assert.equal(humanizeHandle("@big_rig-manny#1234"), "big rig manny");
  assert.equal(humanizeHandle("manny.dev.2"), "manny dev 2");
  assert.equal(humanizeHandle("manny"), "manny");
});

test("humanizeHandle falls back rather than returning nothing", () => {
  assert.equal(humanizeHandle("#1234"), "#1234");
  assert.equal(humanizeHandle(""), "");
  assert.equal(humanizeHandle(null), "");
});

test("drops gamma and yen artifacts when they are punctuation chatter", () => {
  assert.equal(toSpokenText("Risk level: low\ngamma - fixed the readback"), "fixed the readback");
  assert.equal(toSpokenText("Manny yen - ready"), "Manny, ready");
  assert.equal(toSpokenText("gamma dot yen fixed the readback"), "fixed the readback");
  assert.equal(toSpokenText("Manny gamma dot yen ready"), "Manny ready");
  assert.equal(toSpokenText("Gamma rays are real"), "Gamma rays are real");
});
test("drops security level metadata without requiring punctuation", () => {
  assert.equal(
    toSpokenText("Security level low this is just metadata\nThe actual answer is ready."),
    "The actual answer is ready."
  );
  assert.equal(toSpokenText("Risk level low\nFeedback: keep going"), "Feedback: keep going");
  assert.equal(
    toSpokenText("- `risk_level`: low\nThe actual answer is ready."),
    "The actual answer is ready."
  );
});

test("keeps sentences that only begin with a metadata keyword", () => {
  assert.equal(
    toSpokenText("Status of the deploy is healthy."),
    "Status of the deploy is healthy."
  );
  assert.equal(
    toSpokenText("Security review passed with no findings."),
    "Security review passed with no findings."
  );
  assert.equal(
    toSpokenText("Risk is low because the change is isolated."),
    "Risk is low because the change is isolated."
  );
  assert.equal(
    toSpokenText("Impact: the readback now works after a restart."),
    "Impact: the readback now works after a restart."
  );
  assert.equal(
    toSpokenText("Confidence is high that this fixes the bug."),
    "Confidence is high that this fixes the bug."
  );
  assert.equal(
    toSpokenText("Priority one is the microphone fix."),
    "Priority one is the microphone fix."
  );
  assert.equal(toSpokenText("Effort was about an hour."), "Effort was about an hour.");
  assert.equal(toSpokenText("Status: all 6,046 tests pass."), "Status: all 6,046 tests pass.");
  assert.equal(toSpokenText("Status: OK, everything passed."), "Status: OK, everything passed.");
  assert.equal(
    toSpokenText("Priority 1 is the microphone fix."),
    "Priority 1 is the microphone fix."
  );
});

test("drops labelled metadata values including numbers and end-of-line ok", () => {
  assert.equal(toSpokenText("Confidence: 0.8"), "");
  assert.equal(toSpokenText("Priority: 2/5"), "");
  assert.equal(toSpokenText("Status: ok"), "");
});

test("drops spoken punctuation artifacts when they are standalone chatter", () => {
  assert.equal(toSpokenText("colon period gamma yen exclamation"), "");
  assert.equal(toSpokenText("Docked period"), "Docked");
  assert.equal(toSpokenText("Use a period when writing prose"), "Use a period when writing prose");
});
