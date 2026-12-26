const { handsFreeSession: session } = require("./handsFreeSession");
const { canReadAwayReply } = require("./awayReadback");
const { describeCurrentChannelFromEnv } = require("./channelStatus");
const { getContactRegistryCandidatePaths, resolveApprovedContact } = require("./approvedContacts");
const { readContactDocument, saveContactDocument } = require("./approvedContactEditor");
const {
  isHelperReadbackEnabled,
  getHelperReadbackSettings,
  setHelperReadbackEnabled,
} = require("./helperReadbackSettings");

function canReadContact(item) {
  if (describeCurrentChannelFromEnv().kind !== "discord") return false;
  const current = resolveApprovedContact(process.env.OPENWHISPR_DISCORD_CONTACT_ALIAS, "discord");
  return (
    current.success &&
    current.readbackEnabled !== false &&
    current.alias === item.contactAlias &&
    current.userId === item.contactUserId
  );
}

function reconcileDiscordReadback() {
  for (const item of session.items) {
    if (
      item.kind === "discord" &&
      ["pending", "queued", "reading"].includes(item.status) &&
      !canReadContact(item)
    )
      session.skip(item.id);
  }
}

function registerHandsFreeIpc({
  ipcMain,
  windowManager,
  broadcast,
  stopSpeech,
  archiveDirectory,
  persistHelperReadbackEnabled,
  getOrchestratorStatus,
  submitOrchestratorPlan,
  desktopVoice,
}) {
  if (archiveDirectory) {
    try {
      const { ReadbackArchive } = require("./readbackArchive");
      session.archive = new ReadbackArchive(archiveDirectory);
    } catch {
      session.archiveError =
        "Local readback storage is unavailable. Check free disk space and folder permissions.";
    }
  }
  const watchedSenders = new WeakSet();
  const watchLifecycle = (sender) => {
    if (!sender || watchedSenders.has(sender)) return;
    watchedSenders.add(sender);
    const reset = () => {
      if (windowManager.mainWindow && windowManager.mainWindow.webContents !== sender) return;
      desktopVoice?.setEnabled(false);
      session.stop({ preserveSaved: true });
      session.pipeline({ stage: "idle" });
      void stopSpeech();
    };
    sender.on("did-start-loading", reset);
    sender.on("destroyed", reset);
  };
  const snapshot = (since) => {
    const target = {
      ...describeCurrentChannelFromEnv(),
      mode: process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE || "",
      exes: process.env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES || "",
      contactAlias: process.env.OPENWHISPR_DISCORD_CONTACT_ALIAS || "",
    };
    if (target.kind === "orchestrator" && getOrchestratorStatus) {
      target.orchestrator = getOrchestratorStatus();
    }
    const targetKey = JSON.stringify(target);
    if (since?.version === session.version && since?.targetKey === targetKey) return null;
    return { ...session.snapshot(), target, targetKey, desktopVoice: desktopVoice?.status() };
  };
  const isWindowFrame = (event, win) =>
    !!win &&
    !win.isDestroyed() &&
    event.sender === win.webContents &&
    !!event.senderFrame &&
    event.senderFrame === win.webContents.mainFrame;
  const isDictation = (event) => isWindowFrame(event, windowManager.mainWindow);
  const requireAppFrame = (event) => {
    if (!isDictation(event) && !isWindowFrame(event, windowManager.controlPanelWindow))
      throw new Error("Unauthorized hands-free request.");
  };
  const contactPath = () => {
    const fs = require("node:fs");
    const candidates = getContactRegistryCandidatePaths();
    return candidates.find((file) => fs.existsSync(file)) || candidates[0];
  };
  const allowed = (item) => {
    if (!session.canRead(item)) return false;
    if (item.speakerRole === "helper" && !isHelperReadbackEnabled()) return false;
    if (item.kind !== "discord") return true;
    return canReadContact(item);
  };
  session.on("changed", () => broadcast("hands-free-state", snapshot()));
  session.on("cancel", (item) => broadcast("hands-free-readback-cancel", item));
  session.on("dispatch", (item) => broadcast("hands-free-readback-ready", item));
  ipcMain.handle("helper-readback-settings", (event) => {
    requireAppFrame(event);
    return getHelperReadbackSettings();
  });
  ipcMain.handle("helper-readback-set-enabled", async (event, enabled) => {
    requireAppFrame(event);
    const settings = await setHelperReadbackEnabled(enabled, persistHelperReadbackEnabled);
    if (!enabled) {
      // Stop only helper attempts. Main replies and contact messages keep their
      // own queue entries; the renderer stops audio only for a matching item.
      for (const item of session.items) {
        if (
          item.speakerRole === "helper" &&
          ["pending", "queued", "reading"].includes(item.status)
        ) {
          session.skip(item.id);
        }
      }
    }
    broadcast("helper-readback-settings-changed", settings);
    return settings;
  });
  ipcMain.handle("hands-free-state", (event, since) => {
    requireAppFrame(event);
    return snapshot(since);
  });
  ipcMain.handle("desktop-voice-enabled", (event, enabled) => {
    if (!isWindowFrame(event, windowManager.controlPanelWindow) || typeof enabled !== "boolean")
      throw new Error("Only the control panel can change desktop control.");
    if (!desktopVoice) throw new Error("Desktop control requires Windows.");
    desktopVoice.setEnabled(enabled);
  });
  ipcMain.handle("desktop-voice", (event, request) => {
    if (!isDictation(event)) throw new Error("Unauthorized desktop request.");
    watchLifecycle(event.sender);
    if (!desktopVoice) return { ok: false, message: "Desktop control requires Windows." };
    return desktopVoice.handle(request);
  });
  let sendingPlan = false;
  ipcMain.handle("orchestrator-submit-plan", async (event, text) => {
    // A pasted plan must never enter generic paste, command, or question routing.
    if (!isWindowFrame(event, windowManager.controlPanelWindow))
      throw new Error("Unauthorized skill request.");
    if (sendingPlan) throw new Error("A request is already in progress.");
    if (describeCurrentChannelFromEnv().kind !== "orchestrator" || !submitOrchestratorPlan)
      throw new Error("Select the Orchestrator target first.");
    if (getOrchestratorStatus?.().mode !== "new-request")
      throw new Error("Resolve pending questions before sending a plan.");
    const plan =
      typeof text === "string" &&
      text.length <= 4050 &&
      /^use skill plan ([a-f0-9]{32}): ([\s\S]{1,4000})$/.exec(text.trim());
    if (!plan || !plan[2].trim())
      throw new Error("Paste the complete copied request from Skill packs.");
    sendingPlan = true;
    try {
      // The gateway deduplicates by request ID and checks the exact reviewed task.
      const result = await submitOrchestratorPlan(text.trim(), "skill-plan-" + plan[1]);
      return { requestId: result.request_id, reused: result.reused === true };
    } finally {
      sendingPlan = false;
    }
  });
  ipcMain.handle("hands-free-action", (event, action = {}) => {
    requireAppFrame(event);
    if (action.type === "select") session.selectConversation(action.id);
    else if (action.type === "skip") session.skip(action.id);
    else if (action.type === "stop") session.stop();
    else if (action.type === "replay") session.replay(action.id);
    else if (action.type === "navigate") {
      const source = isDictation(event) ? session.readingRef : action.source;
      const item = session.find(source);
      if (!item) throw new Error("No current agent reply is available.");
      if (item.speakerRole === "helper" && !isHelperReadbackEnabled())
        throw new Error("Enable helper summaries to replay this reply.");
      session.navigate(action.id, source);
    }
    else if (action.type === "load-saved") session.loadSaved();
    else throw new Error("Unknown inbox action.");
    return snapshot();
  });
  ipcMain.handle("hands-free-can-read", (event, ref) => {
    if (!isDictation(event)) return false;
    const item = session.find(ref);
    if (ref?.awayReadback && !canReadAwayReply(item)) return false;
    return !!item && allowed(item);
  });
  ipcMain.on("hands-free-readback-state", (event, ref, status) => {
    if (isDictation(event)) session.ack(ref, status);
  });
  ipcMain.on("hands-free-pipeline", (event, update) => {
    if (isDictation(event)) {
      // IPC handlers are installed before the dictation window is created.
      watchLifecycle(event.sender);
      session.pipeline(update);
    }
  });
  ipcMain.handle("approved-contacts-read", (event) => {
    requireAppFrame(event);
    return readContactDocument(contactPath());
  });
  ipcMain.handle("approved-contacts-save", (event, input) => {
    requireAppFrame(event);
    const result = saveContactDocument(contactPath(), input);
    // An edit can revoke consent while speech is waiting or in progress.
    reconcileDiscordReadback();
    broadcast("approved-contacts-changed", {});
    return result;
  });
  // Crash/reload cannot leave phantom 'reading' entries or old automatic speech.
  watchLifecycle(windowManager.mainWindow?.webContents);
}

module.exports = { registerHandsFreeIpc, reconcileDiscordReadback };
