const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { parse } = require("espree");
const { createHash } = require("node:crypto");
const { HandsFreeSession } = require("../../src/helpers/handsFreeSession");
const { FeedState } = require("../../tools/vscode-voice-visualizer/src/feedState");

const read = (file) => fs.readFileSync(require.resolve(file), "utf8");
const ast = (source) => parse(source, { ecmaVersion: "latest", sourceType: "module", range: true });
function findOne(tree, predicate) {
  const matches = [];
  function visit(node) {
    if (!node || typeof node.type !== "string") return;
    if (predicate(node)) matches.push(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object") visit(value);
    }
  }
  visit(tree);
  assert.equal(matches.length, 1);
  return matches[0];
}

const speechSource = read("../../src/helpers/speechFeedback");
const speechAst = ast(speechSource);
const normalizerNode = findOne(
  speechAst,
  (node) => node.type === "FunctionDeclaration" && node.id.name === "normalizeSpeechSpeaker"
);
const kindNode = findOne(
  speechAst,
  (node) =>
    node.type === "VariableDeclaration" &&
    node.declarations.some((item) => item.id.name === "SPEAKER_KIND")
);
const normalize = vm.runInNewContext(
  `${speechSource.slice(...kindNode.range)}; (${speechSource.slice(...normalizerNode.range)})`,
  { createHash }
);

test("helper keys prefer stable provider/session identity, then name, then one bounded legacy identity", () => {
  const helper = {
    speakerRole: "helper",
    speakerKind: "codex",
    helperSessionId: " child-1 ",
    speakerName: "Echo",
  };
  const first = normalize(helper);
  assert.match(first.speakerId, /^helper:[a-f0-9]{64}$/);
  assert.equal(first.speakerId, normalize({ ...helper, speakerName: "Renamed" }).speakerId);
  assert.notEqual(first.speakerId, normalize({ ...helper, helperSessionId: "child-2" }).speakerId);
  assert.notEqual(first.speakerId, normalize({ ...helper, speakerKind: "claude-code" }).speakerId);
  assert.equal(first.helperSessionId, "child-1");
  assert.equal(first.speakerName, "Echo");
  const dispatched = `orchestrator:${"c".repeat(32)}`;
  for (const speakerKind of ["codex", "claude-code", "antigravity"])
    assert.equal(
      normalize({ ...helper, helperSessionId: dispatched, speakerKind }).speakerId,
      dispatched
    );
  const named = normalize({ speakerRole: "helper", speakerKind: "codex", speakerName: " Echo " });
  assert.equal(
    named.speakerId,
    normalize({ speakerRole: "helper", speakerKind: "codex", speakerName: "Echo" }).speakerId
  );
  assert.notEqual(first.speakerId, named.speakerId);
  assert.equal(normalize({ speakerRole: "helper" }).speakerId, "helper:unknown");
  assert.equal(
    normalize({ speakerRole: "helper", speakerKind: "claude-code" }).speakerId,
    "helper:unknown"
  );
});

test("oversized, nonstring and control-bearing identities are discarded rather than truncated into a false identity", () => {
  for (const value of [null, 3, {}, "x".repeat(513), "unsafe\nidentity", "unsafe\u0000identity"]) {
    const normalized = normalize({
      speakerRole: "helper",
      helperSessionId: value,
      speakerName: "Echo",
      speakerKind: "codex",
    });
    assert.equal(normalized.helperSessionId, undefined);
    assert.equal(
      normalized.speakerId,
      normalize({ speakerRole: "helper", speakerName: "Echo", speakerKind: "codex" }).speakerId
    );
  }
  assert.notEqual(
    normalize({ speakerRole: "helper", helperSessionId: "x".repeat(512) }).speakerId,
    "helper:unknown"
  );
  for (const name of ["x".repeat(81), "unsafe\u007fname", {}, null]) {
    const normalized = normalize({
      speakerRole: "helper",
      speakerName: name,
      speakerId: "helper:forged",
    });
    assert.equal(normalized.speakerId, "helper:unknown");
    assert.equal(normalized.speakerName, undefined);
  }
  const main = normalize({
    speakerRole: "main",
    speakerKind: "codex",
    speakerName: "Echo",
    helperSessionId: "child",
    speakerId: "forged",
  });
  assert.equal(main.speakerRole, "main");
  assert.equal(main.speakerKind, "codex");
  assert.equal(main.speakerId, undefined);
  assert.equal(main.helperSessionId, undefined);
  assert.equal(main.speakerName, undefined);
});

test("the actual speak-text IPC callback prefers the stored reading identity and cannot turn main readback into a helper", async () => {
  const source = read("../../src/helpers/ipcHandlers");
  const node = findOne(
    ast(source),
    (item) =>
      item.type === "CallExpression" &&
      item.callee.type === "MemberExpression" &&
      item.callee.object.name === "ipcMain" &&
      item.callee.property.name === "handle" &&
      item.arguments[0]?.value === "speak-text"
  );
  const session = new HandsFreeSession();
  const calls = [];
  const webContents = { mainFrame: {} };
  const event = { sender: webContents, senderFrame: webContents.mainFrame };
  const startup = {
    text: "Hey Jacob. Project is OpenWhispr. Focus is Codex with ASTRA.",
    speakerKind: "codex",
    agent: "ASTRA",
  };
  const archived = [];
  let skipped = false;
  const owner = {
    app: { getPath: () => "profile" },
    require: () => ({ finishIdeas: (...args) => archived.push(args) }),
    windowManager: { mainWindow: { webContents, isDestroyed: () => false } },
    environmentManager: { getOpenAIKey: () => "main-process-key" },
    announcementVoice: require("../../src/helpers/announcementPolicy").announcementVoice,
    pendingStartupAnnouncement: startup,
    handsFreeSession: session,
    normalizeSpeechSpeaker: normalize,
    speakText: async (text, options) => {
      calls.push({ text, options });
      return { success: true, skipped };
    },
  };
  const handler = vm.runInNewContext(`(${source.slice(...node.arguments[1].range)})`, owner);
  const helper = session.receive("codex", {
    text: "Echo: Done.",
    sessionId: "parent",
    speakerRole: "helper",
    speakerName: "Echo",
    helperSessionId: "child",
  });
  session.ack(helper, "reading");
  await handler(event, helper.text, {
    queue: true,
    speakerRole: "helper",
    speakerKind: "claude-code",
    helperSessionId: "forged",
    speakerName: "Wrong worker",
    piperPath: "untrusted.exe",
    piperVoice: "untrusted.onnx",
    parentPid: 999,
    piperOutputDevice: "Headphones",
    readbackVoiceProvider: "openai",
    speakerModel: "gpt-6-astra",
  });
  const first = calls.at(-1).options;
  assert.equal(first.piperPath, undefined);
  assert.equal(first.piperVoice, undefined);
  assert.equal(first.parentPid, undefined);
  assert.equal(first.piperOutputDevice, "Headphones");
  assert.equal(first.backend, undefined);
  assert.equal(first.speakerModel, undefined);
  assert.equal(first.helperSessionId, "child");
  assert.equal(first.speakerName, "Echo");
  assert.equal(first.speakerKind, "codex");
  assert.equal(
    first.speakerId,
    normalize({ speakerRole: "helper", speakerKind: "codex", helperSessionId: "child" }).speakerId
  );
  session.ack(helper, "read");
  const main = session.receive("codex", { text: "Main done.", sessionId: "parent" });
  session.ack(main, "reading");
  await handler(event, main.text, {
    queue: true,
    speakerRole: "helper",
    helperSessionId: "forged",
    speakerName: "Wrong worker",
    readbackVoiceProvider: "openai",
    openAIKey: "renderer-key",
    speakerModel: "gpt-6-astra",
  });
  assert.equal(calls.at(-1).options.speakerRole, "main");
  assert.equal(calls.at(-1).options.speakerId, undefined);
  assert.equal(calls.at(-1).options.speakerName, undefined);
  assert.equal(calls.at(-1).options.backend, "openai");
  assert.equal(calls.at(-1).options.openAIKey, "main-process-key");
  assert.equal(calls.at(-1).options.speakerModel, undefined);
  await handler(event, main.text, { queue: true, readbackVoiceProvider: "piper" });
  assert.equal(calls.at(-1).options.backend, undefined);
  await handler(event, "Unowned text.", {
    queue: true,
    readbackVoiceProvider: "openai",
    speakerModel: "gpt-6-astra",
  });
  assert.equal(calls.at(-1).options.backend, undefined);
  assert.equal(calls.at(-1).options.speakerModel, undefined);
  session.ack(main, "read");
  const astra = session.receive("codex", {
    text: "Astra done.",
    sessionId: "parent",
    speakerModel: "gpt-6.2-astra",
  });
  session.ack(astra, "reading");
  await handler(event, astra.text, {
    queue: true,
    readbackVoiceProvider: "openai",
    speakerModel: "gpt-6-sol",
  });
  assert.equal(calls.at(-1).options.speakerModel, "gpt-6.2-astra");
  await handler(event, astra.text, { queue: true, readbackVoiceProvider: "piper" });
  assert.equal(calls.at(-1).options.backend, undefined);
  assert.equal(calls.at(-1).options.speakerModel, undefined);
  const feedback = { readbackVoiceProvider: "openai", announcement: "feedback" };
  for (const [status, kind] of [
    ["You're in VS Code Codex.", "codex"],
    ["You're in VS Code Claude Code.", "claude-code"],
    ["You're in Antigravity in VS Code.", "antigravity"],
    ["Claude Code selected and its composer focused.", "claude-code"],
    ["Paused.", undefined],
  ]) {
    await handler(event, status, {
      ...feedback,
      speakerModel: "gpt-6.3-astra",
      speakerKind: "forged",
    });
    assert.equal(calls.at(-1).options.backend, "openai");
    assert.equal(calls.at(-1).options.speakerKind, kind);
    assert.equal(calls.at(-1).options.speakerModel, undefined);
  }
  for (const bad of [
    { speakerRole: "helper" },
    { queue: true },
    { remoteDelivery: true },
    { backend: "piper-only" },
    { readbackVoiceProvider: "piper" },
    { announcement: undefined },
  ]) {
    await handler(event, "Paused.", { ...feedback, ...bad });
    assert.equal(calls.at(-1).options.backend, undefined);
  }
  const greeting = { ...feedback, announcement: "startup", queue: true };
  await handler(event, "Fake greeting.", greeting);
  assert.equal(calls.at(-1).options.backend, undefined);
  await handler(event, startup.text, greeting);
  assert.equal(calls.at(-1).options.backend, "openai");
  assert.equal(calls.at(-1).options.speakerKind, "codex");
  await handler(event, startup.text, greeting);
  assert.equal(calls.at(-1).options.backend, undefined);
  assert.deepEqual(archived, []);
  owner.pendingStartupAnnouncement = { ...startup, ideaId: "ready" };
  await handler(event, "Mismatched ideas", greeting);
  assert.deepEqual(archived, []);
  await handler(event, startup.text, greeting);
  await handler(event, startup.text, greeting);
  skipped = true;
  owner.pendingStartupAnnouncement = { ...startup, ideaId: "stopped" };
  await handler(event, startup.text, { ...greeting, readbackVoiceProvider: "piper" });
  assert.deepEqual(archived, [
    ["profile", "ready", true],
    ["profile", "stopped", false],
  ]);
  const count = calls.length;
  assert.equal((await handler({}, "untrusted")).success, false);
  assert.equal((await handler({ ...event, senderFrame: {} }, "subframe")).success, false);
  assert.equal(calls.length, count);
});

test("renderer speech options carry each lead's kind and reserve helper identity for helpers", () => {
  const source = read("../../src/hooks/useAudioRecording");
  const node = findOne(
    ast(source),
    (item) =>
      item.type === "CallExpression" &&
      item.callee.name === "speakFeedback" &&
      item.arguments[1]?.callee?.name === "getSettings" &&
      item.arguments[2]?.type === "ObjectExpression" &&
      source.slice(...item.arguments[2].range).includes("helperSessionId")
  );
  const options = (entry, kind = "codex", startupGreeting = null) =>
    vm.runInNewContext(`(${source.slice(...node.arguments[2].range)})`, {
      entry,
      kind,
      startupGreeting,
      getSettings: () => ({ readbackVoiceProvider: "openai" }),
    });
  const helper = options({
    kind: "codex",
    speakerRole: "helper",
    helperSessionId: "worker-1",
    speakerName: "Echo",
  });
  assert.equal(helper.speakerRole, "helper");
  assert.equal(helper.speakerKind, "codex");
  assert.equal(helper.helperSessionId, "worker-1");
  assert.equal(helper.speakerName, "Echo");
  const main = options({ helperSessionId: "spoof", speakerName: "spoof" }, "antigravity");
  assert.equal(main.speakerKind, "antigravity");
  assert.equal(main.readbackVoiceProvider, "openai");
  assert.equal(options(undefined, "claude-code").speakerKind, "claude-code");
  assert.equal(options(undefined, "completion").speakerKind, undefined);
  const startup = options(undefined, "startup", { speakerKind: "codex" });
  assert.equal(startup.speakerKind, "codex");
  assert.equal(startup.readbackVoiceProvider, "openai");
  assert.equal(startup.announcement, "startup");
  for (const key of ["speakerRole", "helperSessionId", "speakerName"])
    assert.equal(Object.hasOwn(main, key), false);
});

test("VS Code feed remapping keeps canonical helper identity across a new playback and app instance", () => {
  const state = new FeedState();
  const normalized = normalize({
    speakerRole: "helper",
    speakerKind: "codex",
    helperSessionId: "worker",
    speakerName: "Echo",
  });
  const identity = {
    speakerRole: normalized.speakerRole,
    speakerId: normalized.speakerId,
    speakerName: normalized.speakerName,
    speakerKind: normalized.speakerKind,
  };
  const first = state.observe(
    "playback",
    { sequence: 1, id: 10, state: "playing", ...identity },
    "app-one"
  ).packet;
  const second = state.observe(
    "playback",
    { sequence: 0, id: 1, state: "playing", ...identity },
    "app-two"
  ).packet;
  assert.ok(second.sequence > first.sequence);
  assert.equal(first.speakerId, second.speakerId);
  assert.equal(second.speakerName, "Echo");
});

test("the real live adapter sends persistent identity separately from each clip without audible playback", async () => {
  const source = read("../../ui/readback-avatar/live-audio.js");
  const calls = [];
  const nodes = new Map();
  const analyser = { disconnect() {}, connect() {} };
  const context = {
    window: {},
    $: (id) => {
      if (id === "openVR" || id === "vrLaunchStatus") return null;
      if (!nodes.has(id)) nodes.set(id, { dataset: {} });
      return nodes.get(id);
    },
    stop() {},
    audio: async () => {},
    analyser,
    actx: {
      currentTime: 0,
      destination: {},
      createGain: () => ({ gain: {}, connect() {} }),
      decodeAudioData: async () => ({ duration: 10 }),
      createBufferSource: () => ({ connect() {}, start() {} }),
    },
    Date: { now: () => 1000 },
    Uint8Array,
    speakerVisuals: { begin: (...args) => calls.push(args) },
    setCaption() {},
    showError() {},
  };
  vm.createContext(context);
  vm.runInContext(`${source}\nthis.receive = receiveLivePlayback;`, context);
  const speakerId = `helper:${"a".repeat(64)}`;
  for (const id of [1, 2])
    await context.receive({
      sequence: id,
      state: "playing",
      id,
      startedAt: 1000,
      audio: [1],
      speakerRole: "helper",
      speakerId,
      speakerName: "Echo",
    });
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0][1], calls[1][1]);
  assert.equal(calls[0][3].id, speakerId);
  assert.equal(calls[1][3].id, speakerId);
  assert.equal(calls[1][3].name, "Echo");
});
