const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { EventEmitter } = require("node:events");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { CompletionNotifications } = require("../../src/helpers/completionNotifications");
const {
  createDiscordNotificationTransport,
  runDesktop,
} = require("../../src/helpers/discordNotificationTransport");

const contact = {
  success: true,
  alias: "self",
  userId: "123456789012345678",
  channelId: "234567890123456789",
  displayName: "Self",
};
const event = { id: "permission-integration", text: "Finished the work." };
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

function clipboardQueue() {
  const original = Module._load;
  const file = require.resolve("../../src/helpers/clipboard");
  delete require.cache[file];
  Module._load = function (request, parent, main) {
    if (request === "electron") return {};
    return original.call(this, request, parent, main);
  };
  let Clipboard;
  try {
    Clipboard = require(file);
  } finally {
    Module._load = original;
  }
  const manager = Object.create(Clipboard.prototype);
  manager.pasteQueue = Promise.resolve();
  return manager;
}

function controllerFixture(options = {}) {
  const manager = clipboardQueue();
  const effects = [];
  const state = { away: true, canSpeak: true, identity: contact };
  const service = new CompletionNotifications({
    load: () => null,
    save: () => {},
    resolveContact: () => state.identity,
    context: () => state,
    speak: async () => {
      effects.push("speech");
      return true;
    },
    transport: createDiscordNotificationTransport({
      serialize: (fn) => manager.runClipboardOperation(fn),
      openExternal: async () => {
        effects.push("open");
        await options.open?.();
      },
      wait: async () => {},
      desktop:
        options.desktop ||
        (async (payload, control) => {
          assert.equal(control.authorize("prepare_send"), true);
          effects.push(payload.action);
          return {
            success: true,
            receipt: `chat-messages-${contact.channelId}-456789012345678901`,
          };
        }),
    }),
  });
  service.configure({ mode: options.mode || "message", contactAlias: "self" });
  return { service, state, effects, manager };
}

const revocations = {
  Off: (f) => f.service.configure({ mode: "off" }),
  Home: (f) => {
    f.state.away = false;
  },
  identity: (f) => {
    f.state.identity = { ...contact, channelId: "345678901234567890" };
  },
  stopped: (f) => f.service.stop(),
};

for (const [name, revoke] of Object.entries(revocations)) {
  test(`controller and real clipboard queue reject ${name} after admission`, async () => {
    const f = controllerFixture();
    const gate = deferred();
    const blocker = f.manager.runClipboardOperation(() => gate.promise);
    f.service.submit(event);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.service.records[0].status, "sending");
    revoke(f);
    gate.resolve();
    await blocker;
    await f.service.running;
    assert.deepEqual(f.effects, []);
    assert.equal(f.service.records[0].status, "held");
    assert.equal(f.service.records[0].sentParts, 0);
  });

  test(`controller and transport reject ${name} while DM navigation is in flight`, async () => {
    const gate = deferred();
    const opened = deferred();
    const f = controllerFixture({
      open: () => {
        opened.resolve();
        return gate.promise;
      },
    });
    f.service.submit(event);
    await opened.promise;
    revoke(f);
    gate.resolve();
    await f.service.running;
    assert.deepEqual(f.effects, ["open"]);
    assert.equal(f.service.records[0].status, "held");
  });
}

test("Call to Busy revokes call authority but preserves current DM fallback authority", async () => {
  const actions = [];
  let f;
  f = controllerFixture({
    mode: "call",
    desktop: async (payload, control) => {
      actions.push(payload.action);
      if (payload.action === "call") {
        f.service.configure({ mode: "message" });
        assert.equal(control.authorize("prepare_call"), false);
        return { status: "unavailable", reason: "authorization_revoked" };
      }
      assert.equal(control.authorize("submit_message"), true);
      return { success: true, receipt: `chat-messages-${contact.channelId}-456789012345678901` };
    },
  });
  f.service.submit(event);
  await f.service.running;
  assert.deepEqual(actions, ["call", "send"]);
  assert.equal(f.service.records[0].status, "messaged");
  assert.equal(f.effects.includes("speech"), false);
});

test("navigation failure is certain, remains failed and is never automatically retried", async () => {
  let attempts = 0;
  const f = controllerFixture({
    open: async () => {
      attempts++;
      throw new Error("navigation unavailable");
    },
  });
  f.service.submit(event);
  await f.service.running;
  assert.equal(f.service.records[0].status, "failed");
  assert.equal(f.service.records[0].sentParts, 0);
  f.service.drain();
  await f.service.running;
  f.service.submit(event);
  await f.service.running;
  assert.equal(attempts, 1);
});

test("actual clipboard serializer admits a dictation paste between ringing probes", async () => {
  const manager = clipboardQueue();
  const ringing = deferred();
  const continueRing = deferred();
  const actions = [];
  const transport = createDiscordNotificationTransport({
    serialize: (fn) => manager.runClipboardOperation(fn),
    openExternal: async () => {},
    wait: async (ms) => {
      if (ms === 750) {
        ringing.resolve();
        await continueRing.promise;
      }
    },
    desktop: async ({ action }) => {
      actions.push(action);
      return action === "call"
        ? { started: true, status: "ringing", token: "connection" }
        : { status: "answered", token: "connection" };
    },
  });
  const call = transport.call(contact, {
    signal: new AbortController().signal,
    authorize: () => true,
  });
  await ringing.promise;
  let pasted = false;
  const paste = manager.runClipboardOperation(async () => {
    actions.push("paste");
    pasted = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  const proceededWhileRinging = pasted;
  continueRing.resolve();
  await Promise.all([call, paste]);
  assert.equal(proceededWhileRinging, true);
  assert.deepEqual(actions, ["call", "paste", "status"]);
});

// Simulated process only: exercise the actual JS protocol without a desktop.
function helperProcess(options = {}) {
  const stages = ["prepare_send", "set_draft", "submit_message"];
  let payload;
  let index = 0;
  const grants = [];
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.end = () => {};
  child.kill = () => {};
  const emit = (message) => child.stdout.emit("data", Buffer.from(JSON.stringify(message) + "\n"));
  const request = () => {
    options.beforeRequest?.(stages[index]);
    emit({
      kind: "authorize",
      operationId: payload.operationId,
      stage: options.badStage || stages[index],
    });
  };
  child.stdin.write = (data) => {
    const message = JSON.parse(data);
    if (!payload) {
      payload = message;
      queueMicrotask(request);
      return;
    }
    grants.push(message);
    queueMicrotask(() => {
      if (!message.allowed) {
        emit({ success: false, uncertain: false, reason: "authorization_revoked" });
        child.emit("close", 0);
      } else if (++index < stages.length) request();
      else {
        if (!options.loseReceipt) emit({ success: true });
        child.emit("close", 0);
      }
    });
  };
  return { child, grants };
}

for (const [name, revoke] of Object.entries(revocations)) {
  test(`fresh authority rejects ${name} at helper submit stage after navigation and drafting`, async () => {
    let f;
    const process = helperProcess({
      beforeRequest: (stage) => {
        if (stage === "submit_message") revoke(f);
      },
    });
    f = controllerFixture({
      desktop: (payload, control) =>
        runDesktop(payload, { ...control, platform: "win32", spawnImpl: () => process.child }),
    });
    f.service.submit(event);
    await f.service.running;
    assert.deepEqual(
      process.grants.map((grant) => grant.allowed),
      [true, true, false]
    );
    assert.equal(f.service.records[0].status, "held");
    assert.equal(f.service.records[0].sentParts, 0);
  });
}

test("helper protocol denies omitted, throwing and asynchronous authority", async () => {
  for (const authorize of [
    undefined,
    () => {
      throw new Error("gone");
    },
    async () => true,
  ]) {
    const p = helperProcess();
    const result = await runDesktop(
      { action: "send", text: "Done" },
      { platform: "win32", spawnImpl: () => p.child, authorize }
    );
    assert.equal(result.success, false);
    assert.deepEqual(
      p.grants.map((g) => g.allowed),
      [false]
    );
  }
});

test("helper protocol refuses skipped stages and preserves uncertain receipt without retry", async () => {
  const invalid = helperProcess({ badStage: "submit_message" });
  const result = await runDesktop(
    { action: "send" },
    {
      platform: "win32",
      spawnImpl: () => invalid.child,
      authorize: () => assert.fail("out-of-order request"),
    }
  );
  assert.equal(result.success, false);
  assert.equal(invalid.grants.length, 0);
  const missing = helperProcess({ loseReceipt: true });
  const lost = await runDesktop(
    { action: "send" },
    { platform: "win32", spawnImpl: () => missing.child, authorize: () => true }
  );
  assert.equal(lost.uncertain, true);
  assert.equal(missing.grants.length, 3);
});

test("helper cannot report a successful send without completing authorization stages", async () => {
  const p = helperProcess();
  p.child.stdin.write = () =>
    queueMicrotask(() => {
      p.child.stdout.emit("data", Buffer.from(JSON.stringify({ success: true }) + "\n"));
      p.child.emit("close", 0);
    });
  const result = await runDesktop(
    { action: "send" },
    { platform: "win32", spawnImpl: () => p.child, authorize: () => true }
  );
  assert.equal(result.success, false);
  assert.equal(result.uncertain, false);
});

test(
  "Windows production final-send functions reject focus and draft changes during tree refresh",
  { skip: process.platform !== "win32" },
  async () => {
    for (const scenario of [
      "normal",
      "foreground_changes_during_refresh",
      "composer_changes_during_refresh",
      "modifier_held",
      "draft_changes_during_refresh",
      "draft_case_changes_during_refresh",
    ]) {
      const result = await runDesktop(
        { action: "send", text: "Done", scenario },
        {
          authorize: () => true,
          spawnImpl: (_exe, _args, options) =>
            spawn(
              "powershell.exe",
              [
                "-NoProfile",
                "-NonInteractive",
                "-File",
                path.join(__dirname, "../fixtures/discord-notification-send-stage.ps1"),
              ],
              {
                ...options,
                env: {
                  ...process.env,
                  NOTIFICATION_HELPER_TEST: path.join(
                    __dirname,
                    "../../src/helpers/windows-discord-notification.ps1"
                  ),
                },
              }
            ),
        }
      );
      assert.equal(result.success, scenario === "normal", JSON.stringify({ scenario, result }));
      assert.equal(result.entered, scenario === "normal", scenario);
      if (scenario !== "normal") assert.equal(result.uncertain, false, scenario);
    }
  }
);

test(
  "Windows production authorization denies final-stage revocation without submitting",
  { skip: process.platform !== "win32" },
  async () => {
    const result = await runDesktop(
      { action: "send", text: "Done" },
      {
        authorize: (stage) => stage !== "submit_message",
        spawnImpl: (_exe, _args, options) =>
          spawn(
            "powershell.exe",
            [
              "-NoProfile",
              "-NonInteractive",
              "-File",
              path.join(__dirname, "../fixtures/discord-notification-send-stage.ps1"),
            ],
            {
              ...options,
              env: {
                ...process.env,
                NOTIFICATION_HELPER_TEST: path.join(
                  __dirname,
                  "../../src/helpers/windows-discord-notification.ps1"
                ),
              },
            }
          ),
      }
    );
    assert.equal(result.success, false);
    assert.equal(result.entered, false);
    assert.equal(result.uncertain, false);
    assert.equal(result.reason, "authorization_revoked");
  }
);

test(
  "Windows production authorization rejects expired and incorrectly bound grants",
  { skip: process.platform !== "win32" },
  async () => {
    for (const corrupt of [
      (grant) => {
        // Node and PowerShell can round the current millisecond differently.
        grant.expiresAt = Date.now() - 60_000;
      },
      (grant) => {
        grant.operationId = "00000000-0000-0000-0000-000000000000";
      },
      (grant) => {
        grant.stage = "set_draft";
      },
    ]) {
      const result = await runDesktop(
        { action: "send", text: "Done" },
        {
          authorize: () => true,
          spawnImpl: (_exe, _args, options) => {
            const child = spawn(
              "powershell.exe",
              [
                "-NoProfile",
                "-NonInteractive",
                "-File",
                path.join(__dirname, "../fixtures/discord-notification-send-stage.ps1"),
              ],
              {
                ...options,
                env: {
                  ...process.env,
                  NOTIFICATION_HELPER_TEST: path.join(
                    __dirname,
                    "../../src/helpers/windows-discord-notification.ps1"
                  ),
                },
              }
            );
            const write = child.stdin.write.bind(child.stdin);
            child.stdin.write = (data) => {
              const grant = JSON.parse(data);
              if (grant.kind === "authorization" && grant.stage === "submit_message")
                corrupt(grant);
              return write(JSON.stringify(grant) + "\n");
            };
            return child;
          },
        }
      );
      assert.equal(result.success, false);
      assert.equal(result.entered, false);
      assert.equal(result.uncertain, false);
      assert.equal(result.reason, "authorization_unavailable");
    }
  }
);

test(
  "expired helper grant records a transport failure, not a notification policy hold",
  { skip: process.platform !== "win32" },
  async () => {
    const f = controllerFixture({
      desktop: (payload, control) =>
        runDesktop(payload, {
          ...control,
          spawnImpl: (_exe, _args, options) => {
            const child = spawn(
              "powershell.exe",
              [
                "-NoProfile",
                "-NonInteractive",
                "-File",
                path.join(__dirname, "../fixtures/discord-notification-send-stage.ps1"),
              ],
              {
                ...options,
                env: {
                  ...process.env,
                  NOTIFICATION_HELPER_TEST: path.join(
                    __dirname,
                    "../../src/helpers/windows-discord-notification.ps1"
                  ),
                },
              }
            );
            const write = child.stdin.write.bind(child.stdin);
            child.stdin.write = (data) => {
              const grant = JSON.parse(data);
              if (grant.kind === "authorization" && grant.stage === "submit_message")
                grant.expiresAt = Date.now() - 60_000;
              return write(JSON.stringify(grant) + "\n");
            };
            return child;
          },
        }),
    });
    f.service.submit(event);
    await f.service.running;
    assert.equal(f.service.records[0].status, "failed");
    assert.equal(f.service.records[0].reason, "message_not_verified");
    assert.equal(f.service.records[0].sentParts, 0);
  }
);
