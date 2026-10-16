const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { main } = require("../../scripts/completion-notifications.cjs");

test("CLI retry posts the same ID once and reports refusal without replaying", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "completion-cli-"));
  const bridgeFile = path.join(directory, "bridge.json");
  fs.writeFileSync(bridgeFile, JSON.stringify({ port: 8200, token: "a".repeat(64) }));
  const previousPath = process.env.OPENWHISPR_CLI_BRIDGE_FILE;
  const previousFetch = global.fetch;
  const previousLog = console.log;
  const previousExit = process.exitCode;
  process.env.OPENWHISPR_CLI_BRIDGE_FILE = bridgeFile;
  console.log = () => {};
  t.after(() => {
    if (previousPath === undefined) delete process.env.OPENWHISPR_CLI_BRIDGE_FILE;
    else process.env.OPENWHISPR_CLI_BRIDGE_FILE = previousPath;
    global.fetch = previousFetch;
    console.log = previousLog;
    process.exitCode = previousExit;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      json: async () => ({ data: { accepted: false, reason: "call_retry_exhausted" } }),
    };
  };
  await main(["retry-call", "project:retry:final"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:8200/v1/completion-notifications/retry-call");
  assert.equal(calls[0].options.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].options.body), { id: "project:retry:final" });
  assert.equal(process.exitCode, 2);
});
