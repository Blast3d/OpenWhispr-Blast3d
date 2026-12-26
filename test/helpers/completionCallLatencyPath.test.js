const test = require("node:test");
const assert = require("node:assert/strict");
const { CompletionNotifications, GREETING } = require("../../src/helpers/completionNotifications");
const {
  createDiscordNotificationTransport,
} = require("../../src/helpers/discordNotificationTransport");

const TOKEN = "connection";
const contact = {
  success: true,
  alias: "self",
  userId: "123456789012345678",
  channelId: "234567890123456789",
  displayName: "Self",
};

function event(id = "result-1", text = "The work is finished.") {
  return { id, text, type: "result" };
}

function peerTile() {
  return { status: "present", token: TOKEN, uncertain: false };
}

// Admission persists the record (with its approved identity) and starts the
// delivery loop; `running` settles when the call flow and any message finish.
async function awaitDelivery(service, payload) {
  assert.equal(service.submit(payload).accepted, true);
  await service.running;
}

function pathFixture({ observerFactory, allowOneShotStatus = false, desktopStatusScript } = {}) {
  let time = 0;
  let locked = false;
  let queue = Promise.resolve();
  const actions = [];
  const waits = [];
  const speech = [];
  const ops = [];
  const prepares = [];
  let desktopCall = 0;
  let desktopStatus = 0;
  let desktopSend = 0;
  let observerStatus = 0;
  let callInvocations = 0;
  let sendInvocations = 0;
  let endCallInvocations = 0;
  let discardInvocations = 0;
  let answeredMark = null;
  let greetingMark = null;
  let service;

  const markAnswered = () => {
    if (answeredMark) return;
    answeredMark = {
      waits: waits.length,
      statusReads: desktopStatus + observerStatus,
      desktopCall,
      desktopSend,
      callInvocations,
      sendInvocations,
    };
  };

  const createdObservers = [];
  const observeDesktop = (options) => {
    const client = observerFactory(options, {
      onStatus(state) {
        // A failed observer read (null) is not a desktop observation; the
        // transport replaces it with a one-shot read, counted separately.
        if (!state) return;
        observerStatus += 1;
      },
    });
    createdObservers.push(client);
    return client;
  };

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
      assert.equal(locked, true, "desktop helper is used only while serialize() holds the queue");
      actions.push(payload.action);
      if (payload.action === "call") {
        desktopCall += 1;
        return { status: "ringing", token: TOKEN, started: true, uncertain: false };
      }
      if (payload.action === "status") {
        desktopStatus += 1;
        if (!allowOneShotStatus) {
          assert.fail("one-shot status helper should not run while a live observer serves reads");
        }
        const next = desktopStatusScript?.shift();
        const state =
          next === undefined ? peerTile() : typeof next === "function" ? next() : next;
        return state;
      }
      if (payload.action === "send") {
        desktopSend += 1;
        return { success: true, receiptVerified: true };
      }
      assert.fail(`unexpected desktop action ${payload.action}`);
    },
    observeDesktop,
    wait: async (ms) => {
      waits.push(ms);
      time += ms;
    },
    now: () => time,
  });

  const innerCall = transport.call.bind(transport);
  transport.call = async (recipient, options) => {
    callInvocations += 1;
    return innerCall(recipient, {
      ...options,
      onObservation(state) {
        if (state.status === "answered") markAnswered();
        options.onObservation(state);
      },
    });
  };
  const innerSend = transport.send.bind(transport);
  transport.send = async (...args) => {
    sendInvocations += 1;
    return innerSend(...args);
  };
  const innerEndCall = transport.endCall.bind(transport);
  transport.endCall = (...args) => {
    endCallInvocations += 1;
    ops.push("endCall");
    return innerEndCall(...args);
  };

  const statusReads = () => desktopStatus + observerStatus;
  const ringPollWaits = () => waits.filter((ms) => ms !== 900);

  service = new CompletionNotifications({
    load: () => null,
    save: () => {},
    resolveContact: () => contact,
    context: () => ({ away: true, canSpeak: true, identity: contact }),
    now: () => time,
    answerTimeoutMs: 2000,
    onConversation(state) {
      if (state.listeningForHello) {
        assert.equal(speech.length, 0);
        assert.equal(!!answeredMark, false);
        service.acceptTranscript("Hello");
      }
    },
    callPollMs: 60000,
    callCheckTimeoutMs: 5000,
    prepareGreeting: (text) => {
      prepares.push({ text, actions: actions.slice() });
      ops.push("prepareGreeting");
    },
    discardGreeting: () => {
      discardInvocations += 1;
      ops.push("discardGreeting");
    },
    transport,
    speak: async (text, options = {}) => {
      if (options.phase === "greeting" || text === GREETING) {
        greetingMark = {
          waits: waits.length,
          statusReads: statusReads(),
          desktopCall,
          desktopSend,
          callInvocations,
          sendInvocations,
        };
        ops.push("speak:greeting");
        speech.push({ text, phase: options.phase || "greeting" });

        assert.ok(answeredMark, "the ring poll must observe answered before the greeting");
        assert.equal(
          greetingMark.waits,
          answeredMark.waits,
          "no wait() between the answered poll and speak(GREETING)"
        );
        assert.equal(
          greetingMark.statusReads,
          answeredMark.statusReads + 1,
          "exactly one status read (confirm_answer) between the answered poll and speak(GREETING)"
        );
        assert.equal(
          greetingMark.callInvocations,
          1,
          "no second transport.call before the greeting"
        );
        assert.equal(greetingMark.desktopCall, 1, "no second desktop call before the greeting");
        assert.equal(greetingMark.sendInvocations, 0, "no send before the greeting");
        assert.equal(greetingMark.desktopSend, 0, "no desktop send before the greeting");

        const beforeVerify = statusReads();
        const verified = await service.canSpeakInCall({ verify: true });
        assert.equal(verified, true);
        assert.equal(
          statusReads() - beforeVerify,
          1,
          "canSpeakInCall({ verify: true }) during the greeting performs exactly one fresh read"
        );

        const beforeCached = statusReads();
        const cached = await service.canSpeakInCall({ verify: false });
        assert.equal(cached, true);
        assert.equal(
          statusReads() - beforeCached,
          0,
          "canSpeakInCall({ verify: false }) during the greeting performs no read"
        );

        setImmediate(() => {
          // An accepted availability phrase ("read" alone is not one).
          service.acceptTranscript("go ahead");
        });
        return true;
      }

      ops.push("speak:result");
      speech.push({ text, phase: options.phase || "result" });
      return true;
    },
  });
  service.configure({ mode: "call", contactAlias: "self" });

  return {
    service,
    actions,
    waits,
    speech,
    ops,
    prepares,
    createdObservers,
    ringPollWaits,
    statusReads,
    counts: () => ({
      desktopCall,
      desktopStatus,
      desktopSend,
      observerStatus,
      callInvocations,
      sendInvocations,
      endCallInvocations,
      discardInvocations,
    }),
    marks: () => ({ answeredMark, greetingMark }),
  };
}

function liveObserverFactory() {
  return (_options, { onStatus }) => {
    const client = {
      alive: true,
      requests: 0,
      closed: 0,
      async status() {
        this.requests += 1;
        const state =
          this.requests === 1
            ? { status: "ringing", token: TOKEN, uncertain: false }
            : peerTile();
        onStatus(state);
        return state;
      },
      close() {
        this.alive = false;
        this.closed += 1;
      },
    };
    return client;
  };
}

function deadObserverFactory() {
  return () => {
    const client = {
      alive: false,
      requests: 0,
      closed: 0,
      async status() {
        this.requests += 1;
        assert.fail("dead observer must not serve status reads");
      },
      close() {
        this.alive = false;
        this.closed += 1;
      },
    };
    return client;
  };
}

function fallbackObserverFactory() {
  return (_options, { onStatus }) => {
    const client = {
      alive: true,
      requests: 0,
      closed: 0,
      async status() {
        this.requests += 1;
        if (this.requests === 1) {
          const state = { status: "ringing", token: TOKEN, uncertain: false };
          onStatus(state);
          return state;
        }
        if (this.requests === 2 || this.requests === 3) {
          const state = peerTile();
          onStatus(state);
          return state;
        }
        if (this.requests === 4) {
          onStatus(null);
          return null;
        }
        const state = peerTile();
        onStatus(state);
        return state;
      },
      close() {
        this.alive = false;
        this.closed += 1;
      },
    };
    return client;
  };
}

function assertCleanup(path) {
  const { ops, speech, createdObservers, counts } = path;
  const lastSpeak = Math.max(ops.lastIndexOf("speak:greeting"), ops.lastIndexOf("speak:result"));
  assert.ok(lastSpeak >= 0, "speech must run before cleanup");
  assert.equal(counts().discardInvocations, 1);
  assert.equal(counts().endCallInvocations, 1);
  assert.ok(
    ops.indexOf("discardGreeting") > lastSpeak,
    "discardGreeting runs after the last speak"
  );
  assert.ok(ops.indexOf("endCall") > lastSpeak, "endCall runs after the last speak");
  assert.equal(createdObservers.length, 1);
  assert.equal(createdObservers[0].closed, 1);
  assert.equal(createdObservers[0].alive, false);
  assert.equal(speech.at(-1).phase, "result");
}

test("composed live observer path: pre-arm, 250 ms polls, confirm without wait, gated speak, cleanup", async () => {
  const path = pathFixture({ observerFactory: liveObserverFactory() });
  await awaitDelivery(path.service, event());

  assert.equal(path.prepares.length, 1);
  assert.equal(path.prepares[0].text, GREETING);
  assert.deepEqual(
    path.prepares[0].actions,
    [],
    "prepareGreeting(GREETING) runs before the transport's first desktop action"
  );
  assert.equal(path.actions[0], "call");

  assert.deepEqual(path.ringPollWaits(), [250, 250, 250]);
  assert.equal(path.counts().desktopStatus, 0);
  assert.ok(path.createdObservers[0].requests >= 2, "ring polls read through the live observer");
  assert.deepEqual(path.actions, ["call"]);

  const { answeredMark, greetingMark } = path.marks();
  assert.equal(greetingMark.statusReads, answeredMark.statusReads + 1);
  assert.equal(greetingMark.waits, answeredMark.waits);
  assert.equal(path.counts().sendInvocations, 0);
  assert.equal(path.counts().callInvocations, 1);

  assertCleanup(path);
});

test("dead observer factory: 750 ms ring-poll waits and one-shot status reads", async () => {
  const path = pathFixture({
    observerFactory: deadObserverFactory(),
    allowOneShotStatus: true,
    desktopStatusScript: [{ status: "ringing", token: TOKEN, uncertain: false }, peerTile()],
  });
  await awaitDelivery(path.service, event());

  assert.equal(path.prepares[0].text, GREETING);
  assert.deepEqual(path.prepares[0].actions, []);
  assert.deepEqual(path.ringPollWaits(), [750, 750, 750]);
  assert.equal(path.createdObservers[0].requests, 0);
  assert.ok(path.actions.includes("call"));
  assert.ok(
    path.actions.filter((action) => action === "status").length >= 2,
    "ring polls use the one-shot desktop status helper"
  );
  assert.equal(path.actions[0], "call");

  const { answeredMark, greetingMark } = path.marks();
  assert.equal(greetingMark.waits, answeredMark.waits);
  assert.equal(greetingMark.statusReads, answeredMark.statusReads + 1);
  assert.equal(greetingMark.callInvocations, 1);
  assert.equal(greetingMark.sendInvocations, 0);

  assertCleanup(path);
});

test("observer confirm null falls back to one one-shot read with no added wait", async () => {
  const path = pathFixture({
    observerFactory: fallbackObserverFactory(),
    allowOneShotStatus: true,
  });
  await awaitDelivery(path.service, event());

  const { answeredMark, greetingMark } = path.marks();
  assert.ok(answeredMark);
  assert.deepEqual(path.ringPollWaits(), [250, 250, 250]);
  assert.equal(
    greetingMark.waits,
    answeredMark.waits,
    "failed observer confirm must not insert a wait before the greeting"
  );
  assert.equal(
    path.counts().desktopStatus,
    1,
    "confirm falls back to exactly one one-shot status read"
  );
  assert.equal(greetingMark.callInvocations, 1);
  assert.equal(greetingMark.sendInvocations, 0);
  assert.equal(path.speech[0].text, GREETING);
  assertCleanup(path);
});
