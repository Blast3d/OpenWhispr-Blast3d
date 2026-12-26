"use strict";

// The control panel deliberately disables Chromium's background throttling.
// A hidden window can still have a viewer, but only while frames are requested.
function trackPanelActivity(win) {
  let mirrored = false;
  let expiry;
  let last;
  function update() {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return;
    const mode = win.isVisible() && !win.isMinimized() ? "desktop" : mirrored ? "mirror" : "hidden";
    if (mode !== last) {
      win.webContents.send("panel-activity", mode);
      last = mode;
    }
  }
  for (const name of ["show", "restore", "hide", "minimize"]) win.on(name, update);
  win.webContents.on("did-finish-load", () => {
    last = undefined;
    update();
  });
  win.once("closed", () => clearTimeout(expiry));
  return () => {
    if (expiry) return expiry.refresh();
    mirrored = true;
    update();
    expiry = setTimeout(() => {
      expiry = null;
      mirrored = false;
      update();
    }, 2500);
    expiry.unref();
  };
}

module.exports = { trackPanelActivity };
