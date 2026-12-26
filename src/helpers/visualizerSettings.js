const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const MAX_SETTINGS_BYTES = 16 * 1024;
const DEFAULT_SETTINGS = Object.freeze({
  palette: "vesper",
  flow: 80,
  morph: 100,
  response: 100,
  spikes: 100,
  size: 100,
  workerSize: 100,
  workerSpeed: 100,
  workerLiquid: 100,
  workerFlow: 100,
  motion: null,
  spotify: true,
  spotifyStyle: "vesper",
  spotifyTarget: "both",
  controlsOpen: false,
  activityOpen: true,
  claudeActivityOpen: true,
  antigravityActivityOpen: true,
  grokActivityOpen: true,
});
const RANGES = {
  flow: [20, 180],
  morph: [30, 140],
  response: [0, 180],
  spikes: [0, 160],
  size: [65, 150],
  workerSize: [50, 150],
  workerSpeed: [15, 180],
  workerLiquid: [20, 160],
  workerFlow: [20, 180],
};
const PALETTES = new Set(["vesper", "halcyon", "nyx", "aurelia"]);
const SPOTIFY_STYLES = new Set(["vesper", "prism", "orbit", "cracktro"]);
const SPOTIFY_TARGETS = new Set(["both", "desktop", "vscode"]);

function normalize(patch, previous) {
  const result = { ...previous };
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return result;
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = patch[key];
    const range = RANGES[key];
    const valid = range
      ? typeof value === "number" &&
        Number.isFinite(value) &&
        value >= range[0] &&
        value <= range[1]
      : key === "palette"
        ? PALETTES.has(value)
        : key === "spotifyStyle"
          ? SPOTIFY_STYLES.has(value)
          : key === "spotifyTarget"
            ? SPOTIFY_TARGETS.has(value)
            : typeof value === "boolean" || (key === "motion" && value === null);
    if (valid) result[key] = value;
  }
  return result;
}

class VisualizerSettings {
  constructor(filePath) {
    this.filePath = filePath;
    this.settings = { ...DEFAULT_SETTINGS };
    let fd;
    try {
      fd = fs.openSync(filePath, "r");
      const buffer = Buffer.alloc(MAX_SETTINGS_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const read = fs.readSync(fd, buffer, length, buffer.length - length, length);
        if (!read) break;
        length += read;
      }
      if (length > MAX_SETTINGS_BYTES) return;
      this.settings = normalize(JSON.parse(buffer.toString("utf8", 0, length)), this.settings);
    } catch {
      // A missing, damaged, or unreadable settings file must not prevent startup.
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  snapshot() {
    return { ...this.settings };
  }

  update(patch) {
    const next = normalize(patch, this.settings);
    if (Object.keys(next).every((key) => next[key] === this.settings[key])) return this.snapshot();
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
    let fd;
    try {
      fd = fs.openSync(temporaryPath, "wx", 0o600);
      fs.writeFileSync(fd, JSON.stringify(next) + "\n", "utf8");
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(temporaryPath, this.filePath);
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
    this.settings = next;
    return this.snapshot();
  }
}

module.exports = VisualizerSettings;
