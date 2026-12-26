const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseDesktopPlan: parse,
  isBlockedControl,
  matchDesktopControl: match,
} = require("../../src/helpers/desktopGrammar");

test("plan grammar accepts deliberate punctuation, polite commands and up to four steps", () => {
  assert.deepEqual(
    parse(
      "Please, press Options button, and then click General. Then scroll up then focus Search, please."
    ),
    [
      { verb: "click", target: "Options" },
      { verb: "click", target: "General" },
      { verb: "scrollUp" },
      { verb: "focus", target: "Search" },
    ]
  );
  assert.deepEqual(parse("point two Options"), [{ verb: "point", target: "Options" }]);
  assert.deepEqual(parse("click number twenty-one"), [{ verb: "click", target: "21" }]);
  assert.deepEqual(parse("click number two"), [{ verb: "click", target: "2" }]);
  assert.deepEqual(parse("click +."), [{ verb: "click", target: "+" }]);
  assert.deepEqual(parse("click -"), [{ verb: "click", target: "-" }]);
});

test("type preserves literal punctuation, case, whitespace and command words as data", () => {
  for (const text of [
    "First, then Second! (100% +5/-2)",
    "please",
    "Do not delete, please; send later!",
    "Hi   Sam",
    "https://example.com/into/docs?a=1&b=2",
  ]) {
    assert.deepEqual(parse("type " + text + " into Search."), [
      { verb: "type", text, target: "Search" },
    ]);
  }
});

test("no partial plan can survive malformed, ambiguous, excessive, or corrected speech", () => {
  for (const body of [
    null,
    undefined,
    42,
    "",
    "show",
    "hide",
    "stop now",
    "click",
    "scroll up 2",
    "double click Options",
    "click the button",
    "click Options, click General",
    "click Options and click General",
    "click Options. Click General",
    "click Options then",
    "click Options then then click General",
    "click Options then hide controls",
    "stop then click Options",
    "click Options then click number two",
    "click Options then click Delete",
    "click Options no actually General",
    "click Options wait",
    "press ctrl + s",
    "press enter",
    "press ctrl shift p",
    "click number zero",
    "click number 02",
    "click number -2",
    "click number 1.5",
    "click number 101",
    "type a into b into Search",
    "type into Search",
    "type Hello into Search then click General",
    "type multi\nline into Search",
    "click " + "a".repeat(81),
    "type " + "b".repeat(201) + " into Search",
    "scroll up then ".repeat(4) + "scroll up",
  ]) {
    assert.equal(parse(body), null, String(body));
  }
});

test("risky control labels are blocked after accelerator, separator and camel-case normalization", () => {
  for (const label of [
    "Send",
    "Run",
    "Install",
    "Approve",
    "&Send...",
    "D_elete",
    "S&ubmit Order",
    "auto_delete",
    "QuickSend",
    "run-script",
    "Send/Receive",
    "Check Out",
    "Place Order",
    "Shut Down",
    "Terminal",
    "s\u200Bend",
    "Options\n",
    "",
    "   ",
    null,
    undefined,
    "Ｐａｙ",
  ]) {
    assert.ok(isBlockedControl(label), String(label));
  }
  for (const label of [
    "Search",
    "General",
    "Sender",
    "Delivery Options",
    "Display",
    "Runtime",
    "Runway",
  ])
    assert.ok(!isBlockedControl(label), label);
  for (const label of [
    "Send",
    "Delete button",
    "Publish Changes",
    "Purchase Now",
    "Submit Order",
    "Run Script",
    "Install Update",
    "Approve Request",
  ]) {
    assert.equal(parse("click " + label), null, label);
  }
});

test("match normalized full labels only, reject label and badge collisions", () => {
  const controls = ["&Edit…", "C++", "C--", "_Edit...", "1", "R&&D"].map((label, i) => ({
    id: String(i),
    label,
    role: "Button",
  }));
  assert.deepEqual(match("Edit", controls), { ok: false, error: "ambiguous" });
  assert.deepEqual(match("1", controls), { ok: false, error: "ambiguous" });
  assert.deepEqual(match("C", controls), { ok: false, error: "missing" });
  assert.equal(match("C++", controls).control, controls[1]);
  assert.equal(match("C--", controls).control, controls[2]);
  assert.equal(match("R&&D", controls).control, controls[5]);
  assert.equal(match("number three", controls).control, controls[2]);
});
