const { BrowserWindow } = require("electron");
const { handsFreeSession, RESPONSE_CHANNELS } = require("./handsFreeSession");
let completionObserver = null;

function setCompletionNotificationObserver(observer) {
  completionObserver = typeof observer === "function" ? observer : null;
}

function broadcastToWindows(channel, data) {
  if (RESPONSE_CHANNELS[channel]) {
    const original = data;
    data = handsFreeSession.receive(RESPONSE_CHANNELS[channel], data);
    if (!data || ["filtered", "saved"].includes(data.status)) return;
    if (
      original.responseType !== "acknowledgment" &&
      completionObserver?.(RESPONSE_CHANNELS[channel], original, data)
    )
      data.remoteDelivery = true;
    if (original.notificationOnly && !data.remoteDelivery) return;
  }
  const windows = BrowserWindow.getAllWindows();
  windows.forEach((win) => {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, data);
    }
  });
}

module.exports = { broadcastToWindows, setCompletionNotificationObserver };
