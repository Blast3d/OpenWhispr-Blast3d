const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");

// Exercise real response preparation without Electron, contact files, or audio.
const sourcePath = path.join(__dirname, "../../src/helpers/responseReadback.js");
const responseModule = { exports: {} };
vm.runInNewContext(
  fs.readFileSync(sourcePath, "utf8") +
    "\nmodule.exports.discordCaptureScript = DISCORD_CAPTURE_SCRIPT;",
  {
    module: responseModule,
    require(name) {
      if (name === "./debugLogger") return {};
      if (name === "./approvedContacts") return {};
      if (name.startsWith(".")) return require(path.resolve(path.dirname(sourcePath), name));
      return require(name);
    },
  }
);
const { truncateForSpeech } = responseModule.exports;

test(
  "Discord capture has no backspace regex and retains ordinary more/edit/forward message text",
  {
    skip: process.platform !== "win32",
  },
  () => {
    const script = responseModule.exports.discordCaptureScript;
    assert.equal(script.includes("\u0008"), false);
    const start = script.indexOf("  $body = ($parts[");
    const end = script.indexOf("  if ($body.Length", start);
    assert.ok(start > 0 && end > start);
    const bodies = [
      "Tell me more about the result.",
      "Please edit this paragraph.",
      "Forward the corrected text.",
    ];
    const encoded = Buffer.from(
      JSON.stringify(bodies.map((body) => `Author , ${body} , timestamp`))
    ).toString("base64");
    const command = `$rows = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')) | ConvertFrom-Json\n$result = @(foreach ($text in $rows) {\n$parts = $text -split ' , '\n${script.slice(start, end)}\n$body\n})\nConvertTo-Json -Compress -InputObject $result\n`;
    const result = require("node:child_process").spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", command],
      { encoding: "utf8", windowsHide: true }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout.replace(/^\uFEFF/, "").trim()), bodies);
  }
);

test("a long final answer keeps its last paragraph through preparation and the inbox", () => {
  const input =
    "The project has several parts that work together. ".repeat(100) +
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
  assert.match(
    prepared,
    /Readback limit reached\. The rest of this reply is available in the source app\.$/
  );
  const item = new HandsFreeSession().receive("codex", { text: prepared });
  assert.equal(item.text, prepared);
});

test("direct inbox ingress also announces an oversized reply instead of silently slicing it", () => {
  const item = new HandsFreeSession().receive("claude-code", {
    text: "Long direct response. ".repeat(1000),
  });
  assert.ok(item.text.length <= 12000);
  assert.match(
    item.text,
    /Readback limit reached\. The rest of this reply is available in the source app\.$/
  );
});

test("a reply exactly at the existing inbox bound remains complete", () => {
  const input = "word ".repeat(2399) + "done.";
  assert.equal(input.length, 12000);
  assert.equal(truncateForSpeech(input), input);
  assert.equal(new HandsFreeSession().receive("codex", { text: input }).text, input);
});
