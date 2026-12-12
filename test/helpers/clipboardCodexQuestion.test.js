const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");
const vm = require("node:vm");
const { extractFunctionSource } = require("./harness/functionSource");
const SelectionManager = require("../../src/helpers/selectionManager");
const {
  isCodexQuestionTarget,
  runQuestionAutomation,
} = require("../../src/helpers/windowsCodexQuestion");

const IDENTITY = "a".repeat(64);

function setup(t) {
  const modulePath = require.resolve("../../src/helpers/clipboard");
  delete require.cache[modulePath];
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return {};
    return originalLoad.call(this, request, parent, isMain);
  };
  let ClipboardManager;
  try {
    ClipboardManager = require(modulePath);
  } finally {
    Module._load = originalLoad;
  }
  const manager = Object.create(ClipboardManager.prototype);
  manager.pasteQueue = Promise.resolve();
  manager.safeLog = () => {};
  manager._getConfiguredWindowsAutoSubmitTargetExes = () => ["code.exe"];
  manager._findWindowsTargetWindowsByExe = async () => ["A001"];
  manager._runWindowsCodexQuestion = async () => ({ success: true, identity: IDENTITY });
  manager._restoreClipboardAfterDelay = async () => {};
  manager.resolveWindowsFastPasteBinary = () => assert.fail("must not fall back to ordinary paste");
  manager._sendWindowsEnter = () => assert.fail("answers must not press Enter");
  const values = {
    OPENWHISPR_AUTO_SUBMIT_VSCODE: "true",
    OPENWHISPR_AUTO_SUBMIT_TARGET_MODE: "vscode-codex-chat",
    OPENWHISPR_AUTO_SUBMIT_TARGET_EXES: "code.exe",
    OPENWHISPR_DISCORD_CONTACT_ALIAS: "",
  };
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  return manager;
}

test("question routing only accepts explicitly selected Codex editor targets", () => {
  const env = {
    OPENWHISPR_AUTO_SUBMIT_VSCODE: "true",
    OPENWHISPR_AUTO_SUBMIT_TARGET_EXES: "code.exe",
  };
  assert.equal(isCodexQuestionTarget(env), true);
  for (const override of [
    { OPENWHISPR_AUTO_SUBMIT_VSCODE: "false" },
    { OPENWHISPR_AUTO_SUBMIT_TARGET_EXES: "code.exe,discord.exe" },
    { OPENWHISPR_AUTO_SUBMIT_TARGET_MODE: "vscode-claude-code" },
    { OPENWHISPR_AUTO_SUBMIT_TARGET_MODE: "hermes-cli" },
  ])
    assert.equal(isCodexQuestionTarget({ ...env, ...override }), false);
});

test("native question helper validates identifiers and only accepts complete success", async () => {
  let spawns = 0;
  const spawn = (_command, args, options) => {
    spawns++;
    assert.equal(options.windowsHide, true);
    assert.ok(Buffer.from(args.at(-1), "base64").toString("utf16le").includes("-Action 'paste'"));
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    process.nextTick(() => {
      child.stdout.emit("data", JSON.stringify({ success: true, identity: IDENTITY }));
      child.emit("close", 0);
    });
    return child;
  };
  assert.equal(
    (await runQuestionAutomation("A001", { action: "paste", identity: IDENTITY }, spawn)).success,
    true
  );
  for (const [hwnd, options] of [
    ["'; bad", {}],
    ["A001", { action: "paste" }],
    ["A001", { identity: "unknown" }],
  ]) {
    assert.equal((await runQuestionAutomation(hwnd, options, spawn)).success, false);
  }
  assert.equal(spawns, 1);
});

test("native helper returns only allowlisted failure reasons without arbitrary diagnostics", async () => {
  for (const [reported, exitCode, expected] of [
    ["question_missing_or_ambiguous", 0, "question_missing_or_ambiguous"],
    ["question_focus_unconfirmed", 0, "question_focus_unconfirmed"],
    ["question_changed", 0, "question_changed"],
    ["fixture private contents", 0, "question_not_verified"],
    ["question_changed", 1, "question_not_verified"],
  ]) {
    const spawn = () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      process.nextTick(() => {
        child.stdout.emit("data", JSON.stringify({ success: false, error: reported }));
        child.emit("close", exitCode);
      });
      return child;
    };
    assert.deepEqual(await runQuestionAutomation("A001", {}, spawn), {
      success: false,
      error: expected,
    });
  }
});

test("automatic append flag is strict and only valid for identity-bound paste", async () => {
  for (const options of [
    { action: "paste", identity: IDENTITY, appendAtEnd: "true" },
    { action: "paste", identity: IDENTITY, appendAtEnd: null },
    { action: "paste", identity: IDENTITY, appendAtEnd: 1 },
    { action: "focus", appendAtEnd: true },
    { action: "paste", appendAtEnd: true },
  ])
    assert.equal(
      (await runQuestionAutomation("A001", options, () => assert.fail("invalid append spawned")))
        .success,
      false
    );
});

test("automatic submit requires an append-bound paste, expected answer, and strict boolean flags", async () => {
  for (const options of [
    {
      action: "paste",
      identity: IDENTITY,
      appendAtEnd: true,
      submitAnswer: "true",
      expectedAnswerText: "Alpha",
    },
    {
      action: "paste",
      identity: IDENTITY,
      appendAtEnd: false,
      submitAnswer: true,
      expectedAnswerText: "Alpha",
    },
    { action: "paste", identity: IDENTITY, appendAtEnd: true, submitAnswer: true },
    {
      action: "paste",
      identity: IDENTITY,
      appendAtEnd: true,
      submitAnswer: true,
      expectedAnswerText: " ",
    },
    { action: "focus", submitAnswer: true, expectedAnswerText: "Alpha" },
  ])
    assert.equal(
      (
        await runQuestionAutomation("A001", options, () =>
          assert.fail("invalid submission spawned")
        )
      ).success,
      false
    );
});

test("native automation streams only trusted helper source and sends only a receipt hash in arguments", async () => {
  let body;
  let invocation;
  const answer = "Synthetic answer $(private)";
  const spawn = (_command, args, options) => {
    assert.equal(options.stdio[0], "pipe");
    invocation = Buffer.from(args.at(-1), "base64").toString("utf16le");
    assert.ok(invocation.includes(" -SubmitAnswer"));
    assert.equal(invocation.includes(answer), false);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stdin = new EventEmitter();
    child.stdin.end = (source) => {
      body = source;
      process.nextTick(() => {
        child.stdout.emit(
          "data",
          JSON.stringify({ success: true, identity: IDENTITY, pasted: true, submitted: true })
        );
        child.emit("close", 0);
      });
    };
    return child;
  };
  const result = await runQuestionAutomation(
    "A001",
    {
      action: "paste",
      identity: IDENTITY,
      appendAtEnd: true,
      submitAnswer: true,
      expectedAnswerText: answer,
    },
    spawn
  );
  assert.equal(result.submitted, true);
  assert.equal(
    body,
    fs.readFileSync(require.resolve("../../src/helpers/windows-codex-question.ps1"), "utf8")
  );
  assert.ok(invocation.length < 2000);
});

test("native source stdin errors settle as an uncertain failure without an unhandled stream error", async () => {
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stdin = new EventEmitter();
    child.stdin.end = () => process.nextTick(() => child.stdin.emit("error", new Error("EPIPE")));
    return child;
  };
  assert.equal((await runQuestionAutomation("A001", {}, spawn)).success, false);
});

test(
  "the real PowerShell bootstrap accepts streamed UTF-8 source and validated submission parameters without UI",
  { skip: process.platform !== "win32" },
  async () => {
    const spawn = (command, args, options) => {
      const child = childProcess.spawn(command, args, options);
      const end = child.stdin.end.bind(child.stdin);
      child.stdin.end = () =>
        end(`
param([string]$TargetWindow,[string]$Action,[string]$ExpectedIdentity,[switch]$AppendAtEnd,[switch]$SubmitAnswer,[string]$ExpectedAnswerHash,[int]$ExpectedAnswerLength)
# UTF-8 transport: café
if ($TargetWindow -ne 'A001' -or $Action -ne 'paste' -or -not $AppendAtEnd -or -not $SubmitAnswer -or $ExpectedAnswerLength -ne 5 -or $ExpectedAnswerHash -notmatch '^[0-9a-f]{64}$') { throw 'Bootstrap binding failed' }
[pscustomobject]@{success=$true;identity=$ExpectedIdentity;pasted=$true;submitted=$true} | ConvertTo-Json -Compress
`);
      return child;
    };
    const result = await runQuestionAutomation(
      "A001",
      {
        action: "paste",
        identity: IDENTITY,
        appendAtEnd: true,
        submitAnswer: true,
        expectedAnswerText: "Alpha ",
      },
      spawn
    );
    assert.equal(result.success, true);
    assert.equal(result.submitted, true);
  }
);

test("the largest automatic native invocation stays below the Windows command-line limit", async () => {
  let commandLength = 0;
  const spawn = (command, args) => {
    commandLength = [command, ...args].join(" ").length;
    assert.ok(commandLength < 32000, `PowerShell command requires ${commandLength} characters`);
    assert.ok(Buffer.from(args.at(-1), "base64").toString("utf16le").endsWith(" -AppendAtEnd"));
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    process.nextTick(() => {
      child.stdout.emit("data", JSON.stringify({ success: true, identity: IDENTITY }));
      child.emit("close", 0);
    });
    return child;
  };
  assert.equal(
    (
      await runQuestionAutomation(
        "FFFFFFFFFFFFFFFF",
        {
          action: "paste",
          identity: IDENTITY,
          expectedQuestionText: "x".repeat(100000),
          expectedForegroundWindow: "FFFFFFFFFFFFFFFF",
          appendAtEnd: true,
        },
        spawn
      )
    ).success,
    true
  );
  assert.ok(commandLength > 0);
});

test("automatic native focus sends only a normalized question hash, never prompt code", async () => {
  const { createHash } = require("node:crypto");
  const text = "Which cafe\u0301?\n  '$(private)'";
  const hash = createHash("sha256")
    .update(text.normalize("NFC").replace(/\s+/gu, " ").trim())
    .digest("hex");
  let script;
  const spawn = (_command, args) => {
    script = Buffer.from(args.at(-1), "base64").toString("utf16le");
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    process.nextTick(() => {
      child.stdout.emit("data", JSON.stringify({ success: true, identity: IDENTITY }));
      child.emit("close", 0);
    });
    return child;
  };
  assert.equal(
    (await runQuestionAutomation("A001", { expectedQuestionText: text }, spawn)).success,
    true
  );
  assert.ok(script.endsWith(`-ExpectedPromptHash '${hash}'`));
  assert.equal(script.includes("$(private)"), false);
  for (const expectedQuestionText of [null, "", " ", {}, "x".repeat(100001)])
    assert.equal(
      (
        await runQuestionAutomation("A001", { expectedQuestionText }, () =>
          assert.fail("invalid prompt spawned")
        )
      ).success,
      false
    );
});

test("native probe requires a validated actual foreground window and focus arguments reject invalid handles", async () => {
  const spawn = (foregroundWindow) => () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    process.nextTick(() => {
      child.stdout.emit(
        "data",
        JSON.stringify({ success: true, identity: IDENTITY, foregroundWindow })
      );
      child.emit("close", 0);
    });
    return child;
  };
  const options = { action: "probe", expectedQuestionText: "Which fixture?" };
  assert.deepEqual(await runQuestionAutomation("A001", options, spawn("0000B002")), {
    success: true,
    identity: IDENTITY,
    foregroundWindow: "b002",
  });
  for (const hwnd of [undefined, 0, "0", "00000000", "x'", "f".repeat(17)]) {
    assert.equal((await runQuestionAutomation("A001", options, spawn(hwnd))).success, false);
    if (hwnd !== undefined)
      assert.equal(
        (
          await runQuestionAutomation(
            "A001",
            { expectedQuestionText: "Which fixture?", expectedForegroundWindow: hwnd },
            () => assert.fail("invalid foreground spawned")
          )
        ).success,
        false
      );
  }
});

test(
  "automatic preparation resolves a sole Code window when the captured foreground belongs to another app",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    const calls = [];
    manager._findWindowsTargetWindowsByExe = async () => ["B0BF6"];
    manager._runWindowsCodexQuestion = async (hwnd, options) => {
      calls.push([hwnd, options.action]);
      return { success: true, identity: IDENTITY, foregroundWindow: "5066c" };
    };
    const result = await manager.prepareWindowsCodexQuestion("0005066C", {
      expectedQuestionText: "Which fixture?",
      validate: async () => true,
    });
    assert.equal(result.success, true);
    assert.equal(result.targetWindow, "B0BF6");
    assert.deepEqual(calls, [["B0BF6", "probe"]]);
    assert.equal(manager.codexQuestionRoute.automatic, true);
    assert.equal(manager.codexQuestionRoute.blocked, true);
  }
);

test(
  "a failed eligible automatic preparation holds subsequent dictation instead of ordinary chat",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    manager._runWindowsCodexQuestion = async () => ({
      success: false,
      error: "question_prompt_mismatch",
    });
    assert.equal(
      (
        await manager.prepareWindowsCodexQuestion("A001", {
          expectedQuestionText: "Which fixture?",
          validate: async () => true,
        })
      ).success,
      false
    );
    assert.equal(manager.codexQuestionRoute.automatic, true);
    assert.equal(manager.codexQuestionRoute.blocked, true);
    manager._runWindowsCodexQuestion = () =>
      assert.fail("held dictation must not invoke native UI");
    await assert.rejects(manager.pasteWindows(null), /selected again/);
  }
);

test(
  "a failed automatic probe releases its hold once the exact question is answered on screen",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    let answered = false;
    manager._runWindowsCodexQuestion = async () => ({ success: false, error: "question_missing_or_ambiguous" });
    await manager.prepareWindowsCodexQuestion("A001", { expectedQuestionText: "Which fixture?",
      validate: async () => !answered, isAnswered: () => answered });
    assert.equal(manager.hasWindowsCodexQuestionRoute(), true);
    answered = true;
    assert.equal(manager.hasWindowsCodexQuestionRoute(), false);
    assert.equal(manager.codexQuestionRoute, null);
  }
);

test(
  "automatic preparation does not install a held route for ineligible calls or replace a manual route",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    const options = { expectedQuestionText: "Which fixture?", validate: async () => false };
    assert.equal((await manager.prepareWindowsCodexQuestion("A001", options)).success, false);
    assert.equal(manager.codexQuestionRoute, undefined);
    await manager.focusWindowsCodexQuestion("A001");
    const manual = manager.codexQuestionRoute;
    assert.equal(
      (
        await manager.prepareWindowsCodexQuestion("A001", {
          ...options,
          validate: async () => true,
        })
      ).success,
      false
    );
    assert.equal(manager.codexQuestionRoute, manual);
  }
);

test(
  "automatic preparation uses matching captured Code windows but never guesses between different windows",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    const calls = [];
    manager._findWindowsTargetWindowsByExe = async () => ["A001", "B002"];
    manager._runWindowsCodexQuestion = async (hwnd) => {
      calls.push(hwnd);
      return { success: true, identity: IDENTITY, foregroundWindow: "5066c" };
    };
    const options = { expectedQuestionText: "Which fixture?", validate: async () => true };
    assert.equal((await manager.prepareWindowsCodexQuestion("0005066C", options)).blocked, true);
    assert.equal(calls.length, 0);
    assert.equal(
      (await manager.prepareWindowsCodexQuestion("0000B002", options)).targetWindow,
      "B002"
    );
    assert.deepEqual(calls, ["B002"]);
  }
);

test(
  "a prepared sole Code window cannot fall back to a replacement Code window before focus",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    const calls = [];
    manager._findWindowsTargetWindowsByExe = async () => ["B002"];
    manager._runWindowsCodexQuestion = async (hwnd) => {
      calls.push(hwnd);
      return { success: true, identity: IDENTITY, foregroundWindow: "5066c" };
    };
    const options = { expectedQuestionText: "Which fixture?", validate: async () => true };
    const prepared = await manager.prepareWindowsCodexQuestion("5066c", options);
    manager._findWindowsTargetWindowsByExe = async () => ["C003"];
    assert.equal(
      (
        await manager.focusWindowsCodexQuestion(prepared.targetWindow, {
          ...options,
          identity: prepared.identity,
          expectedForegroundWindow: prepared.foregroundWindow,
        })
      ).blocked,
      true
    );
    assert.deepEqual(calls, ["B002"]);
  }
);

test(
  "automatic focus binds its raw prompt, revalidates after awaits, and never guesses an uncaptured window",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    let options;
    manager._runWindowsCodexQuestion = async (_hwnd, received) => {
      options = received;
      return { success: true, identity: IDENTITY };
    };
    assert.equal(
      (
        await manager.focusWindowsCodexQuestion("A001", {
          expectedQuestionText: "Which fixture?",
          identity: IDENTITY,
          expectedForegroundWindow: "A001",
          validate: async () => true,
        })
      ).success,
      true
    );
    assert.equal(options.expectedQuestionText, "Which fixture?");
    assert.equal(manager.codexQuestionRoute.automatic, true);
    let validations = 0;
    options = undefined;
    assert.equal(
      (
        await manager.focusWindowsCodexQuestion("A001", {
          expectedQuestionText: "Which fixture?",
          identity: IDENTITY,
          expectedForegroundWindow: "A001",
          validate: async () => ++validations === 1,
        })
      ).blocked,
      true
    );
    assert.equal(options, undefined);
    assert.equal(manager.codexQuestionRoute.blocked, true);
    manager._runWindowsCodexQuestion = () => assert.fail("must not focus an unrelated sole window");
    assert.equal(
      (
        await manager.focusWindowsCodexQuestion(null, {
          expectedQuestionText: "Which fixture?",
          identity: IDENTITY,
          expectedForegroundWindow: "A001",
          validate: async () => true,
        })
      ).blocked,
      true
    );
  }
);

test(
  "opt-out while native automatic focus is in progress cannot rearm its old route",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    let enabled = true;
    manager._runWindowsCodexQuestion = async () => {
      enabled = false;
      return { success: true, identity: IDENTITY };
    };
    assert.equal(
      (
        await manager.focusWindowsCodexQuestion("A001", {
          expectedQuestionText: "Which fixture?",
          identity: IDENTITY,
          expectedForegroundWindow: "A001",
          validate: async () => enabled,
        })
      ).blocked,
      true
    );
    assert.equal(manager.codexQuestionRoute.blocked, true);
  }
);

test(
  "only an automatic question answer requests append and receipt-bound submission",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    const pasted = [];
    manager._runWindowsCodexQuestion = async (_hwnd, options) => {
      if (options?.action === "paste")
        pasted.push({
          append: options.appendAtEnd,
          submit: options.submitAnswer,
          text: options.expectedAnswerText,
        });
      return {
        success: true,
        identity: IDENTITY,
        submitted: options?.submitAnswer === true,
        pasted: true,
      };
    };
    const automatic = await manager.focusWindowsCodexQuestion("A001", {
      expectedQuestionText: "Which fixture?",
      identity: IDENTITY,
      expectedForegroundWindow: "A001",
      validate: async () => true,
    });
    assert.equal(automatic.success, true);
    assert.match(automatic.message, /will fill it and send it/);
    await manager.pasteWindows(null, { expectedClipboardText: "Alpha " });
    const manual = await manager.focusWindowsCodexQuestion("A001");
    assert.equal(manual.success, true);
    assert.match(manual.message, /will fill it without sending/);
    await manager.pasteWindows(null);
    assert.deepEqual(pasted, [
      { append: true, submit: true, text: "Alpha " },
      { append: false, submit: false, text: undefined },
    ]);
  }
);

test(
  "uncertain automatic paste or submission stays held and never suggests repeating dictation",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    for (const failure of [
      { success: false, error: "question_receipt_unavailable", pasteAttempted: true },
      { success: false, error: "question_focus_lost", pasted: true },
      { success: false, error: "question_submit_unconfirmed", pasted: true, submitAttempted: true },
    ]) {
      manager._runWindowsCodexQuestion = async () => ({ success: true, identity: IDENTITY });
      await manager.focusWindowsCodexQuestion("A001", {
        expectedQuestionText: "Which fixture?",
        identity: IDENTITY,
        expectedForegroundWindow: "A001",
        validate: async () => true,
      });
      let calls = 0;
      manager._runWindowsCodexQuestion = async () => {
        calls++;
        return failure;
      };
      await assert.rejects(
        manager.pasteWindows(null, { expectedClipboardText: "Alpha " }),
        (error) => {
          assert.match(error.message, /review the question card/i);
          assert.equal(error.message.includes("Repeat command"), false);
          assert.equal(error.code, failure.error);
          return true;
        }
      );
      assert.equal(calls, 1);
      assert.equal(manager.codexQuestionRoute.blocked, true);
    }
  }
);

test("the question-only paste IPC returns a spoken-error tag and never falls back to ordinary chat", async () => {
  const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
  const start = source.indexOf(
    "      if (this.clipboardManager.hasWindowsCodexQuestionRoute?.()) {"
  );
  const end = source.indexOf("\n      // A pinned contact", start);
  assert.ok(start >= 0 && end > start);
  const run = vm.runInNewContext(
    `(async function(event,text,options) { ${source.slice(start, end)}; throw new Error('Ordinary fallback reached'); })`,
    {
      applySmartSpacing: (text) => text,
    }
  );
  const context = {
    clipboardManager: {
      hasWindowsCodexQuestionRoute: () => true,
      pasteTextToWindowsCodexQuestion: async () => {
        throw new Error("Your answer may be filled. Please review the question card.");
      },
    },
  };
  const result = await run.call(context, { sender: {} }, "Alpha", {});
  assert.equal(result.code, "QUESTION_ANSWER_HELD");
  assert.equal(result.success, false);
  assert.equal(result.blocked, true);
  assert.match(result.message, /review the question card/i);
});

test(
  "focus selects one captured window and exactly one answer paste never sends Enter",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    const calls = [];
    manager._findWindowsTargetWindowsByExe = async () => ["B002", "A001"];
    manager._runWindowsCodexQuestion = async (hwnd, options) => {
      calls.push([hwnd, options?.action || "focus", options?.identity]);
      return { success: true, identity: IDENTITY };
    };
    assert.equal((await manager.focusWindowsCodexQuestion("0xa001")).success, true);
    assert.equal(manager.hasWindowsCodexQuestionRoute(), true);
    await manager.pasteWindows(null);
    assert.deepEqual(calls, [
      ["A001", "focus", undefined],
      ["A001", "paste", IDENTITY],
    ]);
    assert.equal(manager.hasWindowsCodexQuestionRoute(), false);
  }
);

test(
  "question selection matches pointer-padded and full-width HWNDs across multiple Code windows",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    const calls = [];
    manager._findWindowsTargetWindowsByExe = async () => [
      "A001",
      "C003",
      "FFFFFFFFFFFFFFFD",
      "FFFFFFFFFFFFFFFE",
    ];
    manager._runWindowsCodexQuestion = async (hwnd, options) => {
      calls.push([hwnd, options?.action || "focus"]);
      return { success: true, identity: IDENTITY };
    };
    for (const [captured, expected] of [
      ["000000000000c003", "C003"],
      ["0X000000000000C003", "C003"],
      ["0xfffffffffffffffD", "FFFFFFFFFFFFFFFD"],
      ["0XFFFFFFFFFFFFFFFE", "FFFFFFFFFFFFFFFE"],
    ]) {
      assert.equal((await manager.focusWindowsCodexQuestion(captured)).success, true);
      await manager.pasteWindows(null);
      assert.deepEqual(calls.splice(0), [
        [expected, "focus"],
        [expected, "paste"],
      ]);
      assert.equal(manager.hasWindowsCodexQuestionRoute(), false);
    }
  }
);

test(
  "invalid and zero Question IDs cannot match ambiguous windows or survive enumeration",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    const invalid = [
      null,
      "",
      "0",
      "0x0000000000000000",
      " A001",
      "A001 ",
      "-1",
      "0x",
      "G001",
      "A001'; bad",
      "10000000000000000",
      123,
    ];
    manager._runWindowsCodexQuestion = () =>
      assert.fail("must not guess an invalid or ambiguous Question window");
    manager._findWindowsTargetWindowsByExe = async () => [...invalid, "A001", "C003"];
    for (const captured of invalid) {
      assert.equal((await manager.focusWindowsCodexQuestion(captured)).blocked, true);
    }
    manager._findWindowsTargetWindowsByExe = async () => ["0x0000000000000000"];
    assert.equal((await manager.focusWindowsCodexQuestion("0")).blocked, true);
  }
);

test(
  "ambiguous windows and failed focus hold subsequent dictation without a composer fallback",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    manager._findWindowsTargetWindowsByExe = async () => ["A001", "B002"];
    manager._runWindowsCodexQuestion = () => assert.fail("must not guess a window");
    assert.equal((await manager.focusWindowsCodexQuestion("DEAD")).blocked, true);
    await assert.rejects(manager.pasteWindows(null), /selected again/);
    manager._runWindowsCodexQuestion = async () => ({ success: false });
    assert.equal((await manager.focusWindowsCodexQuestion("A001")).blocked, true);
    await assert.rejects(manager.pasteWindows(null), /selected again/);
  }
);

test(
  "expired or changed question refuses both paste and fallback until reselected",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    await manager.focusWindowsCodexQuestion("A001");
    manager.codexQuestionRoute.expiresAt = Date.now() - 1;
    manager._runWindowsCodexQuestion = () => assert.fail("expired route must not touch UI");
    await assert.rejects(manager.pasteWindows(null), /selected again/);
    manager._runWindowsCodexQuestion = async () => ({ success: true, identity: IDENTITY });
    await manager.focusWindowsCodexQuestion("A001");
    manager._runWindowsCodexQuestion = async () => ({ success: false });
    await assert.rejects(manager.pasteWindows(null), /question changed/);
    await assert.rejects(manager.pasteWindows(null), /selected again/);
  }
);

test(
  "switching target cancels question routing including held failures",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    await manager.focusWindowsCodexQuestion("A001");
    process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE = "vscode-claude-code";
    assert.equal(manager.hasWindowsCodexQuestionRoute(), false);
    assert.equal(manager.codexQuestionRoute, null);
  }
);

test(
  "a target switch during focus cannot rearm the old question",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    manager._runWindowsCodexQuestion = async () => {
      manager.clearWindowsCodexQuestionRoute();
      return { success: true, identity: IDENTITY };
    };
    assert.equal((await manager.focusWindowsCodexQuestion("A001")).blocked, true);
    assert.equal(manager.hasWindowsCodexQuestionRoute(), false);
  }
);

test(
  "queued answer is invalidated by target or question selection changes",
  { skip: process.platform !== "win32" },
  async (t) => {
    const manager = setup(t);
    await manager.focusWindowsCodexQuestion("A001");
    let capturedOptions;
    manager.pasteText = async (_text, options) => {
      capturedOptions = options;
    };
    await manager.pasteTextToWindowsCodexQuestion("fixture");
    await manager.focusWindowsCodexQuestion("A001");
    await assert.rejects(manager.pasteWindows(null, capturedOptions), /selection changed/);
    manager.clearWindowsCodexQuestionRoute();
    await assert.rejects(manager.pasteWindows(null, capturedOptions), /selection changed/);
  }
);

test(
  "native matcher rejects ordinary composers, approval cards, hidden and ambiguous answers",
  { skip: process.platform !== "win32" },
  () => {
    const source = fs.readFileSync(
      require.resolve("../../src/helpers/windows-codex-question.ps1"),
      "utf8"
    );
    const matcher = source.slice(
      source.indexOf("function Get-QuestionParent"),
      source.indexOf("# Execute only")
    );
    const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
${matcher}
function Get-QuestionParent($element) { return $element.Parent }
function New-Collection($items) {
  $collection = [pscustomobject]@{ Values=@($items); Count=@($items).Count }
  $collection | Add-Member ScriptMethod Item { param($index) return $this.Values[$index] }
  return $collection
}
function New-Element($class, $name, $type, $parent, $runtimeId) {
  $element = [pscustomobject]@{ Parent=$parent; RuntimeId=$runtimeId; Items=@(); Current=[pscustomobject]@{
    ClassName=$class; Name=$name; ControlType=$type; AutomationId=''; IsEnabled=$true; IsKeyboardFocusable=$true; IsOffscreen=$false
  }}
  $element | Add-Member ScriptMethod GetRuntimeId { return @($this.RuntimeId) }
  $element | Add-Member ScriptMethod Equals { param($other) return $null -ne $other -and $this.RuntimeId -eq $other.RuntimeId } -Force
  $element | Add-Member ScriptMethod FindAll { param($scope,$condition) return New-Collection $this.Items }
  return $element
}
$root = New-Element 'monaco-workbench' 'Codex in window caption only' ([System.Windows.Automation.ControlType]::Window) $null 1
$provider = New-Element '' 'Codex' ([System.Windows.Automation.ControlType]::Document) $root 2
$panel = New-Element '@container/request-card' '' ([System.Windows.Automation.ControlType]::Group) $provider 3
$header = New-Element '' 'Question' ([System.Windows.Automation.ControlType]::Text) $panel 4
# Installed Codex Gvn() nests the question span inside n4's styled heading div.
# UIA exposes the text separately from that font-medium container.
$headingContainer = New-Element 'px-4 text-sm font-medium' '' ([System.Windows.Automation.ControlType]::Group) $panel 5
$heading = New-Element 'block break-words whitespace-pre-wrap select-text' 'Which fixture should be used?' ([System.Windows.Automation.ControlType]::Text) $headingContainer 7
$field = New-Element 'ProseMirror' '' ([System.Windows.Automation.ControlType]::Edit) $panel 6
$panel.Items=@($header,$heading)
$root.Items=@($field)
$initial = @(Get-QuestionCandidates $root)
if ($initial.Count -ne 1) { throw 'Expected one question' }
$identity = $initial[0].Identity
$button = New-Element 'font-medium' '' ([System.Windows.Automation.ControlType]::Button) $panel 8
$buttonLabel = New-Element '' 'Send' ([System.Windows.Automation.ControlType]::Text) $button 9
$draftContainer = New-Element 'font-medium' '' ([System.Windows.Automation.ControlType]::Group) $field 10
$draftText = New-Element '' 'A draft answer' ([System.Windows.Automation.ControlType]::Text) $draftContainer 11
$panel.Items=@($header,$heading,$buttonLabel,$draftText)
if (@(Get-QuestionCandidates $root)[0].Identity -ne $identity) { throw 'Button label or draft became a heading' }
$headingContainer.Current.ClassName='unstyled'
$provider.Current.ClassName='font-medium'
if (@(Get-QuestionCandidates $root).Count -ne 0) { throw 'Heading style outside the question card accepted' }
$provider.Current.ClassName=''
$heading.Parent=$panel
$panel.Items=@($header,$heading)
if (@(Get-QuestionCandidates $root).Count -ne 1) { throw 'Direct question prompt rejected' }
$heading.Current.Name='Reply…'
if (@(Get-QuestionCandidates $root).Count -ne 0) { throw 'Reply placeholder accepted as prompt' }
$heading.Parent=$headingContainer
$heading.Current.Name='Which fixture should be used?'
$headingContainer.Current.ClassName='px-4 text-sm font-medium'
$heading.Current.Name='A different question'
if (@(Get-QuestionCandidates $root)[0].Identity -eq $identity) { throw 'Question change was not detected' }
$root.Items=@($field,$field)
if (@(Get-QuestionCandidates $root).Count -ne 2) { throw 'Ambiguity lost' }
$root.Items=@($field)
$field.Current.IsOffscreen=$true
if (@(Get-QuestionCandidates $root).Count -ne 0) { throw 'Hidden input accepted' }
$field.Current.IsOffscreen=$false
$header.Current.Name='Approval'
if (@(Get-QuestionCandidates $root).Count -ne 0) { throw 'Approval input accepted' }
$header.Current.Name='Question'
$field.Parent=$provider
if (@(Get-QuestionCandidates $root).Count -ne 0) { throw 'Ordinary composer accepted' }
$field.Parent=$panel
$provider.Current.Name='Claude'
if (@(Get-QuestionCandidates $root).Count -ne 0) { throw 'Window caption accepted as provider evidence' }
'matching-ok'
`;
    const result = childProcess.spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        encoding: "utf8",
        windowsHide: true,
        timeout: 10000,
      }
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.equal(result.stdout.trim(), "matching-ok");
  }
);

test(
  "actual native paste path checks question identity and focus, with only Ctrl+V permitted",
  { skip: process.platform !== "win32" },
  () => {
    const source = fs.readFileSync(
      require.resolve("../../src/helpers/windows-codex-question.ps1"),
      "utf8"
    );
    const execution = source
      .slice(source.indexOf("function Confirm-QuestionFocus"))
      .replace(
        "[System.Windows.Automation.AutomationElement]::FromHandle($hwnd)",
        "$script:FixtureRoot"
      )
      .replace("[System.Windows.Forms.SendKeys]::SendWait('^v')", "Send-FixtureKeys '^v'");
    const result = childProcess.spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
$ErrorActionPreference='Stop'
Add-Type @"
using System;
public static class QuestionWindow {
  public static bool LoseForeground;
  public static IntPtr GetForegroundWindow() { return LoseForeground ? IntPtr.Zero : new IntPtr(40961); }
  public static bool SetForegroundWindow(IntPtr hwnd) { return true; }
  public static bool IsIconic(IntPtr hwnd) { return false; }
  public static bool ShowWindowAsync(IntPtr hwnd, int mode) { throw new Exception("Must preserve window layout"); }
  public static uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid) { pid=1; return 1; }
}
"@
function Get-Process {
  if ($script:Scenario -eq 'native-error') { throw 'fixture private contents' }
  return [pscustomobject]@{ProcessName='Code'}
}
function Send-FixtureKeys($keys) {
  if ($keys -cne '^v') { throw 'Unexpected send key' }
  $script:PasteCalls++
}
function Get-QuestionCandidates($root) {
  $script:Probes++
  if ($script:Scenario -eq 'missing') { return @() }
  $id = if ($script:Scenario -eq 'changed' -and $script:Probes -gt 1) { '${"b".repeat(64)}' } else { '${IDENTITY}' }
  $candidate = [pscustomobject]@{Element=$script:Field; Identity=$id}
  if ($script:Scenario -eq 'ambiguous') { return @($candidate,$candidate) }
  return @($candidate)
}
$script:FixtureRoot=[pscustomobject]@{}
$script:Field=[pscustomobject]@{Current=[pscustomobject]@{HasKeyboardFocus=$true}}
$script:Field | Add-Member ScriptMethod SetFocus { }
foreach ($scenario in @('focus','paste','missing','ambiguous','changed','drift','stale','native-error')) {
  $script:Scenario=$scenario
  $script:Probes=0
  $script:PasteCalls=0
  [QuestionWindow]::LoseForeground=($scenario -eq 'drift')
  $TargetWindow='A001'
  $Action=if ($scenario -eq 'focus') { 'focus' } else { 'paste' }
  $ExpectedIdentity=if ($scenario -eq 'stale') { '${"c".repeat(64)}' } else { '${IDENTITY}' }
  $output = & { ${execution} }
  $json = $output | ConvertFrom-Json
  '{0}:{1}:{2}:{3}' -f $scenario, $json.success, $script:PasteCalls, $json.error
}
`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 10000 }
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.deepEqual(result.stdout.trim().split(/\r?\n/), [
      "focus:True:0:",
      "paste:True:1:",
      "missing:False:0:question_missing_or_ambiguous",
      "ambiguous:False:0:question_missing_or_ambiguous",
      "changed:False:0:question_changed",
      "drift:False:0:question_focus_unconfirmed",
      "stale:False:0:question_changed",
      "native-error:False:0:question_not_verified",
    ]);
  }
);

test("paste IPC handles answer selection before normal paste and clears it on explicit target switches", async () => {
  const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
  const callback = (
    source.match(/ipcMain\.handle\("paste-text", (async[\s\S]*?)\n {4}\}\);/)[1] + "\n}"
  ).replace("async (event, text, options) =>", "async function (event, text, options)");
  const calls = [];
  let armed = false;
  const selectionManager = new SelectionManager({ platform: "win32" });
  selectionManager.lastTarget = { kind: "win-hwnd", id: "A001", exeName: "Code.exe" };
  const context = {
    _relayDesktopTarget: { clear() {} },
    clipboardManager: {
      focusWindowsCodexQuestion: async (hwnd) => {
        calls.push(["focus", hwnd]);
        armed = true;
        return { success: true, questionFocused: true };
      },
      hasWindowsCodexQuestionRoute: () => armed,
      clearWindowsCodexQuestionRoute: () => {
        armed = false;
        calls.push(["clear"]);
      },
      pasteTextToWindowsCodexQuestion: async (text, options) => {
        calls.push(["answer", text, options.pressEnterAfterTargetPaste]);
      },
    },
    selectionManager,
  };
  const handler = vm.runInNewContext(`(${callback})`, {
    process,
    isHermesCliTarget: () => false,
    isOrchestratorTarget: () => false,
    isRelayTarget: () => false,
    resolveAutoSubmitCommand: (text) =>
      text === "Clanker switch to codex" ? { action: "target" } : null,
    applyAutoSubmitCommand: () => ({ message: "Codex selected" }),
    applySmartSpacing: require("../../src/helpers/smartSpacing").applySmartSpacing,
    debugLogger: { info() {}, debug() {} },
  });
  assert.equal(
    (
      await handler.call(context, { sender: {} }, "Clanker answer question", {
        spokenCommandOnly: true,
      })
    ).questionFocused,
    true
  );
  assert.deepEqual(calls, [["focus", "A001"]]);
  assert.equal(
    (await handler.call(context, { sender: {} }, "A fixture answer", {})).questionAnswer,
    true
  );
  assert.deepEqual(calls.at(-1), ["answer", "A fixture answer ", false]);
  await handler.call(context, { sender: {} }, "Clanker switch to codex", {
    spokenCommandOnly: true,
  });
  assert.equal(armed, false);
  assert.deepEqual(calls.at(-1), ["clear"]);
});

test(
  "question IPC waits for actual target capture and preserves the selected window through one answer",
  { skip: process.platform !== "win32" },
  async (t) => {
    const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
    const callback = (
      source.match(/ipcMain\.handle\("paste-text", (async[\s\S]*?)\n {4}\}\);/)[1] + "\n}"
    ).replace("async (event, text, options) =>", "async function (event, text, options)");
    const clipboardManager = setup(t);
    const selectionManager = new SelectionManager({ clipboardManager, platform: "win32" });
    const calls = [];
    clipboardManager._findWindowsTargetWindowsByExe = async () => ["B002", "A001"];
    clipboardManager._runWindowsCodexQuestion = async (hwnd, options) => {
      calls.push([hwnd, options?.action || "focus", options?.identity]);
      return { success: true, identity: IDENTITY };
    };
    let answerOptions;
    clipboardManager.pasteText = async (text, options) => {
      assert.equal(text, "Fixture answer ");
      answerOptions = options;
      return clipboardManager.pasteWindows(null, options);
    };
    let finishCapture;
    selectionManager._probeTarget = () =>
      new Promise((resolve) => {
        finishCapture = resolve;
      });
    const capture = selectionManager.captureTarget();
    const handler = vm.runInNewContext(`(${callback})`, {
      process,
      isHermesCliTarget: () => false,
      isOrchestratorTarget: () => false,
      isRelayTarget: () => false,
      resolveAutoSubmitCommand: () => null,
      applySmartSpacing: require("../../src/helpers/smartSpacing").applySmartSpacing,
      debugLogger: { info() {}, debug() {} },
    });
    const context = { clipboardManager, selectionManager };
    const selected = handler.call(context, { sender: {} }, "Clanker answer question", {
      spokenCommandOnly: true,
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, [], "must wait for the in-flight capture");
    finishCapture({
      kind: "win-hwnd",
      id: "0xa001",
      exeName: "Code.exe",
      windowClass: "Chrome_WidgetWin_1",
    });
    await capture;
    assert.equal((await selected).questionFocused, true);
    assert.deepEqual(calls, [["A001", "focus", undefined]]);
    assert.equal(
      (
        await handler.call(context, { sender: {} }, "Fixture answer", {
          pressEnterAfterTargetPaste: true,
        })
      ).questionAnswer,
      true
    );
    assert.equal(answerOptions.pressEnterAfterTargetPaste, false);
    assert.deepEqual(calls, [
      ["A001", "focus", undefined],
      ["A001", "paste", IDENTITY],
    ]);
    assert.equal(clipboardManager.hasWindowsCodexQuestionRoute(), false);
    await assert.rejects(clipboardManager.pasteWindows(null, answerOptions), /selection changed/);
    assert.equal(calls.length, 2, "consumed answers must not be retried or fall back to chat");
  }
);

test("explicit Orchestrator target never pastes into a previous agent window", async () => {
  const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
  const callback = (
    source.match(/ipcMain\.handle\("paste-text", (async[\s\S]*?)\n {4}\}\);/)[1] + "\n}"
  ).replace("async (event, text, options) =>", "async function (event, text, options)");
  const calls = [];
  let question = null;
  const context = {
    _orchestratorTarget: {
      questionCount: () => (question ? 1 : 0),
      currentQuestion: () => question,
      submit: async (text, id) => {
        calls.push(["submit", text, id]);
        return { request_id: id };
      },
      answer: async (text) => {
        calls.push(["answer", text]);
        return "voice-1";
      },
    },
    clipboardManager: {
      hasWindowsCodexQuestionRoute: () => true,
      pasteTextToWindowsCodexQuestion: () => assert.fail("must not use Codex question field"),
      pasteText: () => assert.fail("must not paste into foreground window"),
    },
    selectionManager: {
      getWinTarget: () => assert.fail("Orchestrator must not inspect a previous window"),
    },
  };
  const handler = vm.runInNewContext(`(${callback})`, {
    process,
    isHermesCliTarget: () => false,
    isOrchestratorTarget: () => true,
    isRelayTarget: () => false,
    resolveAutoSubmitCommand: () => null,
    debugLogger: { warn() {}, info() {}, debug() {} },
  });
  assert.equal(
    (
      await handler.call(context, { sender: {} }, "Inspect this", {
        autoSubmitRequestId: "voice-1",
      })
    ).success,
    true
  );
  assert.deepEqual(calls, [["submit", "Inspect this", "voice-1"]]);
  question = { questionId: "question-1", text: "Which file?" };
  assert.equal((await handler.call(context, { sender: {} }, "main.py", {})).success, true);
  assert.deepEqual(calls.at(-1), ["answer", "main.py"]);
});

test("target switches disarm historical Relay questions without routing desktop dictation into them", async (t) => {
  const { RelayTarget } = require("../../src/helpers/relayTarget");
  const path = require("node:path");
  const directory = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "relay-question-switch-")
  );
  const sent = [];
  const target = new RelayTarget({
    statePath: path.join(directory, "state.json"),
    emit() {},
    read: () => [],
    send: async (message) => {
      sent.push(message);
      return { id: `user00000${sent.length}`, seq: sent.length };
    },
  });
  t.after(() => {
    clearInterval(target.timer);
    fs.rmSync(directory, { recursive: true, force: true });
  });
  target.pending["voice-old-question"] = {
    messageIds: ["user000000"],
    after: 1,
    question: { messageId: "relay000002", text: "Which day?", armed: false },
  };
  target.confirmQuestion();
  let relaySelected = true;
  const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
  const callback = (
    source.match(/ipcMain\.handle\("paste-text", (async[\s\S]*?)\n {4}\}\);/)[1] + "\n}"
  ).replace("async (event, text, options) =>", "async function (event, text, options)");
  const handler = vm.runInNewContext(`(${callback})`, {
    process,
    isHermesCliTarget: () => false,
    isOrchestratorTarget: () => false,
    isRelayTarget: () => relaySelected,
    resolveAutoSubmitCommand: (text) =>
      text.startsWith("Clanker switch to ")
        ? {
            action: "target",
            requested: text.slice("Clanker switch to ".length),
            target: { mode: text.endsWith("relay") ? "relay" : "vscode-codex-chat" },
          }
        : text === "Clanker clear target"
          ? { action: "off" }
          : null,
    applyAutoSubmitCommand: (command) => {
      relaySelected = command.requested === "relay";
      return { message: "Selected" };
    },
    debugLogger: { warn() {}, info() {}, debug() {} },
  });
  const desktopMessages = [];
  const context = {
    _relayTarget: target,
    _relayDesktopTarget: {
      async bind() {},
      clear() {},
      async submit(text, id) {
        desktopMessages.push([text, id]);
        return { success: true };
      },
    },
    clipboardManager: {
      clearWindowsCodexQuestionRoute() {},
      focusWindowsConfiguredCodexComposer: async () => {},
      hasWindowsCodexQuestionRoute: () => false,
      pasteText: () => assert.fail("must not paste a Relay request"),
    },
  };
  for (const command of ["Clanker switch to codex", "Clanker switch to relay"]) {
    assert.equal(
      (await handler.call(context, { sender: {} }, command, { spokenCommandOnly: true })).success,
      true
    );
  }
  assert.equal(target.answerableQuestion(), null);
  assert.equal(target.currentQuestion().text, "Which day?");
  await handler.call(context, { sender: {} }, "New project request", {
    autoSubmitRequestId: "voice-new-request",
  });
  assert.equal(
    sent.length,
    0,
    "desktop dictation must not write or answer historical mailbox entries"
  );
  assert.deepEqual(desktopMessages, [["New project request", "voice-new-request"]]);
  await handler.call(context, { sender: {} }, "Clanker answer question", {
    spokenCommandOnly: true,
  });
  assert.equal(target.answerableQuestion(), null);
  await handler.call(context, { sender: {} }, "Clanker clear target", { spokenCommandOnly: true });
  assert.equal(target.answerableQuestion(), null);
  assert.equal(target.currentQuestion().text, "Which day?");
  target.confirmQuestion();
  const originalSave = target.save;
  target.save = () => {
    throw new Error("disk unavailable");
  };
  const failed = await handler.call(context, { sender: {} }, "Clanker switch to codex", {
    spokenCommandOnly: true,
  });
  assert.equal(failed.blocked, true);
  assert.ok(
    target.answerableQuestion(),
    "failed persistence rolls arming back without changing the target"
  );
  target.save = originalSave;
});

test("explicit Relay desktop target never falls back to clipboard, Codex or mailbox delivery", async () => {
  const source = fs.readFileSync(require.resolve("../../src/helpers/ipcHandlers"), "utf8");
  const callback = (
    source.match(/ipcMain\.handle\("paste-text", (async[\s\S]*?)\n {4}\}\);/)[1] + "\n}"
  ).replace("async (event, text, options) =>", "async function (event, text, options)");
  const calls = [];
  let failing = false;
  const context = {
    _orchestratorTarget: {
      questionCount: () => assert.fail("Relay must not use the Orchestrator target"),
    },
    _relayTarget: {
      questionCount: () => assert.fail("must not inspect historical Relay questions"),
      submit: () => assert.fail("must not enqueue a passive mailbox request"),
      answer: () => assert.fail("must not answer a historical mailbox question"),
    },
    _relayDesktopTarget: {
      submit: async (text, id, options) => {
        if (failing) throw new Error("Relay window is unavailable");
        calls.push(["submit", text, id, options.send]);
        return {
          success: true,
          directTarget: "relay-desktop",
          requestId: id,
          deliveryState: "submitted",
          cloudReceipt: false,
        };
      },
    },
    clipboardManager: {
      hasWindowsCodexQuestionRoute: () => true,
      pasteTextToWindowsCodexQuestion: () => assert.fail("must not use Codex question field"),
      pasteText: () => assert.fail("must not paste into foreground window"),
      focusWindowsCodexQuestion: () => assert.fail("must not focus a Codex question"),
    },
    selectionManager: {
      getWinTarget: () => assert.fail("Relay must not inspect a previous window"),
    },
  };
  const handler = vm.runInNewContext(`(${callback})`, {
    process: { platform: "win32", env: {} },
    isHermesCliTarget: () => false,
    isOrchestratorTarget: () => false,
    isRelayTarget: () => true,
    resolveAutoSubmitCommand: () => null,
    debugLogger: { warn() {}, info() {}, debug() {} },
  });
  const sent = await handler.call(context, { sender: {} }, "Plan my afternoon", {
    autoSubmitRequestId: "voice-1",
  });
  assert.deepEqual(
    [sent.success, sent.directTarget, sent.requestId, sent.cloudReceipt],
    [true, "relay-desktop", "voice-1", false]
  );
  await handler.call(context, { sender: {} }, "Another request", {
    autoSubmitRequestId: "voice-2",
  });
  assert.deepEqual(calls.at(-1), ["submit", "Another request", "voice-2", true]);
  const asked = await handler.call(context, { sender: {} }, "Clanker answer question", {
    spokenCommandOnly: true,
  });
  assert.match(asked.message, /Reply directly by dictating/);
  await handler.call(context, { sender: {} }, "Friday", { pressEnterAfterTargetPaste: false });
  assert.deepEqual(calls.at(-1), ["submit", "Friday", undefined, false]);
  failing = true;
  const blocked = await handler.call(context, { sender: {} }, "Will this send?", {
    autoSubmitRequestId: "voice-3",
  });
  assert.deepEqual(
    [blocked.success, blocked.blocked, blocked.message],
    [false, true, "Relay window is unavailable"]
  );
});

test("renderer answer command discards its entire utterance on successful or failed focus", async () => {
  const source = fs.readFileSync(require.resolve("../../src/hooks/useAudioRecording"), "utf8");
  const callback = extractFunctionSource(source, "handleSpokenTranscriptCommand");
  for (const success of [true, false]) {
    const calls = [];
    const handler = vm.runInNewContext(`(${callback})`, {
      resolveSpokenTranscriptCommand: () => ({
        type: "answerQuestion",
        body: "should not be pasted",
      }),
      pendingSpokenCommandRef: { current: null },
      handsFreePausedRef: { current: false },
      speakFeedback: async () => {},
      window: {
        electronAPI: {
          pasteText: async (text, options) => {
            calls.push([text, options.spokenCommandOnly]);
            return { success };
          },
        },
      },
    });
    const result = await handler("should not be pasted Clanker answer question", {
      handsFreeSpokenCommands: true,
    });
    assert.equal(result.discard, true);
    assert.deepEqual(calls, [["Clanker answer question", true]]);
  }
});
