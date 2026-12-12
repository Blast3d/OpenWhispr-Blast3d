const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("openWhisprVisualizer", {
  getPlayback: () => ipcRenderer.invoke("readback-visualizer-state"),
  onCommands: (callback) => {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on("readback-visualizer-commands", listener);
    return () => ipcRenderer.removeListener("readback-visualizer-commands", listener);
  },
  onSpotify: (callback) => {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on("readback-visualizer-spotify", listener);
    return () => ipcRenderer.removeListener("readback-visualizer-spotify", listener);
  },
  getSettings: () => ipcRenderer.invoke("readback-visualizer-settings"),
  saveSettings: (patch) => ipcRenderer.invoke("readback-visualizer-save-settings", patch),
  getActivity: () => ipcRenderer.invoke("readback-visualizer-activity-state"),
  selectActivitySession: (id) => ipcRenderer.invoke("readback-visualizer-activity-select", id),
  clearActivity: () => ipcRenderer.invoke("readback-visualizer-activity-clear"),
  onActivity: (callback) => {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on("readback-visualizer-activity", listener);
    return () => ipcRenderer.removeListener("readback-visualizer-activity", listener);
  },
  getClaudeActivity: () => ipcRenderer.invoke("readback-visualizer-claude-activity-state"),
  selectClaudeActivitySession: (id) =>
    ipcRenderer.invoke("readback-visualizer-claude-activity-select", id),
  clearClaudeActivity: () => ipcRenderer.invoke("readback-visualizer-claude-activity-clear"),
  onClaudeActivity: (callback) => {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on("readback-visualizer-claude-activity", listener);
    return () => ipcRenderer.removeListener("readback-visualizer-claude-activity", listener);
  },
  openDashboard: () => ipcRenderer.invoke("readback-visualizer-dashboard"),
  getAntigravityActivity: () =>
    ipcRenderer.invoke("readback-visualizer-antigravity-activity-state"),
  selectAntigravityActivitySession: (id) =>
    ipcRenderer.invoke("readback-visualizer-antigravity-activity-select", id),
  clearAntigravityActivity: () =>
    ipcRenderer.invoke("readback-visualizer-antigravity-activity-clear"),
  onAntigravityActivity: (callback) => {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on("readback-visualizer-antigravity-activity", listener);
    return () => ipcRenderer.removeListener("readback-visualizer-antigravity-activity", listener);
  },
  getGrokActivity: () => ipcRenderer.invoke("readback-visualizer-grok-activity-state"),
  selectGrokActivitySession: (id) =>
    ipcRenderer.invoke("readback-visualizer-grok-activity-select", id),
  clearGrokActivity: () => ipcRenderer.invoke("readback-visualizer-grok-activity-clear"),
  onGrokActivity: (callback) => {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on("readback-visualizer-grok-activity", listener);
    return () => ipcRenderer.removeListener("readback-visualizer-grok-activity", listener);
  },
  openWorkspaceDashboard: (...args) =>
    ipcRenderer.invoke("readback-visualizer-workspace-dashboard", ...args),
  getMissionSummary: (...args) => ipcRenderer.invoke("readback-visualizer-mission", ...args),
  getTeamMix: (runId) => ipcRenderer.invoke("readback-visualizer-team-mix", runId),
  listTeamMixRuns: () => ipcRenderer.invoke("readback-visualizer-team-mix-runs"),
  saveTeamMix: (patch) => ipcRenderer.invoke("readback-visualizer-team-mix-save", patch),
  onPlayback: (callback) => {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on("readback-visualizer-playback", listener);
    return () => ipcRenderer.removeListener("readback-visualizer-playback", listener);
  },
});
