const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { OrchestratorTarget } = require("../../src/helpers/orchestratorTarget");
const { HandsFreeSession, RESPONSE_CHANNELS } = require("../../src/helpers/handsFreeSession");
const { ReadbackArchive } = require("../../src/helpers/readbackArchive");

const helpers = path.join(__dirname, "../../src/helpers");
const readSource = (file) => fs.readFileSync(path.join(helpers, file), "utf8");

function section(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `Missing production test seam: ${startMarker}`);
  return source.slice(start, end);
}

// Exercise the production target, IPC emitter, broadcast, inbox/archive and
// renderer callbacks. Only gateway, window and speech boundaries are fake.
function harness(t, type, recovered = true, readbackEnabled = true) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ow-recovered-readback-"));
  const requestId = "voice-recovery-test";
  if (recovered) {
    fs.writeFileSync(path.join(directory, "orchestrator-requests.json"),
      JSON.stringify({ [requestId]: { after: 0, question: null } }));
  }
  const archive = new ReadbackArchive(path.join(directory, "archive"));
  const session = new HandsFreeSession({ archive });
  const spoken = [];
  const handlers = {};
  const hook = readSource("../hooks/useAudioRecording.js");
  const renderer = {
    appServicesShuttingDownRef: { current: false },
    handsFreePausedRef: { current: false },
    getSettings: () => ({ handsFreeSpokenCommands: true,
      spokenFeedbackEnabled: true, responseReadbackEnabled: readbackEnabled }),
    speakPushedTargetResponse: (text, kind, entry) => spoken.push({ text, kind, entry }),
    window: { electronAPI: {
      onOrchestratorResponseReady: (callback) => { handlers["orchestrator-response-ready"] = callback; },
      onHandsFreeReadbackReady: (callback) => { handlers["hands-free-readback-ready"] = callback; },
    } },
  };
  vm.runInNewContext(section(hook, "    const disposeOrchestratorReadback =",
    "    const disposeOrchestratorFailure =") + section(hook,
    "    const disposeInboxReplay =", "    const disposeInboxCancel ="), renderer);
  const broadcastModule = { exports: {} };
  vm.runInNewContext(readSource("windowBroadcast.js"), {
    module: broadcastModule,
    require(name) {
      if (name === "./handsFreeSession") return { handsFreeSession: session, RESPONSE_CHANNELS };
      assert.equal(name, "electron");
      return { BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false,
        webContents: { send: (channel, payload) => handlers[channel]?.(structuredClone(payload)) } }] } };
    },
  });
  const { broadcastToWindows } = broadcastModule.exports;
  session.on("dispatch", (entry) => broadcastToWindows("hands-free-readback-ready", entry));
  let target;
  const event = { seq: 1, type, payload: {
    text: "Synthetic gateway reply", question_id: "question-1", job_id: "job-1", reason: "Synthetic failure",
  } };
  const context = {
    path, app: { getPath: () => directory }, broadcastToWindows,
    debugLogger: { warn() {} },
    OrchestratorTarget: class extends OrchestratorTarget {
      constructor(options) {
        super({ ...options, request: async (method) => method === "GET"
          ? { events: [event] } : { request_id: requestId } });
        target = this;
      }
    },
  };
  vm.runInNewContext(section(readSource("ipcHandlers.js"),
    "    this._orchestratorTarget = new OrchestratorTarget({",
    "    this._enterpriseReasoningRequests ="), context);
  t.after(() => {
    clearInterval(target.timer);
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { session, archive, spoken, target,
    async deliver() {
      if (recovered) await target.poll();
      else {
        await target.submit("Synthetic new request", requestId);
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
  };
}

for (const type of ["final", "question", "failed", "outcome_unknown", "cancelled"]) {
  test(`recovered ${type} stays silent and durable but supports explicit replay`, async (t) => {
    const h = harness(t, type);
    await h.deliver();
    assert.equal(h.session.items.length, 1);
    const item = h.session.items[0];
    assert.equal(item.recovered, true, "normalization preserves the automatic-speech guard");
    assert.equal(item.responseType, ["final", "question"].includes(type) ? type : "failure");
    assert.equal(h.spoken.length, 0, "recovered delivery must not enter the speech queue");
    assert.equal(h.archive.count, 1, "suppressed speech must not acknowledge or delete the reply");
    await h.target.poll();
    assert.equal(h.session.items.length, 1, "repeat polls do not duplicate the inbox entry");
    assert.equal(h.archive.count, 1);
    h.session.replay(item.id);
    assert.equal(h.spoken.length, 1, "the explicit replay channel still reaches readback");
    assert.equal(h.archive.count, 1, "requesting replay is not completion");
    const restored = new HandsFreeSession({ archive: new ReadbackArchive(h.archive.directory) });
    const restoredSpeech = [];
    restored.on("dispatch", (entry) => restoredSpeech.push(entry));
    restored.loadSaved();
    assert.equal(restoredSpeech.length, 0, "loading the archive is silent");
    assert.equal(restored.items[0].recovered, true, "saved provenance survives another restart");
    restored.replay(restored.items[0].id);
    assert.equal(restoredSpeech.length, 1);
    restored.ack(restored.items[0], "read");
    assert.equal(restored.archive.count, 0, "only acknowledgement releases the durable copy");
  });
}

test("a new live final still enters automatic readback exactly once", async (t) => {
  const h = harness(t, "final", false);
  await h.deliver();
  assert.equal(h.session.items[0].recovered, false);
  assert.equal(h.spoken.length, 1);
  await h.target.poll();
  assert.equal(h.spoken.length, 1);
  assert.equal(h.archive.count, 1);
});

test("a new live final still respects disabled automatic readback", async (t) => {
  const h = harness(t, "final", false, false);
  await h.deliver();
  assert.equal(h.spoken.length, 0);
  assert.equal(h.archive.count, 1);
});
