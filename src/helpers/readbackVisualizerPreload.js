const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("openWhisprVisualizer", {
  getPlayback: () => ipcRenderer.invoke("readback-visualizer-state"),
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
  openWorkspaceDashboard: (...args) =>
    ipcRenderer.invoke("readback-visualizer-workspace-dashboard", ...args),
  onPlayback: (callback) => {
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on("readback-visualizer-playback", listener);
    return () => ipcRenderer.removeListener("readback-visualizer-playback", listener);
  },
});
