// Opt in with electron test/fixtures/desktopVoiceWindows.cjs --run.
// Only a generated WinForms window can supply the nonce-labelled targets.
const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { app } = require("electron");
const { setTimeout: delay } = require("node:timers/promises");
const { createDesktopVoiceOverlay } = require("../../src/helpers/desktopVoiceOverlay");
const { createDesktopVoice } = require("../../src/helpers/desktopVoice");
const { createDesktopVoiceWorker } = require("../../src/helpers/desktopVoiceWorker");
const { startWindow } = require("./desktopVoiceBenchmark.cjs");

async function check() {
  const suffix = [...randomBytes(10)].map((n) => String.fromCharCode(97 + (n % 26))).join("");
  const target = "Zebra Options " + suffix;
  const fixture = startWindow(suffix);
  let index;
  const overlay = createDesktopVoiceOverlay();
  const worker = createDesktopVoiceWorker();
  const service = createDesktopVoice({
    worker: {
      ...worker,
      async request(op) {
        if (op.kind === "act" && !op.window.endsWith("-" + fixture.pid))
          return { ok: false, error: "stale" };
        return worker.request(op);
      },
    },
    overlay: {
      ...overlay,
      async show(controls, selected, mode, removed) {
        index = controls.findIndex((item) => item.label === target) + 1;
        if (!index) return false;
        return overlay.show(controls, selected, mode, removed);
      },
    },
  });
  const command = (body, captureId = randomUUID(), kind = "execute") =>
    service.handle({ kind, captureId, body });
  try {
    await fixture.probe(8000);
    service.setEnabled(true);
    if (process.argv.includes("--speech")) {
      await require("./desktopVoiceSpeech.cjs").checkLocalSpeech({
        fixture,
        service,
        firstBadge: () => index === 1 && overlay.hasNumber(1),
      });
      return;
    }
    assert.ok((await command("show controls")).ok);
    await delay(850); // at least two foreground and geometry checks
    assert.ok(index && overlay.hasNumber(index), "Number vanished or never painted");
    await fixture.probe();
    const id = randomUUID();
    assert.ok((await command("click number " + index, id, "preview")).ok);
    await fixture.probe();
    const click = await command("click number " + index, id);
    assert.ok(click.ok, click.error);
    await fixture.expect("click");
    assert.equal(overlay.hasNumber(index), false);
    assert.ok((await command("point to " + target)).ok);
    await fixture.probe();
    service.cancel();
    assert.ok(
      (await command("click " + target + " then type Hello into Zebra Search " + suffix)).ok
    );
    await fixture.expect("click");
    await fixture.expect("typed");
    await fixture.probe();
    assert.equal((await command("type Hi into Zebra Search " + suffix)).ok, false);
    await fixture.probe();
    const tab = await command("click Zebra Details " + suffix);
    assert.ok(tab.ok, tab.error);
    await fixture.expect("details");
    const focus = await command("focus Zebra Search " + suffix);
    assert.ok(focus.ok, focus.error);
    await fixture.expect("focused");
    for (const direction of ["down", "up"]) {
      await fixture.probe();
      const scroll = await command("scroll " + direction);
      assert.ok(scroll.ok, scroll.error);
      await fixture.expect(direction);
    }
    await fixture.probe();
    assert.equal(fixture.clicks.length, 2);
    console.log(
      "Verified overlay focus, numbered action, point, two-step click and type, overwrite refusal, tab selection, field focus and scrolling."
    );
  } finally {
    service.destroy();
    fixture.close();
  }
}

if (process.argv.includes("--run") && process.platform === "win32") {
  app.setPath("userData", fs.mkdtempSync(path.join(app.getPath("temp"), "ow-desktop-window-")));
  app.on("window-all-closed", () => {});
  app
    .whenReady()
    .then(check)
    .then(
      () => app.quit(),
      (err) => {
        console.error(err);
        app.exit(1);
      }
    );
} else app.quit();
