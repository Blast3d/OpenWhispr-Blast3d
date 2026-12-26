"use strict";

const { randomUUID } = require("node:crypto");
const { isTrustedAppNavigation } = require("./appNavigation");
const { normalizePanelInput } = require("./controlPanelInput");
const { compositeChildImage, readRaster } = require("./controlPanelComposite");
const { encodeFrame } = require("./controlPanelPatches");
const {
  controlPanelContentSize,
  getDockedViewport,
  setDockedViewport,
  clearDockedViewport,
} = require("./controlPanelContentSize");

function surfaceError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function unavailable() {
  return surfaceError(503, "panel_unavailable", "Waiting for the OpenWhispr control panel.");
}

function stale() {
  return surfaceError(409, "stale_frame", "The control panel changed. Refresh its frame.");
}

// Capture and hit-test the same app-owned surfaces without activating the OS window.
class ControlPanelSurface {
  constructor(windowManager, appLocation) {
    this.windowManager = windowManager;
    this.appLocation = appLocation;
    this.contents = null;
    this.stamp = null;
    this.capture = null;
    this.inputContents = null;
    this.keyboardContents = null;
    this.dragContents = null;
    this.detachTimer = null;
    this.invalidate = () => {
      clearTimeout(this.rasterTimer);
      this.previous = null;
      this.stamp = null;
      this.keyboardContents = null;
      this.dragContents = null;
    };
    this.onNavigation = (details, _url, _inPlace, mainFrame) => {
      if (details.isMainFrame ?? mainFrame) this.invalidate();
    };
    this.onDetach = () => {
      clearTimeout(this.detachTimer);
      this.detachTimer = null;
      this.inputContents = null;
      this.dragContents = null;
    };
    this.restoreDesktop = () => {
      if (this.window) clearDockedViewport(this.window);
    };
    this.onRenderProcessGone = () => {
      this.restoreDesktop();
      this.invalidate();
    };
    this.onDestroyed = () => this.dispose();
  }

  track(win) {
    const contents = win.webContents;
    if (this.contents === contents) return;
    this.dispose();
    this.window = win;
    this.contents = contents;
    win.on("show", this.restoreDesktop);
    win.on("restore", this.restoreDesktop);
    win.on("closed", this.onDestroyed);
    contents.on("did-start-navigation", this.onNavigation);
    contents.on("did-navigate", this.invalidate);
    contents.on("render-process-gone", this.onRenderProcessGone);
    contents.on("destroyed", this.onDestroyed);
  }

  dispose() {
    this.releaseInput();
    const contents = this.contents;
    if (this.window) {
      this.restoreDesktop();
      if (!this.window.isDestroyed()) {
        this.window.removeListener("show", this.restoreDesktop);
        this.window.removeListener("restore", this.restoreDesktop);
        this.window.removeListener("closed", this.onDestroyed);
      }
      this.window = null;
    }
    this.contents = null;
    this.invalidate();
    if (!contents || contents.isDestroyed()) return;
    contents.removeListener("did-start-navigation", this.onNavigation);
    contents.removeListener("did-navigate", this.invalidate);
    contents.removeListener("render-process-gone", this.onRenderProcessGone);
    contents.removeListener("destroyed", this.onDestroyed);
  }

  releaseInput() {
    clearTimeout(this.detachTimer);
    this.detachTimer = null;
    const contents = this.inputContents;
    this.inputContents = null;
    if (!contents || contents.isDestroyed()) return;
    contents.debugger.removeListener("detach", this.onDetach);
    if (contents.debugger.isAttached()) contents.debugger.detach();
  }

  current() {
    const win = this.windowManager.controlPanelWindow;
    if (!win || win.isDestroyed()) throw unavailable();
    if (!win.isEnabled()) {
      throw surfaceError(409, "panel_busy", "Finish the OpenWhispr dialog on the desktop.");
    }
    const contents = win.webContents;
    if (contents.isDestroyed() || contents.isCrashed() || contents.isLoadingMainFrame()) {
      throw unavailable();
    }
    const url = contents.getURL();
    if (
      !isTrustedAppNavigation(url, this.appLocation()) ||
      new URL(url).searchParams.get("panel") !== "true"
    )
      throw unavailable();
    this.track(win);
    const viewport = getDockedViewport(win);
    const [dipWidth, dipHeight] = controlPanelContentSize(win);
    const zoom = contents.getZoomFactor();
    const width = Math.round(dipWidth / zoom);
    const height = Math.round(dipHeight / zoom);
    if (width < 1 || height < 1) throw unavailable();
    const workspace = this.windowManager.workspaceDashboards?.getDockedView?.(win) ?? null;
    const previous = this.stamp;
    if (
      !previous ||
      previous.dipWidth !== dipWidth ||
      previous.dipHeight !== dipHeight ||
      previous.viewport !== viewport ||
      previous.zoom !== zoom ||
      previous.workspace !== workspace
    ) {
      this.invalidate();
      this.stamp = {
        width,
        height,
        dipWidth,
        dipHeight,
        zoom,
        viewport,
        workspace,
        instance: randomUUID(),
      };
    }
    return this.stamp;
  }

  frame(size, cursor) {
    if (this.capture && (size !== undefined || cursor !== this.captureCursor)) {
      // Only share a capture if both observers expect the same base and format.
      return this.capture.catch(() => {}).then(() => this.frame(size, cursor));
    }
    if (!this.capture) {
      this.captureCursor = cursor;
      this.capture = this.takeFrame(size, cursor).finally(() => {
        this.capture = null;
      });
    }
    return this.capture;
  }

  async captureWorkspace(stamp, options) {
    if (!stamp.workspace) return null;
    // A newly attached hidden view can finish loading before Chromium paints it.
    for (const delay of [0, 50, 100, 150]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (this.stamp !== stamp || this.current() !== stamp) throw stale();
      try {
        const image = await stamp.workspace.contents.capturePage(undefined, options);
        if (!image.isEmpty()) return image;
      } catch (error) {
        if (!/display surface not available/i.test(error.message)) throw error;
      }
    }
    throw unavailable();
  }

  async takeFrame(size, cursor) {
    if (
      !this.windowManager.controlPanelWindow ||
      this.windowManager.controlPanelWindow.isDestroyed()
    ) {
      await this.windowManager.createControlPanelWindow({ show: false });
    }
    if (size !== undefined) {
      this.current(); // Validate and bind this document before changing its layout.
      setDockedViewport(this.window, size, cursor !== undefined);
    }
    const stamp = this.current();
    this.windowManager.notePanelCapture?.();
    const options = { stayHidden: true, stayAwake: true };
    const [base, child] = await Promise.all([
      this.contents.capturePage(stamp.viewport?.crop, options),
      this.captureWorkspace(stamp, options),
    ]);
    if (this.stamp !== stamp || this.current() !== stamp) throw stale();
    if (base.isEmpty() || child?.isEmpty()) throw unavailable();
    const image = child
      ? compositeChildImage(
          require("electron").nativeImage,
          base,
          child,
          { width: stamp.dipWidth, height: stamp.dipHeight },
          stamp.workspace.bounds
        )
      : base;
    const { width, height, instance } = stamp;
    if (cursor !== undefined) {
      const raster = readRaster(image, "control panel");
      if (raster.width * raster.height <= 16_777_216) {
        const prior = this.previous;
        const match =
          prior?.id === cursor &&
          prior.raster.width === raster.width &&
          prior.raster.height === raster.height;
        const patches = await encodeFrame(raster, match ? prior.raster : null);
        if (this.stamp !== stamp || this.current() !== stamp) throw stale();
        const id = patches.length ? randomUUID() : cursor;
        // One bounded reference across all viewers. A lost response, resize or
        // competing viewer simply requires a complete image on the next poll.
        this.previous = { id, raster };
        clearTimeout(this.rasterTimer);
        this.rasterTimer = setTimeout(() => {
          this.previous = null;
          this.restoreDesktop();
        }, 5000);
        this.rasterTimer.unref();
        return {
          width,
          height,
          instance,
          id,
          base: match ? cursor : null,
          full:
            patches.reduce((area, patch) => area + patch.width * patch.height, 0) >
            (raster.width * raster.height) / 2,
          pixelWidth: raster.width,
          pixelHeight: raster.height,
          patches,
        };
      }
    }
    return { width, height, instance, data: image.toJPEG(85).toString("base64") };
  }

  inputTarget(stamp, event, params) {
    const workspace = stamp.workspace;
    if (!workspace) return this.contents;
    if (event.kind !== "pointer") {
      if (this.keyboardContents?.isDestroyed?.()) this.keyboardContents = null;
      return this.keyboardContents || this.contents;
    }

    const { bounds, contents, zoom } = workspace;
    const x = params.x * stamp.zoom - bounds.x;
    const y = params.y * stamp.zoom - bounds.y;
    const inside = x >= 0 && y >= 0 && x < bounds.width && y < bounds.height;
    if (this.dragContents?.isDestroyed?.()) this.dragContents = null;
    const target =
      (event.action !== "wheel" && this.dragContents) || (inside ? contents : this.contents);
    if (target === contents) {
      params.x = x / zoom;
      params.y = y / zoom;
    }
    return target;
  }

  async input({ instance, event }) {
    if (!this.stamp || instance !== this.stamp.instance) throw stale();
    const stamp = this.current();
    if (instance !== stamp.instance) throw stale();
    let command;
    try {
      command = normalizePanelInput(event, stamp.width, stamp.height);
    } catch {
      throw surfaceError(400, "invalid_input", "Invalid control panel input.");
    }
    const target = this.inputTarget(stamp, event, command.params);
    if (event.kind === "pointer" && target === this.contents && stamp.viewport) {
      command.params.x *= stamp.viewport.scale;
      command.params.y *= stamp.viewport.scale;
    }
    const input = target.debugger;
    if (target !== this.inputContents) {
      this.releaseInput();
      if (input.isAttached()) {
        throw surfaceError(409, "panel_busy", "Another debugger is using the control panel.");
      }
      input.attach("1.3");
      this.inputContents = target;
      input.once("detach", this.onDetach);
    }
    // Closing/hiding a VS Code window stops input without a final HTTP request.
    // Return the debugger to other local tools after a short idle period.
    clearTimeout(this.detachTimer);
    this.detachTimer = setTimeout(() => {
      this.dragContents = null;
      this.releaseInput();
    }, 10000);
    this.detachTimer.unref();
    const startedDrag = event.kind === "pointer" && event.action === "down";
    const previousDrag = this.dragContents;
    const previousKeyboard = this.keyboardContents;
    if (event.kind === "pointer") {
      if (startedDrag) this.dragContents = this.keyboardContents = target;
      if (event.action === "up" && !event.buttons) this.dragContents = null;
    }
    try {
      await input.sendCommand(command.method, command.params);
    } catch (error) {
      if (startedDrag) {
        this.dragContents = previousDrag;
        this.keyboardContents = previousKeyboard;
      }
      throw error;
    }
    return { ok: true };
  }
}

module.exports = { ControlPanelSurface };
