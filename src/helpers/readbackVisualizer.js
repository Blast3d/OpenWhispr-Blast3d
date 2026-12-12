const path = require("node:path");
const fs = require("node:fs/promises");
const { app, BrowserWindow, ipcMain } = require("electron");
const { onSpeechPlayback } = require("./speechFeedback");
const debugLogger = require("./debugLogger");
const VisualizerSettings = require("./visualizerSettings");
const { VisualizerWindowState, fitBounds } = require("./visualizerWindowState");
const { codexActivity } = require("./codexActivity");
const { claudeActivity } = require("./claudeActivity");
const { antigravityActivity } = require("./antigravityActivity");
const { grokActivity } = require("./grokActivity");
const WorkspaceDashboards = require("./workspaceDashboards");
const TeamMixBridge = require("./teamMixBridge");
const SpotifySpectrum = require("./spotifySpectrum");
const { EventEmitter } = require("node:events");

const MAX_AUDIO_BYTES = 64 * 1024 * 1024;

class ReadbackVisualizer {
  constructor(windowManager) {
    this.windowManager = windowManager;
    this.window = null;
    this.playback = null;
    this.sequence = 0;
    this.dashboards = new WorkspaceDashboards({ windowManager, logger: debugLogger });
    this.teamMix = new TeamMixBridge({ logger: debugLogger });
    this.settings = new VisualizerSettings(
      path.join(app.getPath("userData"), "visualizer-controls.json")
    );
    this.windowState = new VisualizerWindowState(
      path.join(app.getPath("userData"), "visualizer-window.json")
    );
    this.windowSaveTimer = null;
    this.spotify = new SpotifySpectrum(app, debugLogger);
    this.spotify.setEnabled(this.settings.snapshot().spotify !== false);
    this.spotify.on("changed", (packet) => {
      const contents = this.window?.webContents;
      if (contents && !this.window.isDestroyed() && !contents.isDestroyed?.()) {
        contents.send("readback-visualizer-spotify", packet);
      }
    });
    this.activitySubscriptions = [];
    this.commands = new EventEmitter();
    this.commands.packet = { sequence: 0, show: false };
    ipcMain.handle("readback-visualizer-commands", async (event, request) => {
      if (!this.isSender(event, this.windowManager.mainWindow) || typeof request?.show !== "boolean")
        return false;
      if (request.show && (!this.window || this.window.isDestroyed())) {
        const result = await this.open({ focus: false });
        if (!result.success) return false;
      }
      const packet = { sequence: this.commands.packet.sequence + 1, show: request.show, at: Date.now() };
      for (const key of ["feedback", "readback", "discord", "questions", "focus"])
        packet[key] = request[key] === true;
      this.commands.packet = packet;
      this.commands.emit("changed", packet);
      const win = this.window;
      if (win && !win.isDestroyed()) {
        if (request.show && win.isMinimized()) win.restore();
        win.webContents.send("readback-visualizer-commands", packet);
      }
      return true;
    });
    this.activityChannels = [];
    this.unsubscribe = onSpeechPlayback((event) => this.onPlayback(event));
    ipcMain.handle("readback-visualizer-open", (event) => {
      if (!this.isSender(event, this.windowManager.controlPanelWindow)) return { success: false };
      return this.open();
    });
    ipcMain.handle("readback-visualizer-state", (event) => {
      if (!this.isSender(event, this.window)) return null;
      return this.snapshot();
    });
    ipcMain.handle("readback-visualizer-settings", (event) => {
      if (!this.isSender(event, this.window)) return null;
      return this.settings.snapshot();
    });
    ipcMain.handle("readback-visualizer-save-settings", (event, patch) => {
      if (!this.isSender(event, this.window)) return { success: false };
      try {
        return { success: true, settings: this.saveSettings(patch) };
      } catch (error) {
        debugLogger.warn("Visualizer controls could not be saved", { error: error.message });
        return { success: false, error: "Could not save visualizer controls." };
      }
    });
    this.registerActivity("activity", codexActivity);
    this.registerActivity("claude-activity", claudeActivity);
    this.registerActivity("antigravity-activity", antigravityActivity);
    this.registerActivity("grok-activity", grokActivity);
    ipcMain.handle("readback-visualizer-dashboard", async (event) => {
      if (!this.isSender(event, this.window)) return { success: false };
      await this.windowManager.createControlPanelWindow();
      return { success: true };
    });
    ipcMain.handle("readback-visualizer-workspace-dashboard", (event, ...args) => {
      if (!this.isSender(event, this.window) || args.length !== 1) return { success: false };
      return this.openWorkspaceDashboard(args[0]);
    });
    ipcMain.handle("readback-visualizer-mission", (event, ...args) => {
      if (!this.isSender(event, this.window) || args.length > 1) return null;
      return this.getMissionSummary(...args);
    });
    ipcMain.handle("readback-visualizer-team-mix", (event, ...args) => {
      if (!this.isSender(event, this.window) || args.length > 1) return { success: false };
      return this.teamMix.get(args[0]);
    });
    ipcMain.handle("readback-visualizer-team-mix-runs", (event, ...args) => {
      if (!this.isSender(event, this.window) || args.length !== 0) return { success: false };
      return this.teamMix.runs();
    });
    ipcMain.handle("readback-visualizer-team-mix-save", (event, ...args) => {
      if (!this.isSender(event, this.window) || args.length !== 1) return { success: false };
      return this.teamMix.save(args[0]);
    });
    app.once("before-quit", () => this.dispose());
  }

  saveSettings(patch) {
    const settings = this.settings.update(patch);
    this.spotify.setEnabled(settings.spotify !== false);
    return settings;
  }

  registerActivity(name, feed) {
    const channel = `readback-visualizer-${name}`;
    const listener = (packet) => {
      if (!this.window || this.window.isDestroyed()) return;
      try {
        this.window.webContents.send(channel, packet);
      } catch (error) {
        debugLogger.debug("Visualizer activity window closed during delivery", {
          error: error.message,
        });
      }
    };
    feed.on("changed", listener);
    this.activitySubscriptions.push(() => feed.off("changed", listener));
    for (const [action, handler] of Object.entries({
      state: () => feed.snapshot(),
      select: (id) => {
        feed.selectSession(id);
        return feed.snapshot();
      },
      clear: () => {
        feed.clear();
        return feed.snapshot();
      },
    })) {
      const command = `${channel}-${action}`;
      this.activityChannels.push(command);
      ipcMain.handle(command, (event, value) => {
        if (!this.isSender(event, this.window)) return null;
        return handler(value);
      });
    }
  }

  openWorkspaceDashboard(id) {
    return this.dashboards.open(id);
  }

  getMissionSummary(...args) {
    return require("./visualizerMission").getMissionSummary(...args);
  }

  isSender(event, window) {
    return Boolean(
      window &&
      !window.isDestroyed() &&
      event.sender === window.webContents &&
      event.senderFrame === window.webContents.mainFrame
    );
  }

  async open({ focus = true } = {}) {
    if (this.window && !this.window.isDestroyed()) {
      if (this.window.isMinimized()) this.window.restore();
      if (focus) {
        this.window.show();
        this.window.focus();
      } else this.window.showInactive();
      return { success: true };
    }
    const { screen } = require("electron");
    const workAreas =
      screen && typeof screen.getAllDisplays === "function"
        ? screen.getAllDisplays().map((display) => display.workArea)
        : [];
    const defaults = {
      width: 1100,
      height: 820,
      minWidth: 390,
      minHeight: 520,
    };
    const bounds = fitBounds(this.windowState.load(), workAreas, defaults);
    const window = new BrowserWindow({
      ...(bounds.x !== undefined && bounds.y !== undefined ? { x: bounds.x, y: bounds.y } : {}),
      width: bounds.width,
      height: bounds.height,
      minWidth: 390,
      minHeight: 520,
      title: "OpenWhispr Voice Visualizer",
      backgroundColor: "#050c12",
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, "readbackVisualizerPreload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: "readback-visualizer",
        autoplayPolicy: "no-user-gesture-required",
      },
    });
    this.window = window;
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());

    const saveState = () => {
      if (!window || window.isDestroyed()) return;
      const normalBounds =
        typeof window.getNormalBounds === "function"
          ? window.getNormalBounds()
          : typeof window.getBounds === "function"
            ? window.getBounds()
            : {};
      const maximized = typeof window.isMaximized === "function" ? window.isMaximized() : false;
      this.windowState.save({
        ...normalBounds,
        maximized,
      });
    };

    const scheduleSave = () => {
      if (this.windowSaveTimer) {
        clearTimeout(this.windowSaveTimer);
      }
      this.windowSaveTimer = setTimeout(() => {
        this.windowSaveTimer = null;
        saveState();
      }, 500);
    };

    window.on("resize", scheduleSave);
    window.on("move", scheduleSave);
    window.on("maximize", scheduleSave);
    window.on("unmaximize", scheduleSave);
    window.on("close", () => {
      if (this.windowSaveTimer) {
        clearTimeout(this.windowSaveTimer);
        this.windowSaveTimer = null;
      }
      saveState();
    });
    window.once("closed", () => {
      this.spotify.watch(window, false);
      if (this.windowSaveTimer) {
        clearTimeout(this.windowSaveTimer);
        this.windowSaveTimer = null;
      }
      if (this.window === window) this.window = null;
    });
    try {
      await window.loadFile(
        path.join(
          __dirname,
          app.isPackaged ? "../dist" : "../public",
          "readback-visualizer/index.html"
        )
      );
      if (!window.isDestroyed()) {
        this.spotify.watch(window, true);
        if (bounds.maximized) {
          window.maximize();
        }
        if (focus) window.show();
        else window.showInactive();
      }
      return { success: true };
    } catch (error) {
      if (!window.isDestroyed()) window.destroy();
      debugLogger.warn("Voice visualizer could not open", { error: error.message });
      return { success: false };
    }
  }

  snapshot() {
    const state = this.playback;
    if (!state?.audio || !state.startedAt) return { sequence: this.sequence, state: "idle" };
    return {
      sequence: this.sequence,
      state: "playing",
      id: state.id,
      audio: state.audio,
      startedAt: state.startedAt,
      durationMs: state.durationMs,
      text: state.text,
      speakerRole: state.speakerRole,
      ...(state.speakerRole === "helper"
        ? {
            speakerId: state.speakerId,
            speakerName: state.speakerName,
            speakerKind: state.speakerKind,
          }
        : {}),
    };
  }

  publish() {
    this.sequence += 1;
    if (this.window && !this.window.isDestroyed()) {
      this.window.webContents.send("readback-visualizer-playback", this.snapshot());
    }
  }

  onPlayback(event) {
    if (event.type === "ready") {
      const state = {
        ...event,
        speakerRole: event.speakerRole === "helper" ? "helper" : "main",
        speakerId:
          event.speakerRole !== "helper"
            ? undefined
            : typeof event.speakerId === "string" &&
                /^(?:helper:(?:[a-f0-9]{64}|unknown)|orchestrator:[a-f0-9]{32})$/.test(event.speakerId)
              ? event.speakerId
              : "helper:unknown",
        speakerName:
          event.speakerRole === "helper" &&
          typeof event.speakerName === "string" &&
          event.speakerName.length <= 80 &&
          !/[\u0000-\u001f\u007f]/u.test(event.speakerName)
            ? event.speakerName.trim() || undefined
            : undefined,
        speakerKind:
          event.speakerRole === "helper" &&
          typeof event.speakerKind === "string" &&
          /^[a-z][a-z-]{0,31}$/.test(event.speakerKind)
            ? event.speakerKind
            : undefined,
        audio: null,
        startedAt: null,
      };
      this.playback = state;
      this.publish();
      void this.loadAudio(state);
    } else if (event.type === "playing" && this.playback?.id === event.id) {
      this.playback.startedAt = event.startedAt;
      if (this.playback.audio) this.publish();
    } else if (
      event.type === "reset" ||
      (event.type === "ended" && this.playback?.id === event.id)
    ) {
      this.playback = null;
      this.publish();
    }
  }

  async loadAudio(state) {
    try {
      const stat = await fs.stat(state.wavPath);
      if (stat.size < 44 || stat.size > MAX_AUDIO_BYTES)
        throw new Error("Visualizer audio size is outside its limit");
      const audio = await fs.readFile(state.wavPath);
      if (
        audio.length > MAX_AUDIO_BYTES ||
        audio.toString("ascii", 0, 4) !== "RIFF" ||
        audio.toString("ascii", 8, 12) !== "WAVE"
      ) {
        throw new Error("Visualizer audio is not a supported WAV");
      }
      if (this.playback !== state) return;
      state.audio = audio;
      if (state.startedAt) this.publish();
    } catch (error) {
      debugLogger.debug("Voice visualization unavailable for this clip", { error: error.message });
    }
  }

  dispose() {
    this.spotify.setEnabled(false);
    if (this.windowSaveTimer) {
      clearTimeout(this.windowSaveTimer);
      this.windowSaveTimer = null;
    }
    this.unsubscribe();
    for (const unsubscribe of this.activitySubscriptions) unsubscribe();
    this.playback = null;
    for (const channel of [
      "readback-visualizer-open",
      "readback-visualizer-commands",
      "readback-visualizer-state",
      "readback-visualizer-dashboard",
      "readback-visualizer-workspace-dashboard",
      "readback-visualizer-mission",
      "readback-visualizer-settings",
      "readback-visualizer-save-settings",
      "readback-visualizer-team-mix",
      "readback-visualizer-team-mix-runs",
      "readback-visualizer-team-mix-save",
      ...this.activityChannels,
    ])
      ipcMain.removeHandler(channel);
  }
}

module.exports = ReadbackVisualizer;
