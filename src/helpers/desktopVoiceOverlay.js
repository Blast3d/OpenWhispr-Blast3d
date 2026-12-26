const path = require("node:path");

const MODES = new Set(["controls", "point", "preview", "working", "listening"]);
const DISPLAY_EVENTS = ["display-added", "display-removed", "display-metrics-changed"];

// UI Automation reports physical pixels. Electron places windows in DIPs, with a
// different physical origin and scale on each monitor. Clip before converting so
// a control across a monitor seam still gets exactly one number.
function projectTargets(screen, controls, selectedId, removed) {
  const displays = screen.getAllDisplays().map(({ id, bounds, scaleFactor }) => ({
    id,
    bounds,
    pixels: screen.dipToScreenRect(null, bounds),
    scale: scaleFactor,
    targets: [],
  }));
  controls.forEach(({ id, x, y, width, height }, index) => {
    if (removed?.has(index + 1)) return;
    if (selectedId != null && id !== selectedId) return;
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return;
    let best;
    for (const display of displays) {
      const { pixels, scale } = display;
      const left = Math.max(x, pixels.x);
      const top = Math.max(y, pixels.y);
      const w = Math.min(x + width, pixels.x + pixels.width) - left;
      const h = Math.min(y + height, pixels.y + pixels.height) - top;
      if (w <= 0 || h <= 0 || (best && w * h <= best.area)) continue;
      best = {
        display,
        area: w * h,
        target: {
          number: index + 1,
          x: Math.round((left - pixels.x) / scale),
          y: Math.round((top - pixels.y) / scale),
          width: Math.max(1, Math.round(w / scale)),
          height: Math.max(1, Math.round(h / scale)),
        },
      };
    }
    if (best) best.display.targets.push(best.target);
  });
  return displays.filter((display) => display.targets.length);
}

function createDesktopVoiceOverlay({ BrowserWindow, screen } = require("electron")) {
  const surfaces = new Map();
  const numbered = new Map();
  let generation = 0;
  let disposed = false;
  let idleTimer;

  // A native 'closed' event can arrive after the next show on the same display.
  function retire(id, win) {
    surfaces.delete(id);
    if (!win.isDestroyed()) win.destroy();
  }

  function reset() {
    generation++;
    numbered.clear();
    clearTimeout(idleTimer);
    for (const [id, { win }] of surfaces) retire(id, win);
  }

  function open({ id, bounds }) {
    const win = new BrowserWindow({
      ...bounds,
      title: "Desktop voice controls",
      show: false,
      focusable: false,
      skipTaskbar: true,
      frame: false,
      resizable: false,
      movable: false,
      fullscreenable: false,
      hasShadow: false,
      transparent: true,
      alwaysOnTop: true,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: "desktop-voice-overlay",
        devTools: false,
      },
    });
    const entry = { win };
    surfaces.set(id, entry);
    win.setIgnoreMouseEvents(true);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.once("render-process-gone", () => {
      if (surfaces.get(id) === entry) reset();
    });
    win.once("closed", () => {
      if (surfaces.get(id) === entry) surfaces.delete(id);
    });
    entry.loaded = win.loadFile(path.join(__dirname, "desktopVoiceOverlay.html"));
    return entry;
  }

  // Load the isolated page while recognition settles. No control metadata or
  // paint instructions cross into a window until the command is confirmed.
  function warm(controls) {
    if (disposed || numbered.size) return;
    try {
      for (const display of projectTargets(screen, controls, null)) {
        if (surfaces.has(display.id)) continue;
        const entry = open(display);
        void Promise.resolve(entry.loaded).catch(() => {
          if (surfaces.get(display.id) === entry) retire(display.id, entry.win);
        });
      }
      clearTimeout(idleTimer);
      if (surfaces.size) idleTimer = setTimeout(reset, 15000).unref();
    } catch {
      reset();
    }
  }

  async function show(controls, selectedId = null, status = "controls", removed) {
    if (disposed) return false;
    clearTimeout(idleTimer);
    numbered.clear();
    const revision = ++generation;
    let deadline;
    try {
      const displays = projectTargets(screen, controls, selectedId, removed);
      if (!displays.length) {
        hide();
        return false;
      }
      for (const [id, { win }] of surfaces) {
        if (win.isDestroyed() || !displays.some((display) => display.id === id)) retire(id, win);
      }
      const paint = Promise.all(
        displays.map(async (display) => {
          const { win, loaded } = surfaces.get(display.id) || open(display);
          await loaded;
          if (revision !== generation || win.isDestroyed()) return false;
          // Only numeric geometry, an enum and a boolean cross this boundary.
          // No preload, application bridge, names, transcript, or UIA identifiers.
          const frame = {
            targets: display.targets,
            selected: selectedId != null,
            mode: MODES.has(status) ? status : "controls",
          };
          const numbers = await win.webContents.executeJavaScript(
            `window.drawTargets(${JSON.stringify(frame)})`
          );
          if (revision !== generation || win.isDestroyed()) return false;
          if (!win.isVisible()) win.showInactive();
          return { win, numbers };
        })
      );
      // A stalled renderer must not block command completion or show later.
      const painted = await Promise.race([
        paint,
        new Promise((resolve) => {
          deadline = setTimeout(() => resolve(null), 2000).unref();
        }),
      ]);
      if (revision !== generation) return false;
      if (!painted) {
        reset();
        return false;
      }
      if (painted.some((result) => !result?.numbers?.length)) {
        hide();
        return false;
      }
      if (selectedId == null && status === "controls") {
        for (const { win, numbers } of painted) {
          for (const number of numbers) numbered.set(number, win);
        }
      }
      return true;
    } catch {
      // A failed or superseded paint must never bring a hidden overlay back.
      if (revision === generation) reset();
      return false;
    } finally {
      clearTimeout(deadline);
    }
  }

  // A snapshot can outlive its UI, or have controls outside the screen or
  // under another badge. Permit only numbers the current renderer actually drew.
  function hasNumber(number) {
    const win = numbered.get(number);
    return Boolean(win && !win.isDestroyed() && win.isVisible());
  }

  function hide() {
    generation++;
    numbered.clear();
    clearTimeout(idleTimer);
    for (const { win } of surfaces.values()) {
      if (!win.isDestroyed()) win.hide();
    }
    // Keep a renderer warm for the next command, then release full-screen textures.
    if (surfaces.size) idleTimer = setTimeout(reset, 15000).unref();
  }

  function destroy() {
    disposed = true;
    for (const event of DISPLAY_EVENTS) screen.off(event, reset);
    reset();
  }

  for (const event of DISPLAY_EVENTS) screen.on(event, reset);
  return { warm, show, hide, destroy, hasNumber };
}

module.exports = { createDesktopVoiceOverlay };
