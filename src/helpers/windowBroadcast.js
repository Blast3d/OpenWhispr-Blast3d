const { BrowserWindow } = require("electron");
const { handsFreeSession, RESPONSE_CHANNELS } = require("./handsFreeSession");

function broadcastToWindows(channel, data) {
  if (RESPONSE_CHANNELS[channel]) {
    data = handsFreeSession.receive(RESPONSE_CHANNELS[channel], data);
    if (!data || ["filtered", "saved"].includes(data.status)) return;
  }
  const windows = BrowserWindow.getAllWindows();
  windows.forEach((win) => {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, data);
    }
  });
}

module.exports = { broadcastToWindows };
