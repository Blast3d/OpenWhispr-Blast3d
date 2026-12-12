const { spawn } = require("node:child_process");
const { EventEmitter } = require("node:events");
const { existsSync } = require("node:fs");
const path = require("node:path");

const BANDS = 32;

// The helper owns process loopback. Only complete, quantized frequency levels
// cross the pipe. Share one helper across the desktop and all docked views.
class SpotifySpectrum extends EventEmitter {
  constructor(app, logger, launch) {
    super();
    this.logger = logger;
    this.launch = launch || (() => {
      if (process.platform !== "win32") return null;
      const root = app.isPackaged ? process.resourcesPath : path.join(__dirname, "../../resources");
      const exe = path.join(root, "bin", "spotify-spectrum.exe");
      if (!existsSync(exe)) return null;
      return spawn(exe, [], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    });
    this.views = new Set();
    this.enabled = true;
    this.packet = { sequence: 0, bands: null };
  }

  // The desktop and webviews share this sequenced channel. A settings-only
  // change must wake long polls too, even if Spotify is paused or disabled.
  configure({ spotify, spotifyStyle, spotifyTarget }) {
    const previous = this.packet.music;
    if (
      previous && previous.spotify === spotify &&
      previous.spotifyStyle === spotifyStyle && previous.spotifyTarget === spotifyTarget
    ) return;
    this.music = { spotify, spotifyStyle, spotifyTarget };
    this.setEnabled(spotify);
    // Disabling a live capture already published the final null frame.
    if (this.packet.music !== this.music) this.publish(this.packet.bands);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    this.sync();
  }

  watch(view, active) {
    if (active) this.views.add(view);
    else this.views.delete(view);
    this.sync();
  }

  sync() {
    if (!this.enabled || !this.views.size) {
      clearTimeout(this.retry);
      this.retry = null;
      const child = this.child;
      this.child = null;
      child?.kill();
      this.clear();
      return;
    }
    if (this.child || this.retry) return;
    let child;
    try {
      child = this.launch();
    } catch (error) {
      this.logger.warn("Spotify spectrum unavailable", { error: error.message });
    }
    if (!child) return;
    this.child = child;
    let tail = Buffer.alloc(0);
    child.stdout.on("data", (chunk) => {
      if (child !== this.child) return;
      const bytes = tail.length ? Buffer.concat([tail, chunk]) : chunk;
      const end = bytes.length - (bytes.length % BANDS);
      tail = bytes.subarray(end);
      if (!end) return;
      // Drop queued frames after a main-thread stall instead of replaying them.
      const levels = bytes.subarray(end - BANDS, end);
      if (!levels.some(Boolean)) return;
      this.publish(Array.from(levels));
      clearTimeout(this.expiry);
      this.expiry = setTimeout(() => this.clear(), 550);
      this.expiry.unref?.();
    });
    const ended = () => {
      if (child !== this.child) return;
      this.child = null;
      this.clear();
      this.retry = setTimeout(() => {
        this.retry = null;
        this.sync();
      }, 4000);
      this.retry.unref?.();
    };
    child.once("error", ended);
    child.once("close", ended);
  }

  clear() {
    clearTimeout(this.expiry);
    if (this.packet.bands) this.publish(null);
  }

  publish(bands) {
    this.packet = { sequence: this.packet.sequence + 1, bands };
    if (this.music) this.packet.music = this.music;
    this.emit("changed", this.packet);
  }
}

module.exports = SpotifySpectrum;
