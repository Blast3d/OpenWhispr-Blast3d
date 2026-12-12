const { spawn } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");

// One pipe for all speech sources. The native helper restores its own session
// volumes on EOF, including when Electron exits without a normal shutdown.
function attachSpotifyDucking(app, onSpeechPlayback, logger, launch) {
  if (!launch && process.platform !== "win32") return;
  const start = launch || (() => {
    const root = app.isPackaged ? process.resourcesPath : path.join(__dirname, "../../resources");
    const exe = path.join(root, "bin", "spotify-duck.exe");
    if (!existsSync(exe)) return null;
    return spawn(exe, [], { windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
  });
  const active = new Set();
  let child = null;

  function update(playing) {
    try {
      if (!child && playing) {
        const helper = start();
        if (!helper) return;
        child = helper;
        const disconnected = () => {
          if (child !== helper) return;
          child = null;
          helper.stdin?.destroy();
        };
        helper.once("close", disconnected);
        helper.once("error", disconnected);
        helper.stdin.on("error", disconnected);
      }
      child?.stdin.write(playing ? "1" : "0");
    } catch (error) {
      child?.stdin?.destroy();
      child = null;
      logger.warn("Spotify volume control unavailable", { error: error.message });
    }
  }

  const unsubscribe = onSpeechPlayback(({ type, id }) => {
    const playing = active.size > 0;
    if (type === "reset") active.clear();
    else if (type === "playing") active.add(id);
    else if (type === "ended") active.delete(id);
    if (playing !== (active.size > 0)) update(!playing);
  });
  app.once("before-quit", () => {
    unsubscribe();
    active.clear();
    child?.stdin.end();
  });
}

module.exports = attachSpotifyDucking;
