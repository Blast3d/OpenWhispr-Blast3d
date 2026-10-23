const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");

function harness({ stdout = "", code = 0, spawnError = false, hang = false } = {}) {
  const modulePath = require.resolve("../../src/helpers/clipboard");
  delete require.cache[modulePath];
  const originalLoad = Module._load;
  const calls = [];
  const diagnostics = [];
  const children = [];
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return {};
    if (request === "./debugLogger") {
      return Object.fromEntries(
        ["debug", "info", "warn", "error"].map((level) => [
          level,
          (message, meta) => diagnostics.push({ level, message, meta }),
        ])
      );
    }
    if (request === "child_process") {
      return {
        ...childProcess,
        spawn(command, args) {
          calls.push({ command, args });
          const child = new EventEmitter();
          child.stdout = new EventEmitter();
          child.stderr = new EventEmitter();
          children.push(child);
          if (!hang) {
            process.nextTick(() => {
              if (spawnError) child.emit("error", new Error("synthetic process failure"));
              child.stdout.emit("data", stdout);
              child.emit("close", code);
            });
          }
          return child;
        },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let ClipboardManager;
  try {
    ClipboardManager = require(modulePath);
  } finally {
    Module._load = originalLoad;
  }
  const manager = Object.create(ClipboardManager.prototype);
  manager.safeLog = () => {};
  return { manager, calls, diagnostics, children };
}

test(
  "an already selected provider tab avoids the remount delay while new or missing tabs retain it",
  { skip: process.platform !== "win32" },
  async () => {
    const { manager, calls } = harness();
    await manager._focusWindowsVsCodeChatComposer("A001");
    const script = calls[0].args.at(-1);
    const settle = script.slice(
      script.indexOf("$tabDetail = Select-TargetTab"),
      script.indexOf(
        "$root = [System.Windows.Automation.AutomationElement]::FromHandle",
        script.indexOf("$tabDetail = Select-TargetTab")
      )
    );
    assert.ok(settle.includes("Start-Sleep"));
    const result = childProcess.spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
$ErrorActionPreference = 'Stop'
function Select-TargetTab { param($rootElement, $tabName) return $script:TabState }
function Start-Sleep { param([int]$Milliseconds) $script:WaitMs += $Milliseconds }
foreach ($state in @('tab_already_selected name=Codex', 'tab_clicked name=Codex', 'tab_not_found')) {
  $script:TabState = $state
  $script:WaitMs = 0
  ${settle}
  $script:WaitMs
}
`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 5000 }
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/).map(Number), [0, 700, 700]);
  }
);

test("focus diagnostics keep only timing and bounded reason codes, never UI text", async () => {
  const { manager, diagnostics } = harness({
    stdout: "ERROR composer_not_found private window title and private draft",
  });
  assert.equal((await manager._focusWindowsVsCodeChatComposer("A001")).success, false);
  const record = diagnostics.find((entry) => entry.message === "Windows paste stage");
  assert.ok(record);
  assert.equal(record.level, "warn");
  assert.deepEqual(Object.keys(record.meta).sort(), ["elapsedMs", "outcome", "stage"]);
  assert.equal(record.meta.stage, "focus");
  assert.equal(record.meta.outcome, "composer_not_found");
  assert.ok(Number.isFinite(record.meta.elapsedMs) && record.meta.elapsedMs >= 0);
  assert.doesNotMatch(JSON.stringify(record), /private|A001|window title|draft/);
});

test("guarded paste logs distinct refusal codes and never retries", async () => {
  for (const [code, outcome] of [
    [2, "target_not_foreground"],
    [3, "composer_changed"],
    [4, "modifier_key_down"],
  ]) {
    const { manager, diagnostics, calls } = harness({ code });
    await assert.rejects(
      manager.pasteWithPowerShell(null, {
        verifiedChatTarget: { targetWindow: "A001", composerRuntimeId: "42,17,6" },
      }),
      /lost focus or a modifier key/
    );
    assert.equal(calls.length, 1);
    const record = diagnostics.find((entry) => entry.message === "Windows paste stage");
    assert.ok(record);
    assert.equal(record.meta.stage, "paste");
    assert.equal(record.meta.outcome, outcome);
    assert.ok(Number.isFinite(record.meta.elapsedMs));
  }
});

test("a paste process error followed by close settles and logs once without restoring or retrying", async () => {
  const { manager, diagnostics, calls } = harness({ stdout: "PASTE_SENT", spawnError: true });
  let restores = 0;
  manager._restoreClipboardAfterDelay = () => {
    restores++;
    return Promise.resolve();
  };
  await assert.rejects(
    manager.pasteWithPowerShell("synthetic original clipboard", {
      verifiedChatTarget: { targetWindow: "A001", composerRuntimeId: "42,17,6" },
    }),
    /synthetic process failure/
  );
  assert.equal(restores, 0);
  assert.equal(calls.length, 1);
  const records = diagnostics.filter((entry) => entry.message === "Windows paste stage");
  assert.equal(records.length, 1);
  assert.equal(records[0].meta.outcome, "spawn_error");
});

test("a paste timeout stays uncertain after a late receipt without restoring or retrying", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { manager, diagnostics, calls, children } = harness({ hang: true });
  manager._restoreClipboardAfterDelay = () => assert.fail("an uncertain paste must not restore");
  const rejection = assert.rejects(
    manager.pasteWithPowerShell("synthetic original clipboard", {
      verifiedChatTarget: { targetWindow: "A001", composerRuntimeId: "42,17,6" },
    }),
    /timed out and may have completed/
  );
  t.mock.timers.tick(40);
  t.mock.timers.tick(5000);
  await rejection;
  children[0].stdout.emit("data", "PASTE_SENT");
  children[0].emit("close", 0);
  assert.equal(calls.length, 1);
  const records = diagnostics.filter((entry) => entry.message === "Windows paste stage");
  assert.equal(records.length, 1);
  assert.equal(records[0].meta.outcome, "timeout");
});
