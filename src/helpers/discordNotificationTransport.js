const path = require("node:path");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { buildDiscordOpenUrl } = require("./discordDesktop");
const { MESSAGE_STAGES } = require("./completionNotifications");

function desktopHelperPath({
  resourcesPath = process.resourcesPath,
  helperDirectory = __dirname,
} = {}) {
  // PowerShell cannot read files inside ASAR. Map only this app's exact helper
  // directory, never a similarly named user path or an arbitrary substring.
  if (
    resourcesPath &&
    path.resolve(helperDirectory).toLowerCase() ===
      path.resolve(resourcesPath, "app.asar", "src", "helpers").toLowerCase()
  ) {
    return path.join(
      resourcesPath,
      "app.asar.unpacked",
      "src",
      "helpers",
      "windows-discord-notification.ps1"
    );
  }
  return path.join(helperDirectory, "windows-discord-notification.ps1");
}

const helperArgs = () => [
  "-NoProfile",
  "-NonInteractive",
  "-STA",
  "-WindowStyle",
  "Hidden",
  "-ExecutionPolicy",
  "Bypass",
  "-File",
  desktopHelperPath(),
];

function runDesktop(
  payload,
  { spawnImpl = spawn, platform = process.platform, timeoutMs = 12000, authorize } = {}
) {
  if (platform !== "win32") return Promise.resolve({ success: false, status: "unavailable" });
  return new Promise((resolve) => {
    let output = "";
    let outputBytes = 0;
    let result;
    let mayHaveSent = false;
    const operationId = randomUUID();
    const stages =
      payload.action === "send"
        ? ["prepare_send", "set_draft", "submit_message"]
        : payload.action === "call"
          ? ["prepare_call"]
          : [];
    let nextStage = 0;
    let authorizedStages = 0;
    let settled = false;
    let child;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child?.stdin.end();
      resolve(result);
    };
    const unavailable = () => ({ success: false, uncertain: mayHaveSent, status: "unavailable" });
    const timer = setTimeout(() => {
      child?.kill();
      finish(unavailable());
    }, timeoutMs);
    try {
      child = spawnImpl("powershell.exe", helperArgs(), {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      child.stdout.on("data", (data) => {
        if (settled) return;
        output += data.toString("utf8");
        outputBytes += data.length;
        if (outputBytes > 8192) {
          child.kill();
          finish(unavailable());
          return;
        }
        try {
          let newline;
          while ((newline = output.indexOf("\n")) !== -1) {
            const line = output.slice(0, newline).trim();
            output = output.slice(newline + 1);
            if (!line) continue;
            const message = JSON.parse(line);
            if (message.kind === "authorize") {
              if (
                result ||
                nextStage >= stages.length ||
                message.operationId !== operationId ||
                message.stage !== stages[nextStage]
              )
                throw new Error("Unexpected authorization request");
              nextStage++;
              let allowed = false;
              // Deliberately synchronous: a pending Promise is not authority.
              try {
                allowed = authorize?.(message.stage) === true;
              } catch {
                /* deny */
              }
              if (allowed) authorizedStages++;
              if (message.stage === "submit_message" && allowed) mayHaveSent = true;
              child.stdin.write(
                JSON.stringify({
                  kind: "authorization",
                  operationId,
                  stage: message.stage,
                  allowed,
                  expiresAt: Date.now() + 250,
                }) + "\n"
              );
            } else {
              if (result) throw new Error("Unexpected duplicate helper result");
              result = message;
            }
          }
        } catch {
          child.kill();
          finish(unavailable());
        }
      });
      child.stderr.on("data", () => {});
      child.on("error", () => finish(unavailable()));
      child.on("close", () => {
        try {
          if (output.trim()) {
            if (result) throw new Error("Unexpected trailing helper output");
            result = JSON.parse(output.trim());
          }
          if (
            payload.action === "send" &&
            result?.success === true &&
            authorizedStages !== stages.length
          )
            throw new Error("Send receipt lacked required authorization stages");
          finish(result || unavailable());
        } catch {
          finish(unavailable());
        }
      });
      child.stdin.on("error", () => {});
      // Keep stdin open for stage-bound, short-lived permission replies.
      child.stdin.write(JSON.stringify({ ...payload, operationId }) + "\n");
    } catch {
      finish(unavailable());
    }
  });
}

// One warm, read-only helper serves the repeated call-state checks of one call
// (ring polls, answer confirmation, playback gate, monitor). Every request is a
// fresh desktop observation; nothing is cached between requests. A null result
// means the observer is unusable and the caller should use a one-shot helper.
function startDesktopObserver(
  { contact, senderDisplayName = "" } = {},
  {
    spawnImpl = spawn,
    platform = process.platform,
    readyTimeoutMs = 8000,
    readyWaitMs = 1500,
    requestTimeoutMs = 4000,
    idleTimeoutMs = 120000,
    maxRequests = 2000,
  } = {}
) {
  const operationId = randomUUID();
  let child = null;
  let state = "starting";
  let output = "";
  let pending = null;
  let sequence = 0;
  let queue = Promise.resolve();
  let markReady;
  const ready = new Promise((resolve) => {
    markReady = resolve;
  });
  let readyTimer = null;
  const settle = (value) => {
    const current = pending;
    pending = null;
    if (!current) return;
    clearTimeout(current.timer);
    current.resolve(value);
  };
  const fail = () => {
    if (state === "closed") return;
    state = "closed";
    clearTimeout(readyTimer);
    markReady(false);
    settle(null);
    try {
      child?.kill();
    } catch {
      /* already gone */
    }
  };
  const close = () => {
    if (state === "closed") return;
    state = "closed";
    clearTimeout(readyTimer);
    markReady(false);
    settle(null);
    try {
      child?.stdin.end(JSON.stringify({ kind: "exit" }) + "\n");
    } catch {
      /* exiting anyway */
    }
    const killer = setTimeout(() => {
      try {
        child?.kill();
      } catch {
        /* already gone */
      }
    }, 1000);
    killer.unref?.();
  };
  const onLine = (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return fail();
    }
    if (state === "starting") {
      if (message?.kind === "observer_ready" && message.operationId === operationId) {
        state = "ready";
        clearTimeout(readyTimer);
        markReady(true);
        return;
      }
      return fail();
    }
    if (
      state !== "ready" ||
      !pending ||
      message?.kind !== "status" ||
      message.requestId !== pending.requestId ||
      !message.result ||
      typeof message.result !== "object" ||
      Array.isArray(message.result)
    )
      return fail();
    settle(message.result);
  };
  if (platform !== "win32") {
    fail();
  } else {
    readyTimer = setTimeout(fail, readyTimeoutMs);
    try {
      child = spawnImpl("powershell.exe", helperArgs(), {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      child.stdout.on("data", (data) => {
        if (state === "closed") return;
        output += data.toString("utf8");
        let newline;
        while (state !== "closed" && (newline = output.indexOf("\n")) !== -1) {
          const line = output.slice(0, newline).trim();
          output = output.slice(newline + 1);
          if (line.length > 8192) return fail();
          if (line) onLine(line);
        }
        if (output.length > 8192) fail();
      });
      child.stderr.on("data", () => {});
      child.stdin.on("error", fail);
      child.on("error", fail);
      child.on("close", fail);
      child.stdin.write(
        JSON.stringify({
          action: "observe",
          operationId,
          contact,
          senderDisplayName,
          idleTimeoutMs,
          maxRequests,
        }) + "\n"
      );
    } catch {
      fail();
    }
  }
  const request = async () => {
    let waited;
    const usable = await Promise.race([
      ready,
      new Promise((resolve) => {
        waited = setTimeout(() => resolve(false), readyWaitMs);
      }),
    ]);
    clearTimeout(waited);
    // A slow start does not hold a check; that read uses a one-shot helper.
    if (!usable || state !== "ready") return null;
    const requestId = String(++sequence);
    return new Promise((resolve) => {
      pending = {
        requestId,
        resolve,
        timer: setTimeout(() => {
          // Same outcome as a one-shot helper that timed out.
          settle({ success: false, uncertain: false, status: "unavailable" });
          fail();
        }, requestTimeoutMs),
      };
      try {
        child.stdin.write(JSON.stringify({ kind: "status", requestId }) + "\n");
      } catch {
        fail();
      }
    });
  };
  return {
    ready,
    get alive() {
      return state !== "closed";
    },
    status() {
      const run = queue.then(request, request);
      queue = run.catch(() => {});
      return run;
    },
    close,
  };
}

function normalizeSendResult(result, contact) {
  const stage = MESSAGE_STAGES.has(result?.errorCode) ? result.errorCode : undefined;
  const prefix = `chat-messages-${contact.channelId}-`;
  const verified =
    result?.success === true &&
    typeof result?.receipt === "string" &&
    result.receipt.startsWith(prefix) &&
    /^\d{17,20}$/.test(result.receipt.slice(prefix.length));
  if (verified)
    return {
      success: true,
      uncertain: false,
      receiptVerified: true,
      messageStatus: "verified",
      messageStage: "verify_receipt",
    };
  const uncertain = result?.uncertain === true || result?.success === true;
  return {
    success: false,
    uncertain,
    receiptVerified: false,
    messageStatus: uncertain
      ? "receipt_unverified"
      : result?.reason === "authorization_revoked"
        ? "authorization_revoked"
        : stage === "check_draft"
          ? "draft_blocked"
          : stage === "verify_sender"
            ? "identity_unverified"
            : stage === "verify_channel"
              ? "channel_unverified"
              : "unavailable",
    messageStage: stage,
    reason:
      result?.reason === "authorization_revoked"
        ? "authorization_revoked"
        : "operation_not_verified",
  };
}

function createDiscordNotificationTransport({
  openExternal,
  serialize,
  desktop = runDesktop,
  // The persistent observer is the warm form of the real desktop helper; an
  // injected one-shot helper (tests, other adapters) keeps one-shot reads.
  observeDesktop = desktop === runDesktop ? startDesktopObserver : null,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
  ringTimeoutMs = 30000,
  ringPollMs = 750,
  observedRingPollMs = 250,
  senderDisplayName = "",
}) {
  let observer = null;
  const identity = (contact) =>
    JSON.stringify([contact?.userId, contact?.channelId, contact?.displayName, senderDisplayName]);
  const endObserver = () => {
    const current = observer;
    observer = null;
    try {
      current?.client.close();
    } catch {
      /* already closed */
    }
  };
  const startObserver = (contact) => {
    if (typeof observeDesktop !== "function") return;
    if (observer?.key === identity(contact) && observer.client.alive) return;
    endObserver();
    try {
      const client = observeDesktop({ contact, senderDisplayName });
      if (client) observer = { key: identity(contact), client };
    } catch {
      observer = null;
    }
  };
  const observing = (contact) =>
    observer?.key === identity(contact) && observer.client.alive ? observer.client : null;
  // Callers hold serialize(). A failed observer read falls back to a one-shot
  // helper with the same result shape, so checks never depend on the observer.
  const readStatus = async (contact) => {
    const client = observing(contact);
    if (client) {
      const state = await client.status();
      if (state) return state;
    }
    return desktop({ action: "status", contact, senderDisplayName }, { timeoutMs: 4000 });
  };
  const open = async (contact) => {
    const target = buildDiscordOpenUrl(contact);
    if (target.method !== "dm-channel") throw new Error("A verified DM channel is required");
    await openExternal(target.url);
    await wait(900);
  };
  const permitted = (authorize, stage) => {
    try {
      return authorize?.(stage) === true;
    } catch {
      return false;
    }
  };
  const denied = () => ({
    success: false,
    uncertain: false,
    status: "unavailable",
    reason: "authorization_revoked",
  });
  const transport = {
    async verifyCall(contact, { token, signal, authorize } = {}) {
      if (typeof token !== "string" || !token)
        return { status: "unavailable", reason: "connection_unverified" };
      const allowed = () => !signal?.aborted && permitted(authorize, "verify_call");
      return serialize(async () => {
        if (!allowed()) return denied();
        const state = await readStatus(contact);
        if (!allowed()) return denied();
        if (state.token !== token)
          return {
            status: "unavailable",
            reason: state.token ? "connection_changed" : state.reason || "connection_unverified",
          };
        return state;
      });
    },
    async call(contact, { signal, authorize, onObservation = () => {}, requireIdle = false } = {}) {
      const allowed = (stage) => !signal?.aborted && permitted(authorize, stage);
      let state = await serialize(async () => {
        if (!allowed("queue_acquired")) return denied();
        // Warm the read-only observer while the DM opens and the call starts.
        startObserver(contact);
        try {
          await open(contact);
        } catch {
          return {
            success: false,
            uncertain: false,
            status: "unavailable",
            reason: "navigation_failed",
          };
        }
        if (!allowed("navigation_complete")) return denied();
        if (requireIdle) {
          const fresh = await desktop(
            { action: "status", contact, senderDisplayName },
            { timeoutMs: 4000 }
          );
          if (!allowed("retry_idle_verified")) return denied();
          if (fresh.status !== "idle" || fresh.reason !== "no_local_call")
            return { status: "unavailable", reason: "retry_call_not_idle" };
        }
        return desktop({ action: "call", contact, senderDisplayName }, { authorize: allowed });
      });
      const started = state.started === true;
      const attempt = {
        started,
        ringingObserved: false,
        answeredObserved: false,
        unknownObserved: false,
      };
      const observe = (observation) => {
        attempt.ringingObserved ||= observation.status === "ringing";
        attempt.answeredObserved ||= observation.status === "answered";
        attempt.unknownObserved ||= !["idle", "ringing", "answered", "unavailable"].includes(
          observation.status
        );
        onObservation(observation);
      };
      const complete = (result) => ({ ...result, attempt: { ...attempt } });
      observe(state);
      if (requireIdle && !started && state.status === "answered")
        return complete({ status: "unavailable", reason: "retry_call_not_started" });
      let token = state.token;
      const startupDeadline = now() + 3000;
      let observedCall = !!token || ["ringing", "answered"].includes(state.status);
      const deadline = now() + ringTimeoutMs;
      while (allowed("ring_poll") && now() < deadline) {
        if (state.status === "answered") return complete(state);
        if (
          !started ||
          state.status === "unavailable" ||
          (state.status === "idle" && (observedCall || now() >= startupDeadline))
        )
          return complete({
            status:
              state.status === "idle" &&
              started &&
              attempt.ringingObserved &&
              !attempt.answeredObserved &&
              !attempt.unknownObserved
                ? "unanswered"
                : "unavailable",
            reason: state.reason || "call_not_active",
          });
        // A warm observer read is cheap, so the answer is seen sooner; one-shot
        // helper reads keep the original spacing.
        await wait(observing(contact) ? observedRingPollMs : ringPollMs);
        // The ring delay never owns the clipboard queue. Each observation is
        // independently serialized and cannot steal focus or reopen the DM.
        state = await serialize(async () => {
          if (!allowed("poll_acquired")) return denied();
          return readStatus(contact);
        });
        observe(state);
        if (token && state.token && state.token !== token)
          return complete({ status: "unavailable", reason: "connection_changed" });
        token ||= state.token;
        observedCall ||= !!token || ["ringing", "answered"].includes(state.status);
      }
      // Never invoke Disconnect: even a last-moment ringing check can race
      // with the recipient answering. Let Discord's ring attempt expire.
      if (!allowed("ring_complete")) return complete(denied());
      if (state.status === "answered") return complete(state);
      return complete({
        status: state.status === "ringing" ? "unanswered" : "unavailable",
        reason: state.reason || "answer_not_verified",
      });
    },
    async send(contact, text, { authorize } = {}) {
      return serialize(async () => {
        if (!permitted(authorize, "queue_acquired")) return denied();
        try {
          await open(contact);
        } catch {
          return {
            success: false,
            uncertain: false,
            status: "unavailable",
            reason: "navigation_failed",
          };
        }
        if (!permitted(authorize, "navigation_complete")) return denied();
        return normalizeSendResult(
          await desktop({ action: "send", contact, text, senderDisplayName }, { authorize }),
          contact
        );
      });
    },
    // The call conversation is over: release its observer. Later checks, if
    // any, fall back to one-shot helpers.
    endCall() {
      endObserver();
    },
  };
  const placeCall = transport.call;
  transport.call = async (contact, options) => {
    let result;
    try {
      result = await placeCall(contact, options);
      return result;
    } finally {
      // Only an answered call keeps its observer for the conversation checks.
      if (result?.status !== "answered") endObserver();
    }
  };
  return transport;
}

module.exports = {
  createDiscordNotificationTransport,
  runDesktop,
  startDesktopObserver,
  desktopHelperPath,
  normalizeSendResult,
};
