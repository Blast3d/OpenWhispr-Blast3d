const assert = require("node:assert/strict");
const test = require("node:test");
const {
  helperSpeakerName,
  sanitizeHelperName,
  summarizeHelperReply,
  MAX_HELPER_SUMMARY_CHARS,
  MAX_HELPER_SUMMARY_WORDS,
} = require("../../src/helpers/helperReadbackSummary");

test("helper excerpts retain two whole sentences and their negations", () => {
  const result = summarizeHelperReply(
    "I did not reproduce a microphone failure. The application did cut the text short. More details follow.",
    "Kepler"
  );
  assert.equal(result,
    "Helper Kepler. I did not reproduce a microphone failure. The application did cut the text short."
  );
});

test("headings, fenced code, JSON, tables and memory markup are omitted", () => {
  const result = summarizeHelperReply([
    "# Review findings",
    "```javascript",
    'console.log("Do not speak this code.");',
    "```",
    '{"status":"Do not speak JSON."}',
    "| Field | Value |",
    "<div>Do not speak markup.</div>",
    "<oai-mem-citation>",
    "Private memory details.",
    "</oai-mem-citation>",
    "The duplicate came from a helper reply.",
    "The main reply was not duplicated.",
  ].join("\n"), "Hubble");
  assert.equal(result,
    "Helper Hubble. The duplicate came from a helper reply. The main reply was not duplicated."
  );
});

test("wrapped prose and bullet outcomes retain complete sentences without list numbering", () => {
  assert.equal(summarizeHelperReply([
    "Review findings",
    "--------------",
    "1. The final answer was",
    "not lost.",
    "- [x] The queued copy remained available.",
    "- Extra detail belongs in the written reply.",
  ].join("\n"), "Sagan"),
  "Helper Sagan. The final answer was not lost. The queued copy remained available.");
});

test("links and inline formatting retain labels while paths are not spelled aloud", () => {
  const result = summarizeHelperReply(
    "**The guard is fixed** in [the watcher](C:/private/code/watcher.js). The `retry` check still passes.",
    "Curie"
  );
  assert.equal(result,
    "Helper Curie. The guard is fixed in the watcher. The retry check still passes."
  );
  assert.doesNotMatch(result, /private|\[|\]|[`*]/);
});

test("a leading Markdown link, quotation or blockquote cannot hide a negative finding", () => {
  for (const prose of [
    "[The fix](file.js) is not ready.",
    '"The fix is not ready."',
    "> The fix is not ready.",
  ]) {
    assert.equal(summarizeHelperReply(`${prose}\nThe tests passed.`, "Echo"),
      "Helper Echo. The fix is not ready. The tests passed.");
  }
});

test("labeled cautions survive before later optimistic prose", () => {
  for (const caution of [
    "Status: not verified for live use.",
    "Risk: the fix is not ready.",
    "Risk remains significant.",
  ]) {
    const result = summarizeHelperReply(`${caution}\n\nAutomated checks passed.`, "Echo");
    assert.equal(result, `Helper Echo. ${caution} Automated checks passed.`);
  }
});

test("discarded metadata cautions cause fallback instead of selecting later optimistic prose", () => {
  for (const caution of [
    "Risk: high.",
    "Security level high. The fix is not ready.",
    "Safety level critical. Manual review is required.",
  ]) {
    const result = summarizeHelperReply(`${caution}\n\nAutomated checks passed.`, "Echo");
    assert.equal(result, "Helper Echo. The written reply has the details.");
    assert.doesNotMatch(result, /checks passed/);
  }
});

test("unfenced JSON fields and arrays stay excluded while ordinary quoted prose remains", () => {
  const result = summarizeHelperReply([
    "{",
    '"result": "Do not speak JSON.",',
    '"nested": ["Do not speak arrays."],',
    "}",
    '["Do not speak JSON array values."]',
    "[",
    '"Do not speak multiline JSON values.",',
    '"This value contains escaped brackets \\"[\\" and must remain silent."',
    "]",
    '"The fix is not ready."',
  ].join("\n"), "Echo");
  assert.equal(result, "Helper Echo. The fix is not ready.");
});

test("helper excerpts never cut an oversized first sentence into a misleading fragment", () => {
  const result = summarizeHelperReply(
    `${"The result requires more context and qualifications ".repeat(20)}and is not verified. A short conclusion follows.`,
    "Kepler"
  );
  assert.equal(result, "Helper Kepler. The written reply has the details.");
});

test("the second sentence is omitted whole when it exceeds either output budget", () => {
  const result = summarizeHelperReply(
    `The check failed. ${"Additional qualifications apply here ".repeat(20)}and need a review.`,
    "Kepler"
  );
  assert.equal(result, "Helper Kepler. The check failed.");
});

test("sentence segmentation preserves decimal values and does not read a trailing fragment", () => {
  assert.equal(summarizeHelperReply(
    "The measured delay was 1.25 seconds. The final check did not finish", "Kepler"
  ), "Helper Kepler. The measured delay was 1.25 seconds.");
});

test("short fallback replaces code-only, JSON-only, headings and unfinished prose", () => {
  for (const input of [
    "```js\nconsole.log('Done.');\n```",
    "~~~json\n{\"status\":\"complete\"}\n~~~",
    '{"result":"The check passed."}',
    "# Finished\n\n**Details**",
    "The check did not finish and the reason remains",
    "```js\nUnclosed code should not be spoken.",
    "",
    null,
  ]) {
    assert.equal(summarizeHelperReply(input, "Kepler"),
      "Helper Kepler. The written reply has the details.");
  }
});

test("greetings are skipped in favor of actual report prose", () => {
  assert.equal(summarizeHelperReply("Sure. Here is my report. The cause is confirmed.", "Kepler"),
    "Helper Kepler. The cause is confirmed.");
});

test("helper names are bounded and do not expose paths, URLs or markup", () => {
  assert.equal(sanitizeHelperName("  Jean-Luc  "), "Jean-Luc");
  assert.equal(sanitizeHelperName("José"), "José");
  assert.equal(sanitizeHelperName("x".repeat(100)), "x".repeat(80));
  assert.equal(sanitizeHelperName("Kepler\n\u0000"), "Kepler");
  for (const name of ["C:\\private\\helper", "https://example.test", "<helper>", "@@@", "---", null]) {
    assert.equal(sanitizeHelperName(name), "Helper");
  }
});

test("combined prefix and excerpt always fit both word and character budgets", () => {
  const names = ["Kepler", "x".repeat(80), "a ".repeat(40)];
  const reports = [
    "The check passed. No files were changed.",
    `${"short ".repeat(59)}sentence.`,
    `${"x".repeat(449)}.`,
    "No fitting sentence",
  ];
  for (const name of names) {
    for (const report of reports) {
      const result = summarizeHelperReply(report, name);
      assert.ok(result.length <= MAX_HELPER_SUMMARY_CHARS, result);
      assert.ok(result.split(/\s+/).length <= MAX_HELPER_SUMMARY_WORDS, result);
      assert.ok(result.endsWith("."));
    }
  }
});

test("summary scanning is bounded even when useful prose appears far beyond the input budget", () => {
  const result = summarizeHelperReply(`${"# Heading\n".repeat(2000)}A late result passed.`, "Kepler");
  assert.equal(result, "Helper Kepler. The written reply has the details.");
});

test("subagent and worker names come from the task, never from a path, link or file", () => {
  assert.equal(helperSpeakerName({ description: "Brain subsystem code audit" }), "Brain subsystem code audit");
  assert.equal(helperSpeakerName({ description: "Gemini worker", agentType: "orchestrator-worker" }), "Gemini worker");
  assert.equal(
    helperSpeakerName({ description: "Review the rollout and the release notes for gaps", agentType: "Plan" }),
    "Review the rollout and the release"
  );
  for (const description of [
    "Inspect /Users/jacob/.ssh/id_rsa for leaked keys",
    "Read C:\\Users\\jacob\\notes",
    "Open notes\\private\\plan",
    "Fetch https://example.test/report",
    "Reply to jacob@example.com",
    "Review worker_readback.py",
    "See www.example.test",
  ]) {
    assert.equal(helperSpeakerName({ description, agentType: "general-purpose" }), "General", description);
  }
  assert.equal(helperSpeakerName({ description: "", agentType: "Explore" }), "Explore");
  assert.equal(helperSpeakerName({ agentType: "security-reviewer" }), "security reviewer");
  assert.equal(helperSpeakerName({}), "Helper");
});
