const fs = require("fs");
const os = require("os");
const path = require("path");

// Discord snowflakes are 17–20 digit IDs. Anything else is refused so a
// placeholder or display name can never be stuffed into a discord:// URL.
const DISCORD_SNOWFLAKE_RE = /^\d{17,20}$/;

function isDiscordSnowflake(value) {
  return DISCORD_SNOWFLAKE_RE.test(String(value || "").trim());
}

function buildDiscordOpenUrl({ channelId, userId } = {}) {
  const channel = String(channelId || "").trim();
  if (isDiscordSnowflake(channel)) {
    return { url: `discord://-/channels/@me/${channel}`, method: "dm-channel" };
  }
  const user = String(userId || "").trim();
  if (isDiscordSnowflake(user)) {
    return { url: `discord://-/users/${user}`, method: "user-profile" };
  }
  return { url: null, method: null };
}

function getDiscordInstallRoot() {
  const localAppData =
    process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localAppData, "Discord");
}

function getDiscordLaunchPath() {
  const override = String(process.env.OPENWHISPR_DISCORD_PATH || "").trim();
  if (override) return override;

  const root = getDiscordInstallRoot();
  let best = null;
  let bestMtime = 0;
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith("app-")) continue;
      const exe = path.join(root, entry.name, "Discord.exe");
      try {
        const mtime = fs.statSync(exe).mtimeMs;
        if (mtime > bestMtime) {
          bestMtime = mtime;
          best = exe;
        }
      } catch {
        // Missing Discord.exe in that version folder.
      }
    }
  } catch {
    // Discord is not installed in the default location.
  }
  return best || path.join(root, "Update.exe");
}

module.exports = {
  buildDiscordOpenUrl,
  getDiscordLaunchPath,
  isDiscordSnowflake,
};
