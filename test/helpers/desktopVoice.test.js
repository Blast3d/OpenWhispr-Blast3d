const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { setTimeout: delay } = require("node:timers/promises");
const { createDesktopVoice } = require("../../src/helpers/desktopVoice");
const { createDesktopVoiceWorker } = require("../../src/helpers/desktopVoiceWorker");
const {
  resolveSpokenTranscriptCommand,
  shouldStopForSpokenPreviewCommand,
} = require("../../src/helpers/spokenCommands");

function setup(t, overrides = {}) {
  const calls = [];
  const frames = [];
  const items = ["Options", "General", "Search", "Send", "Delete account"];
  const frame = {
    ok: true,
    window: "A",
    controls: items.map((label, i) => ({
      label,
      id: String(i),
      key: String(i),
      role: i === 2 ? "Edit" : "Button",
      x: i * 100,
      y: 20,
      width: 100,
      height: 30,
    })),
  };
  const worker = {
    async start() {},
    stop() {},
    async request(op) {
      calls.push(op);
      return op.kind === "inspect" ? structuredClone(frame) : { ok: true };
    },
  };
  const overlay = {
    async show(_, selected, mode) {
      frames.push([mode, selected]);
      return true;
    },
    hide() {
      frames.push(["hidden"]);
    },
    destroy() {},
  };
  const service = createDesktopVoice({ worker, overlay, ...overrides });
  service.setEnabled(true);
  t.after(() => service.destroy());
  const issue = (body, captureId = randomUUID(), kind = "execute") =>
    service.handle({ kind, body, captureId });
  const actions = () => calls.filter((c) => c.kind === "act");
  return { service, issue, actions, calls, worker, overlay, frame, frames };
}

test("desktop is reserved even with malformed or suffix commands; no automatic preview stop", () => {
  for (const text of [
    "Clanker desktop",
    "Clanker, desktop click 2",
    "CLANKER. Desktop, show controls.",
    "Clanker desktop type Send to VS Code into Search",
    "Clanker desktop unknown Clanker switch to Chrome",
  ]) {
    const parsed = resolveSpokenTranscriptCommand(text);
    assert.equal(parsed.type, "desktop");
    assert.equal(shouldStopForSpokenPreviewCommand(parsed), false);
    assert.equal(parsed.body, "");
  }
  assert.equal(
    resolveSpokenTranscriptCommand("Clanker deskop click number two").commandText,
    "click number two"
  );
  for (const text of [
    "Clanker desk top click X",
    "Clanker destkop click X",
    "Clanker click Options",
    "Plank her deskop click number two",
    "Planker desktop show controls",
  ]) {
    assert.equal(resolveSpokenTranscriptCommand(text)?.type, "unrecognizedCommand", text);
  }
  assert.notEqual(resolveSpokenTranscriptCommand("desktop click Options")?.type, "desktop");
  assert.equal(resolveSpokenTranscriptCommand("Clanker message desktop hi").contactMessage, true);
});

test("disabled session, unavailable escape and unknown commands have no native effects", async (t) => {
  const { issue, service, actions, calls } = setup(t, { setActive: () => false });
  service.setEnabled(false);
  assert.equal((await issue("click Options")).error, "disabled");
  assert.equal(calls.length, 0);
  service.setEnabled(true);
  assert.equal((await issue("click Options")).error, "shortcut");
  assert.equal((await issue("open shell")).error, "invalid");
  assert.deepEqual(actions(), []);
});

test("a single read overlaps revised previews, only the final controls the click, no duplicate", async (t) => {
  const { issue, actions, calls, frames } = setup(t);
  const id = randomUUID();
  await issue("click Options", id, "preview");
  await issue("click General", id, "preview");
  assert.deepEqual(actions(), []);
  assert.deepEqual(frames.at(-1), ["preview", "1"]);
  assert.equal((await issue("click General", id)).ok, true);
  assert.equal((await issue("click General", id)).ok, false);
  assert.equal(calls.length, 2);
  assert.deepEqual(actions(), [{ kind: "act", window: "A", verb: "click", id: "1", text: "" }]);
});

test("Escape, session disable, late resolution or cancellation cannot resurrect an intent", async (t) => {
  for (const mode of ["escape", "disable", "cancel"]) {
    const { issue, worker, frame, service, frames } = setup(t);
    const read = Promise.withResolvers();
    let count = 0;
    worker.request = () => {
      count++;
      return read.promise;
    };
    const id = randomUUID();
    const preview = issue("click Options", id, "preview");
    const execution = issue("click Options", id);
    if (mode === "escape") service.cancel();
    if (mode === "disable") service.setEnabled(false);
    if (mode === "cancel") await issue("", id, "cancel");
    read.resolve(frame);
    assert.equal((await preview).ok, false);
    assert.equal((await execution).ok, false);
    assert.equal((await issue("click Options", id)).ok, false);
    assert.equal(count, 1);
    assert.equal(
      frames.some(([mode]) => mode !== "hidden"),
      false
    );
  }
});

test("show preview can warm a hidden overlay but only a confirmed show can issue numbers", async (t) => {
  const { issue, overlay, frames, actions, frame } = setup(t);
  const warm = [];
  overlay.warm = (items) => warm.push(items);
  const id = randomUUID();
  assert.ok((await issue("show controls", id, "preview")).ok);
  assert.deepEqual(warm, [frame.controls]);
  assert.ok(frames.every(([mode]) => mode === "hidden"));
  assert.equal((await issue("click number two", id)).error, "stale");
  assert.deepEqual(actions(), []);
});

test("numbers must refer to the same displayed control on the same window", async (t) => {
  for (const change of [
    "window",
    "restart",
    "identity",
    "move",
    "insert",
    "hidden",
    "expired",
    "noOverlay",
  ]) {
    let now = 0;
    const { issue, actions, frame, overlay } = setup(t, { now: () => now });
    if (change !== "noOverlay") assert.equal((await issue("show controls")).ok, true);
    if (change === "window") frame.window = "B";
    if (change === "restart") frame.generation = 2;
    if (change === "identity") frame.controls[1].key = "replacement";
    if (change === "move") frame.controls[1].x++;
    if (change === "insert") frame.controls.unshift({ ...frame.controls[1] });
    if (change === "expired") now = 21000;
    if (change === "hidden") overlay.hasNumber = () => false;
    assert.equal((await issue("click number two")).error, "stale", change);
    assert.deepEqual(actions(), []);
  }
});

test("numbering is single-use and cannot bypass the control blocklist", async (t) => {
  const { issue, actions } = setup(t);
  await issue("show controls");
  assert.equal((await issue("click 4")).ok, false);
  assert.deepEqual(actions(), []);
  await issue("show controls");
  assert.equal((await issue("click 2")).ok, true);
  assert.equal((await issue("click 2")).ok, false);
  assert.deepEqual(
    actions().map((c) => c.id),
    ["1"]
  );
});

test("partial scans cannot establish a unique name or scroll region, but painted numbers work", async (t) => {
  const { issue, frame, actions, frames } = setup(t);
  frame.limited = true;
  const id = randomUUID();
  await issue("click General", id, "preview");
  assert.equal(
    frames.some(([mode]) => mode === "preview"),
    false
  );
  assert.equal((await issue("click General", id)).error, "limited");
  // Numbers cannot pick a scroll region, so the reply must not suggest them.
  for (const body of ["scroll down", "scroll up", "scroll down then click Options"]) {
    const result = await issue(body);
    assert.equal(result.error, "scrollLimited", body);
    assert.doesNotMatch(result.message, /number/i);
  }
  assert.deepEqual(actions(), []);
  assert.ok((await issue("show controls")).ok);
  assert.ok((await issue("click number two")).ok);
  assert.deepEqual(
    actions().map((op) => op.id),
    ["1"]
  );
});

test("a changed toolbar button loses its badge while an unrelated target keeps its number", async (t) => {
  for (const pick of [1, 2]) {
    const { issue, actions, frame, overlay } = setup(t, { refreshMs: 5 });
    const redraw = Promise.withResolvers();
    overlay.show = async (_controls, _selected, _mode, removed) => {
      if (removed) redraw.resolve([...removed]);
      return true;
    };
    assert.ok((await issue("show controls")).ok);
    frame.controls[0].label = "Updated";
    const keepAlive = setTimeout(() => redraw.reject(new Error("No overlay refresh")), 1000);
    try {
      assert.deepEqual(await redraw.promise, [1]);
    } finally {
      clearTimeout(keepAlive);
    }
    frame.controls[0].label = "Options"; // That number must stay retired.
    const result = await issue("click number " + pick);
    assert.equal(result.ok, pick === 2);
    assert.deepEqual(
      actions().map((op) => op.id),
      pick === 2 ? ["1"] : []
    );
  }
});

test("monitor removes stale badges and never takes action", async (t) => {
  const { issue, frame, frames, actions } = setup(t, { refreshMs: 5 });
  assert.ok((await issue("show controls")).ok);
  frame.window = "B";
  await delay(30);
  assert.deepEqual(frames.at(-1), ["hidden"]);
  assert.deepEqual(actions(), []);
});

test("point is read-only, private content stays out of status, later steps rescan", async (t) => {
  const { issue, actions, service, calls, frames } = setup(t);
  assert.equal((await issue("point to General")).ok, true);
  assert.deepEqual(frames.at(-1), ["point", "1"]);
  assert.deepEqual(actions(), []);
  assert.equal((await issue("click Options then type Private Text into Search")).ok, true);
  assert.deepEqual(
    calls.map((c) => c.kind),
    ["inspect", "inspect", "act", "inspect", "act"]
  );
  assert.deepEqual(
    actions().map(({ verb, text }) => [verb, text]),
    [
      ["click", ""],
      ["type", "Private Text"],
    ]
  );
  assert.doesNotMatch(JSON.stringify(service.status()), /Search|Private|Text|Options/);
});

test("multi-step commands stop on foreground change, Escape or unconfirmed action", async (t) => {
  for (const reason of ["cancel", "window", "unconfirmed"]) {
    const { issue, actions, frame, worker, service } = setup(t);
    const request = worker.request;
    worker.request = async (op) => {
      const result = await request(op);
      if (op.kind === "act") {
        if (reason === "cancel") service.cancel();
        if (reason === "window") frame.window = "B";
        if (reason === "unconfirmed") return { ok: false, error: "unavailable" };
      }
      return result;
    };
    assert.equal((await issue("click Options then click General")).ok, false);
    assert.equal(actions().length, 1);
  }
});

test("wait for a delayed second control without replaying the first step or crossing user input", async (t) => {
  for (const interrupted of [false, true]) {
    const { issue, actions, worker } = setup(t);
    const request = worker.request;
    let reads = 0;
    worker.request = async (op) => {
      const result = await request(op);
      if (op.kind === "inspect") {
        reads++;
        result.inputStamp = interrupted && reads > 1 ? 2 : 1;
        if (reads < 3) result.controls = result.controls.slice(0, 1);
      }
      return result;
    };
    const result = await issue("click Options then click General");
    assert.equal(result.ok, !interrupted);
    assert.deepEqual(
      actions().map((c) => c.id),
      interrupted ? ["0"] : ["0", "1"]
    );
  }
});

test("a dead or timed-out native worker cannot reissue a click or furnish a stale result", async () => {
  const children = [];
  const launch = () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      kill() {
        this.killed = true;
      },
    });
    children.push(child);
    queueMicrotask(() => child.stdout.write('{"ok":true}\n'));
    return child;
  };
  const worker = createDesktopVoiceWorker({ launch, timeout: 15 });
  assert.equal((await worker.request({ kind: "inspect" })).ok, false);
  assert.ok(children[0].killed);
  assert.equal((await worker.request({ kind: "act", verb: "click" })).ok, false);
  assert.equal(children.length, 1);
  await worker.start();
  const next = worker.request({ kind: "inspect" });
  await Promise.resolve();
  children[0].stdout.write('{"ok":true,"window":"stale"}\n');
  children[1].stdout.write('{"ok":true,"window":"new"}\n');
  assert.equal((await next).window, "new");
  worker.stop();
});
