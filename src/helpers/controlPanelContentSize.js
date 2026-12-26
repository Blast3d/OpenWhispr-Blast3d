const dockedViewports = new WeakMap();
const desktopBounds = new WeakMap();

function nativeContentSize(win) {
  const size = win.getContentSize();
  if (size[0] > 0 && size[1] > 0) return size;
  if (win.isMinimized?.()) {
    // Windows minimizes the client area to zero while the frameless
    // control panel's renderer and captured image keep their normal size.
    const { width, height } = win.getNormalBounds();
    if (width > 0 && height > 0) return [width, height];
  }
  return size;
}

function controlPanelContentSize(win) {
  const viewport = dockedViewports.get(win);
  return viewport ? [viewport.width, viewport.height] : nativeContentSize(win);
}

function clearDockedViewport(win) {
  const bounds = desktopBounds.get(win);
  desktopBounds.delete(win);
  const emulated = dockedViewports.delete(win);
  if (win.isDestroyed()) return;
  if (emulated && !win.webContents.isDestroyed()) win.webContents.disableDeviceEmulation();
  if (bounds) win.setBounds(bounds);
}

function setDockedViewport(win, size, nativePixels = false) {
  if (!size || (win.isVisible() && !win.isMinimized())) {
    clearDockedViewport(win);
    return;
  }
  let [width, height] = nativeContentSize(win);
  // A 1200x800 compositor cannot capture a taller editor at 1:1 even with
  // emulation. Borrow a larger backing surface only while fully in the tray.
  // A minimized window must retain its normal bounds for the OS to restore.
  if (
    nativePixels &&
    !win.isVisible() &&
    !win.isMinimized() &&
    !win.isMaximized?.() &&
    !win.isFullScreen?.() &&
    win.isResizable?.() &&
    (width < size.width || height < size.height)
  ) {
    if (!desktopBounds.has(win)) desktopBounds.set(win, win.getBounds());
    const last = dockedViewports.get(win);
    if (last?.width !== size.width || last.height !== size.height) {
      win.setContentSize(size.width, size.height);
      [width, height] = nativeContentSize(win);
    }
  }
  const scale = Math.min(1, width / size.width, height / size.height);
  if (scale <= 0) return;
  const last = dockedViewports.get(win);
  if (last?.width === size.width && last.height === size.height && last.scale === scale) return;
  // Chromium lays out the same document at the editor's aspect ratio. Keep
  // its whole output inside the real compositor, including when minimized.
  win.webContents.enableDeviceEmulation({
    screenPosition: "desktop",
    viewSize: size,
    deviceScaleFactor: 0,
    scale,
  });
  dockedViewports.set(win, {
    ...size,
    scale,
    crop: {
      x: 0,
      y: 0,
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
    },
  });
}

module.exports = {
  controlPanelContentSize,
  setDockedViewport,
  clearDockedViewport,
  getDockedViewport: (win) => dockedViewports.get(win),
};
