const { execFile } = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");

const execute = promisify(execFile);
const actions = new Set(["status", "play", "pause", "next", "previous"]);

// Reuse the Spotify-only Windows session checks used by the local MCP server.
// Never send a global media key or retry a skip after an uncertain result.
async function spotifyCommand(action, app, run = execute) {
  if (!actions.has(action)) throw new Error("Unknown Spotify action");
  if (process.platform !== "win32" || !process.env.LOCALAPPDATA) {
    return "Spotify voice controls require Windows.";
  }
  const python = path.join(
    process.env.LOCALAPPDATA,
    "OpenWhispr",
    "spotify-mcp-venv",
    "Scripts",
    "python.exe"
  );
  const root = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, "../../tools");
  const script = path.join(root, "spotify-mcp", "server.py");
  try {
    const { stdout } = await run(python, ["-I", "-X", "utf8", script, "--voice", action], {
      windowsHide: true,
      timeout: 12000,
      maxBuffer: 16384,
    });
    if (stdout.trim()) return stdout.trim().slice(0, 300);
  } catch (error) {
    if (error.code === "ENOENT") return "Install the OpenWhispr Spotify helper first.";
  }
  return "Spotify could not confirm the request. Check the player before trying again.";
}

module.exports = { spotifyCommand };
