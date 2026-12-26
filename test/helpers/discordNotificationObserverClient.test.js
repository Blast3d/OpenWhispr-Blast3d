const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { spawn } = require("node:child_process");
const {
  createDiscordNotificationTransport,
  startDesktopObserver,
} = require("../../src/helpers/discordNotificationTransport");

const contact = {
  userId: "123456789012345678",
  channelId: "234567890123456789",
  displayName: "Self",
};
const flush = () => new Promise((resolve) => setImmediate(resolve));

function fakeObserverProcess() {
  const children = [];
  const spawnImpl = (command, args) => {
    const child = new EventEmitter();
    child.command = command;
    child.args = args;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.writes = [];
    child.ended = false;
    child.killed = false;
    child.stdin = Object.assign(new EventEmitter(), {
      write: (data) => child.writes.push(String(data)),
      end: (data) => {
        if (data !== undefined) child.writes.push(String(data));
        child.ended = true;
      },
    });
    child.kill = () => {
      child.killed = true;
    };
    child.say = (value) =>
      child.stdout.emit("data", Buffer.from(JSON.stringify(value) + "\n", "utf8"));
    child.requests = () => child.writes.slice(1).map((line) => JSON.parse(line));
    children.push(child);
    return child;
  };
  return { children, spawnImpl };
}

test("observer client binds the helper protocol and serves fresh status requests", async () => {
  const fake = fakeObserverProcess();
  const observer = startDesktopObserver(
    { contact, senderDisplayName: "Sender" },
    { spawnImpl: fake.spawnImpl, platform: "win32" }
  );
  const child = fake.children[0];
  assert.equal(child.command, "powershell.exe");
  assert.ok(child.args.includes("-STA"));
  const start = JSON.parse(child.writes[0]);
  assert.equal(start.action, "observe");
  assert.match(start.operationId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(start.contact, contact);
  assert.equal(start.senderDisplayName, "Sender");
  assert.equal(child.ended, false, "stdin stays open for later requests");

  const first = observer.status();
  await flush();
  assert.deepEqual(child.requests(), [], "no request before the ready line");
  child.say({ kind: "observer_ready", operationId: start.operationId });
  await flush();
  assert.deepEqual(child.requests(), [{ kind: "status", requestId: "1" }]);
  child.say({ kind: "status", requestId: "1", result: { status: "ringing", token: "a" } });
  assert.deepEqual(await first, { status: "ringing", token: "a" });

  const second = observer.status();
  await flush();
  assert.deepEqual(child.requests().at(-1), { kind: "status", requestId: "2" });
  child.say({ kind: "status", requestId: "2", result: { status: "answered", token: "a" } });
  assert.deepEqual(await second, { status: "answered", token: "a" });
  assert.equal(observer.alive, true);

  observer.close();
  assert.equal(observer.alive, false);
  assert.deepEqual(child.requests().at(-1), { kind: "exit" });
  assert.equal(child.ended, true);
  assert.equal(await observer.status(), null, "a closed observer falls back to one-shot reads");
});

test("observer client fails closed on protocol violations, exit and wrong identity", async () => {
  const cases = [
    (child, start) => child.say({ kind: "observer_ready", operationId: "wrong" + start.slice(5) }),
    (child) => child.say({ success: false, status: "unavailable", errorCode: "verify_window" }),
    (child) => child.stdout.emit("data", Buffer.from("not json\n")),
    (child) => child.emit("close", 1),
  ];
  for (const breakIt of cases) {
    const fake = fakeObserverProcess();
    const observer = startDesktopObserver(
      { contact },
      { spawnImpl: fake.spawnImpl, platform: "win32" }
    );
    const child = fake.children[0];
    const pending = observer.status();
    breakIt(child, JSON.parse(child.writes[0]).operationId);
    assert.equal(await pending, null);
    assert.equal(observer.alive, false);
  }

  const fake = fakeObserverProcess();
  const observer = startDesktopObserver(
    { contact },
    { spawnImpl: fake.spawnImpl, platform: "win32" }
  );
  const child = fake.children[0];
  child.say({ kind: "observer_ready", operationId: JSON.parse(child.writes[0]).operationId });
  const mismatched = observer.status();
  await flush();
  child.say({ kind: "status", requestId: "99", result: { status: "answered" } });
  assert.equal(await mismatched, null, "a response to another request is a protocol failure");
  assert.equal(child.killed, true);
});

test("observer request timeout matches a timed-out one-shot helper and retires the observer", async () => {
  const fake = fakeObserverProcess();
  const observer = startDesktopObserver(
    { contact },
    { spawnImpl: fake.spawnImpl, platform: "win32", requestTimeoutMs: 20 }
  );
  const child = fake.children[0];
  child.say({ kind: "observer_ready", operationId: JSON.parse(child.writes[0]).operationId });
  assert.deepEqual(await observer.status(), {
    success: false,
    uncertain: false,
    status: "unavailable",
  });
  assert.equal(child.killed, true);
  assert.equal(observer.alive, false);
});

test("a slow observer start does not hold a check, and other platforms never spawn", async () => {
  const fake = fakeObserverProcess();
  const observer = startDesktopObserver(
    { contact },
    { spawnImpl: fake.spawnImpl, platform: "win32", readyWaitMs: 20 }
  );
  assert.equal(await observer.status(), null);
  assert.equal(observer.alive, true, "the observer can still become ready for a later check");
  observer.close();

  const spawned = [];
  const other = startDesktopObserver(
    { contact },
    { spawnImpl: () => spawned.push(1), platform: "linux" }
  );
  assert.equal(other.alive, false);
  assert.equal(await other.status(), null);
  assert.deepEqual(spawned, []);
});

function fakeObserver(script = []) {
  const created = [];
  const factory = (options) => {
    const client = {
      options,
      alive: true,
      requests: 0,
      closed: 0,
      async status() {
        this.requests++;
        const next = script.shift();
        return typeof next === "function" ? next() : (next ?? null);
      },
      close() {
        this.alive = false;
        this.closed++;
      },
    };
    created.push(client);
    return client;
  };
  return { created, factory };
}

function transportFixture({ states = [], observer, desktopOverride } = {}) {
  let time = 0;
  let locked = false;
  let queue = Promise.resolve();
  const actions = [];
  const waits = [];
  const transport = createDiscordNotificationTransport({
    openExternal: async () => {},
    serialize: (fn) => {
      const result = queue.then(async () => {
        locked = true;
        try {
          return await fn();
        } finally {
          locked = false;
        }
      });
      queue = result.catch(() => {});
      return result;
    },
    desktop: async (payload) => {
      assert.equal(locked, true);
      actions.push(payload.action);
      if (desktopOverride) return desktopOverride(payload);
      return states.shift() || { status: "ringing", token: "a" };
    },
    observeDesktop: observer?.factory,
    wait: async (ms) => {
      waits.push(ms);
      time += ms;
    },
    now: () => time,
    ringTimeoutMs: 5000,
  });
  return { transport, actions, waits, isLocked: () => locked };
}

test("ring polls use the warm observer with short spacing and keep it for an answered call", async () => {
  const observer = fakeObserver([
    { status: "ringing", token: "a" },
    { status: "answered", token: "a" },
  ]);
  const f = transportFixture({
    states: [{ status: "ringing", started: true, token: "a" }],
    observer,
  });
  const result = await f.transport.call(contact, {
    signal: new AbortController().signal,
    authorize: () => true,
  });
  assert.equal(result.status, "answered");
  assert.deepEqual(f.actions, ["call"], "only the call itself used a one-shot helper");
  assert.deepEqual(
    f.waits.filter((ms) => ms !== 900),
    [250, 250]
  );
  assert.equal(observer.created.length, 1);
  assert.deepEqual(observer.created[0].options, { contact, senderDisplayName: "" });
  assert.equal(observer.created[0].closed, 0, "answered calls keep the observer");

  const verified = await f.transport.verifyCall(contact, {
    token: "a",
    signal: new AbortController().signal,
    authorize: () => true,
  });
  assert.equal(verified.status, "ringing", "the next scripted fresh observation is returned");
  assert.equal(observer.created[0].requests, 3);
  f.transport.endCall();
  assert.equal(observer.created[0].closed, 1);
});

test("a failed observer read falls back to a one-shot helper read", async () => {
  const observer = fakeObserver([null]);
  const f = transportFixture({
    states: [
      { status: "ringing", started: true, token: "a" },
      { status: "answered", token: "a" },
    ],
    observer,
  });
  const result = await f.transport.call(contact, {
    signal: new AbortController().signal,
    authorize: () => true,
  });
  assert.equal(result.status, "answered");
  assert.deepEqual(f.actions, ["call", "status"]);
  assert.deepEqual(
    f.waits.filter((ms) => ms !== 900),
    [250]
  );
});

test("without a live observer, ring polls keep the original spacing", async () => {
  const observer = fakeObserver();
  const create = observer.factory;
  observer.factory = (options) => Object.assign(create(options), { alive: false });
  const f = transportFixture({
    states: [
      { status: "ringing", started: true, token: "a" },
      { status: "answered", token: "a" },
    ],
    observer,
  });
  const result = await f.transport.call(contact, {
    signal: new AbortController().signal,
    authorize: () => true,
  });
  assert.equal(result.status, "answered");
  assert.deepEqual(f.actions, ["call", "status"]);
  assert.deepEqual(
    f.waits.filter((ms) => ms !== 900),
    [750]
  );
});

test("unanswered, unavailable and denied calls release the observer", async () => {
  for (const [states, authorize, expected] of [
    [[{ status: "ringing", started: true, token: "a" }], () => true, "unanswered"],
    [[{ status: "unavailable" }], () => true, "unavailable"],
  ]) {
    const observer = fakeObserver(Array(40).fill({ status: "ringing", token: "a" }));
    const f = transportFixture({ states, observer });
    const result = await f.transport.call(contact, {
      signal: new AbortController().signal,
      authorize,
    });
    assert.equal(result.status, expected);
    assert.equal(observer.created[0].closed, 1);
  }
  const observer = fakeObserver();
  const f = transportFixture({ observer });
  const result = await f.transport.call(contact, {
    signal: new AbortController().signal,
    authorize: (stage) => stage !== "queue_acquired",
  });
  assert.equal(result.reason, "authorization_revoked");
  assert.equal(observer.created.length, 0, "no observer starts without queue authorization");
});

test("observer reads hold the shared desktop lock like one-shot reads", async () => {
  let probe = () => null;
  const locks = [];
  const observer = fakeObserver([
    () => {
      locks.push(probe());
      return { status: "answered", token: "a" };
    },
  ]);
  const f = transportFixture({
    states: [{ status: "ringing", started: true, token: "a" }],
    observer,
  });
  probe = f.isLocked;
  await f.transport.call(contact, { signal: new AbortController().signal, authorize: () => true });
  assert.deepEqual(locks, [true]);
});

test("a different contact never reuses the call observer", async () => {
  const observer = fakeObserver([{ status: "answered", token: "a" }]);
  const f = transportFixture({
    states: [{ status: "ringing", started: true, token: "a" }],
    observer,
  });
  await f.transport.call(contact, { signal: new AbortController().signal, authorize: () => true });
  const other = { ...contact, channelId: "345678901234567890" };
  const verified = await f.transport.verifyCall(other, {
    token: "a",
    signal: new AbortController().signal,
    authorize: () => true,
  });
  assert.equal(verified.status, "unavailable", "another contact cannot inherit a live pickup");
  assert.equal(verified.reason, "connection_changed");
  assert.deepEqual(f.actions, ["call", "status"]);
  assert.equal(observer.created[0].requests, 1);
});

test("verifyCall keeps token and permission checks around observer reads", async () => {
  const observer = fakeObserver([
    { status: "answered", token: "a" },
    { status: "answered", token: "b" },
    { status: "answered", token: "a" },
  ]);
  const f = transportFixture({ states: [{ status: "answered", token: "a" }], observer });
  await f.transport.call(contact, { signal: new AbortController().signal, authorize: () => true });
  assert.equal(observer.created[0].closed, 0);
  const check = (authorize = () => true) =>
    f.transport.verifyCall(contact, {
      token: "a",
      signal: new AbortController().signal,
      authorize,
    });
  assert.equal((await check()).status, "answered");
  assert.equal((await check()).reason, "connection_changed");
  let allowed = true;
  const revoked = check(() => {
    const value = allowed;
    allowed = false;
    return value;
  });
  assert.equal((await revoked).reason, "authorization_revoked");
});

test("only the real desktop helper enables the persistent observer by default", async () => {
  const actions = [];
  const transport = createDiscordNotificationTransport({
    openExternal: async () => {},
    serialize: (fn) => fn(),
    desktop: async (payload) => {
      actions.push(payload.action);
      return payload.action === "call"
        ? { status: "ringing", started: true, token: "a" }
        : { status: "answered", token: "a" };
    },
    wait: async () => {},
    now: () => 0,
  });
  await transport.call(contact, { signal: new AbortController().signal, authorize: () => true });
  assert.deepEqual(actions, ["call", "status"], "injected helpers keep one-shot reads");
});

test(
  "helper authorization timeout is real on a redirected stdin pipe",
  { skip: process.platform !== "win32" },
  async () => {
    const source = fs.readFileSync(
      path.join(__dirname, "../../src/helpers/windows-discord-notification.ps1"),
      "utf8"
    );
    const reader = source.match(/^\$script:stdin = .*$/m)?.[0];
    const authorize = source.match(
      /function Authorize\(\[string\]\$effect\) \{[\s\S]*?\r?\n\}/
    )?.[0];
    assert.ok(reader && authorize, "production stdin reader and Authorize are required");
    const script = `
      $ErrorActionPreference='Stop'
      ${reader}
      $payload=[pscustomobject]@{operationId='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'}
      ${authorize}
      $watch=[Diagnostics.Stopwatch]::StartNew()
      try { Authorize 'prepare_call'; 'granted' } catch { 'refused:' + $_.Exception.Message + ':' + $watch.ElapsedMilliseconds }
    `;
    const started = Date.now();
    const output = await new Promise((resolve) => {
      const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let text = "";
      child.stdout.on("data", (data) => (text += data.toString("utf8")));
      child.on("close", () => resolve(text));
      // Keep stdin open without answering, as a stalled parent would.
      setTimeout(() => child.stdin.end(), 15000).unref();
    });
    const elapsed = Date.now() - started;
    assert.match(output, /"kind":"authorize"/);
    assert.match(output, /refused:Authorization timed out:\d+/);
    assert.ok(elapsed < 12000, `timed out after ${elapsed} ms instead of waiting for stdin`);
  }
);
