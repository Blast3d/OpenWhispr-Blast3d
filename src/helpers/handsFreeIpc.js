const { handsFreeSession: session } = require("./handsFreeSession");
const { describeCurrentChannelFromEnv } = require("./channelStatus");
const { getContactRegistryCandidatePaths, resolveApprovedContact } = require("./approvedContacts");
const { readContactDocument, saveContactDocument } = require("./approvedContactEditor");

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

function registerHandsFreeIpc({ ipcMain, windowManager, broadcast, stopSpeech, archiveDirectory }) {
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
    const targetKey = JSON.stringify(target);
    if (since?.version === session.version && since?.targetKey === targetKey) return null;
    return { ...session.snapshot(), target, targetKey };
  };
  const isDictation = (event) => {
    const win = windowManager.mainWindow;
    return win && !win.isDestroyed() && event.sender === win.webContents;
  };
  const contactPath = () => {
    const fs = require("node:fs");
    const candidates = getContactRegistryCandidatePaths();
    return candidates.find((file) => fs.existsSync(file)) || candidates[0];
  };
  const allowed = (item) => {
    if (!session.canRead(item)) return false;
    if (item.kind !== "discord") return true;
    return canReadContact(item);
  };
  session.on("changed", () => broadcast("hands-free-state", snapshot()));
  session.on("cancel", (item) => broadcast("hands-free-readback-cancel", item));
  session.on("dispatch", (item) => broadcast("hands-free-readback-ready", item));
  ipcMain.handle("hands-free-state", (_event, since) => snapshot(since));
  ipcMain.handle("hands-free-action", (_event, action = {}) => {
    if (action.type === "select") session.selectConversation(action.id);
    else if (action.type === "skip") session.skip(action.id);
    else if (action.type === "stop") session.stop();
    else if (action.type === "replay") session.replay(action.id);
    else if (action.type === "load-saved") session.loadSaved();
    else throw new Error("Unknown inbox action.");
    return snapshot();
  });
  ipcMain.handle("hands-free-can-read", (event, ref) => {
    const item = session.find(ref);
    return !!isDictation(event) && !!item && allowed(item);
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
  ipcMain.handle("approved-contacts-read", () => readContactDocument(contactPath()));
  ipcMain.handle("approved-contacts-save", (_event, input) => {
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
