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
      child = spawnImpl(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-STA",
          "-WindowStyle",
          "Hidden",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          desktopHelperPath(),
        ],
        { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }
      );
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
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
  ringTimeoutMs = 30000,
  senderDisplayName = "",
}) {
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
  return {
    async verifyCall(contact, { token, signal, authorize } = {}) {
      if (typeof token !== "string" || !token)
        return { status: "unavailable", reason: "connection_unverified" };
      const allowed = () => !signal?.aborted && permitted(authorize, "verify_call");
      return serialize(async () => {
        if (!allowed()) return denied();
        const state = await desktop(
          { action: "status", contact, senderDisplayName },
          { timeoutMs: 4000 }
        );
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
        await wait(750);
        // The ring delay never owns the clipboard queue. Each observation is
        // independently serialized and cannot steal focus or reopen the DM.
        state = await serialize(async () => {
          if (!allowed("poll_acquired")) return denied();
          return desktop({ action: "status", contact, senderDisplayName }, { timeoutMs: 4000 });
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
  };
}

module.exports = {
  createDiscordNotificationTransport,
  runDesktop,
  desktopHelperPath,
  normalizeSendResult,
};
