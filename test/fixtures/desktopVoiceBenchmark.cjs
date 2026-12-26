// Windows only. Run explicitly with node test/fixtures/desktopVoiceBenchmark.cjs --run
// Keep the temporary form in front. No microphone, speech model or real overlay.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { setTimeout: delay } = require("node:timers/promises");

function percentiles(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p) => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(2));
  return { n: sorted.length, p50: at(0.5), p95: at(0.95) };
}

function startWindow(suffix) {
  const child = spawn(
    path.join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
    [
      "-NoProfile",
      "-NonInteractive",
      "-STA",
      "-Command",
      "$ErrorActionPreference='Stop'; " +
        "Add-Type -Path ./desktopVoiceWindow.cs -ReferencedAssemblies System,System.Drawing,System.Windows.Forms; " +
        "[DesktopVoiceWindow]::Run($env:DESKTOP_VOICE_TEST_ID)",
    ],
    {
      cwd: __dirname,
      env: { ...process.env, DESKTOP_VOICE_TEST_ID: suffix },
      stdio: ["pipe", "pipe", "inherit"],
      timeout: 90000,
      windowsHide: true,
    }
  );
  const lines = createInterface({ input: child.stdout });
  const events = lines[Symbol.asyncIterator]();
  const clicks = [];
  const close = () => lines.close();
  child.once("error", close);
  child.stdin.on("error", close);
  // Timestamp the actual WinForms click even when it precedes the service reply.
  lines.on("line", (line) => {
    if (line === "click") clicks.push(performance.now());
  });
  const expect = async (event, timeout = 2000) => {
    let timer;
    try {
      const next = await Promise.race([
        events.next(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Timed out waiting for fixture " + event)),
            timeout
          );
        }),
      ]);
      assert.equal(next.value, event, "Fixture closed, lost focus or emitted an unexpected event");
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    pid: child.pid,
    clicks,
    expect,
    async probe(timeout) {
      child.stdin.write("probe\n");
      await expect("active", timeout);
    },
    close() {
      child.stdin.end();
      setTimeout(() => child.kill(), 1500).unref();
    },
  };
}

async function run() {
  assert.equal(process.platform, "win32", "Windows UI Automation is required");
  const { createDesktopVoice } = require("../../src/helpers/desktopVoice");
  // A different label on every run prevents a coincidental match in another app.
  const suffix = [...randomBytes(10)].map((n) => String.fromCharCode(97 + (n % 26))).join("");
  const target = "Zebra Options " + suffix;
  let recognized = false;
  const overlay = {
    async show(controls) {
      recognized = controls.some((control) => control.label === target);
      return recognized;
    },
    hide() {},
    destroy() {},
  };
  const service = createDesktopVoice({ overlay });
  const fixture = startWindow(suffix);
  const command = async (body, captureId = randomUUID(), kind = "execute") => {
    const result = await service.handle({ kind, captureId, body });
    assert.ok(result.ok, "Desktop " + kind + " failed (" + result.error + ")");
  };

  try {
    await fixture.probe(12000);
    const cold = performance.now();
    await service.setEnabled(true);
    await command("show controls");
    assert.ok(recognized, "The numbered overlay did not contain the fixture control");
    const enableAndFirstScanMs = Number((performance.now() - cold).toFixed(2));
    await command("hide controls");

    const measurements = { preview: [], finalOnly: [], afterPreview: [] };
    const observed = { finalOnly: [], afterPreview: [] };
    const click = async (mode) => {
      await fixture.probe();
      const id = randomUUID();
      const body = "click " + target;
      if (mode === "afterPreview") {
        const preview = performance.now();
        await command(body, id, "preview");
        measurements.preview.push(performance.now() - preview);
        await fixture.probe(); // A premature click fails this probe.
      }
      const start = performance.now();
      await command(body, id);
      measurements[mode].push(performance.now() - start);
      await fixture.expect("click");
      const elapsed = fixture.clicks.at(-1) - start;
      assert.ok(elapsed >= 0, "Click observed before the final command");
      observed[mode].push(elapsed);
    };
    // Alternate order to distribute warm-up and scheduling effects across both paths.
    for (let trial = 0; trial < 25; trial++) {
      await click(trial % 2 ? "afterPreview" : "finalOnly");
      await click(trial % 2 ? "finalOnly" : "afterPreview");
    }
    await fixture.probe();
    const duplicate = await service.handle({
      kind: "execute",
      captureId: randomUUID(),
      body: "click Zebra Twin " + suffix,
    });
    assert.equal(duplicate.ok, false);
    assert.equal(duplicate.error, "ambiguous");
    await fixture.probe();
    await command("type Hello into Zebra Search " + suffix);
    await fixture.expect("typed");
    await delay(100);
    await fixture.probe(); // Also rejects Enter, a duplicate click or a second text change.
    assert.equal(fixture.clicks.length, 50);
    console.log({
      enableAndFirstScanMs,
      previewMs: percentiles(measurements.preview),
      finalOnlyReturnMs: percentiles(measurements.finalOnly),
      afterPreviewReturnMs: percentiles(measurements.afterPreview),
      finalOnlyClickObservedMs: percentiles(observed.finalOnly),
      afterPreviewClickObservedMs: percentiles(observed.afterPreview),
      clicks: fixture.clicks.length,
      ambiguousRejected: true,
      typedHelloWithoutEnter: true,
    });
  } finally {
    fixture.close();
    await service.destroy();
  }
}

module.exports = { startWindow };

if (require.main === module && process.argv[2] === "--run") {
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
