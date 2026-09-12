const test = require("node:test");
const assert = require("node:assert/strict");
const { Writable } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createRecordingOutput, formatRecordingLine } = require("../../scripts/recording-output");
const { runRecordingCommand } = require("../../scripts/run-recording-dev");

async function filterChunks(chunks) {
  const filter = createRecordingOutput();
  let output = "";
  filter.on("data", (chunk) => {
    output += chunk;
  });
  const done = new Promise((resolve, reject) => {
    filter.on("end", () => resolve(output));
    filter.on("error", reject);
  });
  for (const chunk of chunks) filter.write(chunk);
  filter.end();
  return done;
}

test("keeps event names and audio counters from the observed terminal", () => {
  assert.equal(
    formatRecordingLine(
      "[DEBUG] Dictation preview audio received { bytes: 1600, count: 1150, bufferSize: 0 }"
    ),
    "[DEBUG] Dictation preview audio received { bytes: 1600, count: 1150, bufferSize: 0 }"
  );
  assert.equal(
    formatRecordingLine(
      '[DEBUG][clipboard] Codex response skipped as machine output { preview: "private reply" }'
    ),
    "[DEBUG] Codex response skipped as machine output [details hidden]"
  );
});

test("hides addresses, paths, tokens and unlabelled private text on every chunk boundary", async () => {
  const input = [
    "  ➜  Local: http://127.0.0.1:5183/",
    "  ➜  Network: http://192.168.1.25:5183/",
    "http://[2001:db8::1234]:5183/?token=secret-value",
    "[INFO][clipboard] Codex response ready for readback {",
    '  preview: "Confidential client sentence",',
    '  path: "C:\\Users\\private-person\\private-folder",',
    '  Authorization: "Bearer secret-value",',
    '  email: "person@example.invalid"',
    "}",
    "Unlabelled private sentence",
    "[ERROR] arbitrary confidential error message",
  ].join("\n");
  const expected = await filterChunks([input]);
  assert.match(expected, /Codex response ready for readback \[details hidden\]/);
  for (let boundary = 0; boundary <= input.length; boundary += 1) {
    assert.equal(await filterChunks([input.slice(0, boundary), input.slice(boundary)]), expected);
  }
  for (const secret of [
    "127.0.0.1",
    "192.168.1.25",
    "2001:db8",
    "5183",
    "secret-value",
    "Confidential",
    "private-person",
    "private-folder",
    "person@example",
    "Unlabelled",
    "confidential",
  ]) {
    assert.ok(!expected.includes(secret), secret);
  }
});

test("strips terminal controls and handles byte-split UTF-8, CR progress and final partial lines", async () => {
  const input = Buffer.from(
    "\x1b]8;;https://secret.invalid\x07\x1b[32m[INFO][secret-scope] Paste successful { private: 'café' }\x1b[0m\x1b]8;;\x07\r" +
      "private progress\rprivate progress\n[WARN] Spoken feedback failed secret-error"
  );
  const expected = await filterChunks([input]);
  for (let boundary = 0; boundary <= input.length; boundary += 1) {
    assert.equal(
      await filterChunks([input.subarray(0, boundary), input.subarray(boundary)]),
      expected
    );
  }
  assert.equal(
    expected,
    "[INFO] Paste successful [details hidden]\n[recording] Additional output hidden\n[WARN] Spoken feedback failed [details hidden]\n"
  );
});

test("drops overlong lines and resumes filtering on the next line", async () => {
  assert.equal(
    await filterChunks(["private".repeat(10000), "more private", "\n[INFO] Paste successful"]),
    "[recording] Additional output hidden\n[INFO] Paste successful [details hidden]\n"
  );
});

test("never copies a dynamic suffix or metadata masquerading as an audio counter", () => {
  assert.equal(
    formatRecordingLine("[INFO] Paste successful-private-value"),
    "[INFO] [details hidden]"
  );
  assert.equal(
    formatRecordingLine(
      "[DEBUG] Dictation preview audio received { bytes: 1600, count: secret, bufferSize: 0 }"
    ),
    "[DEBUG] Dictation preview audio received [details hidden]"
  );
});

test("launcher filters real child stdout and stderr and preserves failure exit status", async () => {
  let output = "";
  const sink = new Writable({
    write(chunk, encoding, callback) {
      output += chunk;
      callback();
    },
  });
  const code = await runRecordingCommand(
    process.execPath,
    [
      "-e",
      [
        'process.stdout.write("[INFO] Paste successful { token: secret-value }\\n");',
        'process.stderr.write("[ERROR] confidential-error 203.0.113.10\\n");',
        "process.exitCode = 7;",
      ].join("\n"),
    ],
    { output: sink, errorOutput: sink }
  );
  assert.equal(code, 7);
  assert.match(output, /\[INFO\] Paste successful \[details hidden\]/);
  assert.match(output, /\[ERROR\] \[details hidden\]/);
  assert.doesNotMatch(output, /secret-value|confidential-error|203\.0\.113\.10/);
});

test("launcher hides spawn error paths and removes its signal handlers", async () => {
  let output = "";
  const sink = new Writable({
    write(chunk, encoding, callback) {
      output += chunk;
      callback();
    },
  });
  const previous = process.listenerCount("SIGINT");
  const code = await runRecordingCommand("nonexistent-private-command-for-recording-test", [], {
    output: sink,
    errorOutput: sink,
  });
  assert.notEqual(code, 0);
  assert.match(output, /Could not start development command/);
  assert.doesNotMatch(output, /nonexistent-private-command/);
  assert.equal(process.listenerCount("SIGINT"), previous);
});

test("Ctrl+C stops the launcher's disposable child and grandchild", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-recording-stop-"));
  const pidFile = path.join(directory, "pids.json");
  const childScript = [
    'const { spawn } = require("node:child_process");',
    'const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });',
    'require("node:fs").writeFileSync(process.argv[1], JSON.stringify([process.pid, child.pid]));',
    "setInterval(() => {}, 1000);",
  ].join("\n");
  const controllerScript = [
    "const { runRecordingCommand } = require(process.argv[1]);",
    'const task = runRecordingCommand(process.execPath, ["-e", process.argv[2], process.argv[3]]);',
    'const timer = setInterval(() => { if (require("node:fs").existsSync(process.argv[3])) { clearInterval(timer); process.emit("SIGINT"); } }, 20);',
    "task.then((code) => { clearInterval(timer); process.exitCode = code; });",
  ].join("\n");
  let pids = [];
  try {
    const result = spawnSync(
      process.execPath,
      [
        "-e",
        controllerScript,
        require.resolve("../../scripts/run-recording-dev"),
        childScript,
        pidFile,
      ],
      { encoding: "utf8", timeout: 10000, windowsHide: true }
    );
    if (fs.existsSync(pidFile)) pids = JSON.parse(fs.readFileSync(pidFile, "utf8"));
    assert.equal(result.error, undefined);
    assert.equal(result.status, 130, result.stderr);
    assert.equal(pids.length, 2);
    for (const pid of pids) {
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    }
  } finally {
    // Only disposable processes created above are eligible for failure cleanup.
    for (const pid of pids) {
      try {
        process.kill(pid, 0);
        if (process.platform === "win32") {
          spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
        } else {
          process.kill(pid, "SIGKILL");
        }
      } catch (error) {
        assert.equal(error.code, "ESRCH");
      }
    }
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
