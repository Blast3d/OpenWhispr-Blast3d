const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test(
  "actual PowerShell observer serves fresh read-only observations and obeys its protocol",
  { skip: process.platform !== "win32" },
  () => {
    const result = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        path.join(__dirname, "../fixtures/discord-notification-observer.ps1"),
      ],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 20000,
        env: {
          ...process.env,
          NOTIFICATION_HELPER_TEST: path.join(
            __dirname,
            "../../src/helpers/windows-discord-notification.ps1"
          ),
        },
      }
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    const summary = JSON.parse(result.stdout.replace(/^\uFEFF/, ""));
    const cases = new Map(summary.cases.map((entry) => [entry.name, entry]));
    const operationId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const ready = { kind: "observer_ready", operationId };
    const lines = (entry) => entry.lines.map((line) => JSON.parse(line));
    const responses = (entry) => lines(entry).slice(1);

    for (const entry of summary.cases) {
      assert.deepEqual(lines(entry)[0], ready, `${entry.name}: ready`);
      assert.equal(
        entry.lines[0],
        JSON.stringify(ready),
        `${entry.name}: exact compressed ready line`
      );
      for (const line of entry.lines) {
        assert.ok(Buffer.byteLength(`${line}\r\n`, "utf8") < 4096, `${entry.name}: bounded output`);
        assert.equal(/[\r\n]/.test(line), false, `${entry.name}: one line`);
      }
      assert.ok(entry.waits.every((value) => value === 1234));
      assert.ok(
        entry.lookupResets.every((value) => value === true),
        `${entry.name}: state reset before lookup`
      );
      assert.ok(
        entry.observationResets.every((value) => value === true),
        `${entry.name}: state reset before observation`
      );
    }

    const fresh = cases.get("fresh");
    assert.equal(fresh.exitCode, 0);
    assert.equal(fresh.observations, 2);
    assert.equal(fresh.lookups, 2);
    assert.equal(fresh.warms, 2);
    assert.equal(fresh.readStarts, 3);
    assert.equal(fresh.remaining, 1);
    assert.deepEqual(responses(fresh), [
      {
        kind: "status",
        requestId: "001",
        result: { status: "answered", token: "fixture.1" },
      },
      {
        kind: "status",
        requestId: "2",
        result: { status: "answered", token: "fixture.2" },
      },
    ]);

    const exception = cases.get("exception");
    const exceptionResponses = responses(exception);
    assert.equal(exception.exitCode, 0);
    assert.equal(exception.observations, 3);
    assert.equal(exception.lookups, 3);
    assert.equal(exception.warms, 3);
    assert.deepEqual(
      exceptionResponses.map((entry) => entry.requestId),
      ["001", "2", "999999999"]
    );
    assert.deepEqual(exceptionResponses[1], {
      kind: "status",
      requestId: "2",
      result: {
        success: false,
        uncertain: false,
        status: "unavailable",
        reason: "operation_not_verified",
        errorCode: "fixture_observation",
        error: "Discord notification operation could not be verified",
      },
    });
    assert.deepEqual(exceptionResponses[2].result, {
      status: "answered",
      token: "fixture.3",
    });

    // "No output" on termination means no additional line after startup ready.
    for (const name of ["exit", "eof", "idle"]) {
      const entry = cases.get(name);
      assert.equal(entry.exitCode, 0, name);
      assert.deepEqual(lines(entry), [ready], name);
      assert.equal(entry.observations, 0, name);
      assert.equal(entry.lookups, 0, name);
      assert.equal(entry.readStarts, 1, name);
      assert.equal(entry.remaining, 1, name);
    }

    const malformed = summary.cases.filter((entry) => entry.name.startsWith("malformed"));
    assert.equal(malformed.length, 12);
    for (const entry of malformed) {
      assert.equal(entry.exitCode, 1, entry.name);
      assert.deepEqual(lines(entry), [ready], entry.name);
      assert.equal(entry.observations, 0, entry.name);
      assert.equal(entry.lookups, 0, entry.name);
      assert.equal(entry.readStarts, 1, entry.name);
      assert.equal(entry.remaining, 1, entry.name);
    }

    const maximum = cases.get("maxRequests");
    assert.equal(maximum.exitCode, 0);
    assert.equal(responses(maximum).length, 2);
    assert.equal(maximum.observations, 2);
    assert.equal(maximum.readStarts, 2);
    assert.equal(maximum.remaining, 1);

    for (const name of ["windowMissing", "windowMultiple", "windowProcess", "windowHandle"]) {
      const entry = cases.get(name);
      assert.equal(entry.exitCode, 0, name);
      assert.deepEqual(
        responses(entry),
        [
          {
            kind: "status",
            requestId: "001",
            result: { status: "unavailable", reason: "window_changed" },
          },
        ],
        name
      );
      assert.equal(entry.lookups, 1, name);
      assert.equal(entry.observations, 0, name);
      assert.equal(entry.warms, 0, name);
      assert.equal(entry.readStarts, 1, name);
      assert.equal(entry.remaining, 1, name);
    }

    assert.deepEqual(summary.pendingProbe, {
      readStarts: 1,
      first: "timeout",
      second: "timeout",
      sameTask: true,
    });
    assert.deepEqual(summary.defaults, {
      idleTimeoutMs: 120000,
      maxRequests: 2000,
    });
    assert.deepEqual(summary.bounds, {
      idleTimeoutMs: 600000,
      maxRequests: 10000,
    });
    assert.equal(summary.invalidOptionsRejected.length, 9);
    assert.ok(summary.invalidOptionsRejected.every((value) => value === true));
    assert.equal(summary.oversizeRejected, true);
  }
);
