// Pure description of the current auto-send "channel" so a spoken
// "command where am I" can tell Cursor apart from VS Code Codex vs
// VS Code Claude Code, and name the Discord contact if one was opened.

function parseExeList(value) {
  return String(value || "")
    .split(",")
    .map((exe) => exe.trim().toLowerCase())
    .filter(Boolean);
}

function isAutoSubmitEnabled(value) {
  return /^true$/i.test(String(value || ""));
}

function describeCurrentChannel({
  autoSubmitEnabled,
  mode,
  exes,
  discordContactAlias,
  discordContactDisplayName,
} = {}) {
  if (!isAutoSubmitEnabled(autoSubmitEnabled)) {
    return { kind: "none", spoken: "No auto-send target." };
  }

  const normalizedMode = String(mode || "")
    .trim()
    .toLowerCase();
  const exeList = Array.isArray(exes)
    ? exes.map((exe) => String(exe).toLowerCase())
    : parseExeList(exes);

  if (normalizedMode === "hermes-cli") {
    return { kind: "hermes", spoken: "You're sending to Hermes." };
  }
  if (normalizedMode === "orchestrator") {
    return { kind: "orchestrator", spoken: "You're sending to Orchestrator." };
  }
  if (normalizedMode === "relay") {
    return { kind: "relay", spoken: "You're sending to Cogo." };
  }

  // Paste finds the target window by EXE, not by mode. Status has to follow
  // that same field, or "you're in Cursor" can be spoken while Enter goes
  // into a Discord DM leftover from the previous switch.
  if (exeList.includes("discord.exe")) {
    const name = String(discordContactDisplayName || discordContactAlias || "").trim();
    if (name) {
      return { kind: "discord", spoken: `You're in Discord, chatting with ${name}.` };
    }
    return { kind: "discord", spoken: "You're in Discord." };
  }

  if (normalizedMode === "cursor-agent-chat" || exeList.includes("cursor.exe")) {
    return { kind: "cursor", spoken: "You're in Cursor." };
  }

  if (normalizedMode === "vscode-claude-code") {
    return { kind: "vscode-claude-code", spoken: "You're in VS Code Claude Code." };
  }

  if (normalizedMode === "vscode-antigravity") {
    return { kind: "vscode-antigravity", spoken: "You're in Antigravity in VS Code." };
  }

  if (normalizedMode === "vscode-codex-chat" || normalizedMode === "vscode-terminal") {
    return { kind: "vscode-codex", spoken: "You're in VS Code Codex." };
  }

  if (exeList.includes("ms-teams.exe") || exeList.includes("teams.exe")) {
    return { kind: "teams", spoken: "You're in Teams." };
  }

  if (
    exeList.some(
      (exe) => exe === "code.exe" || exe === "code - insiders.exe" || exe === "codium.exe"
    )
  ) {
    return { kind: "vscode", spoken: "You're in VS Code." };
  }

  if (exeList.includes("notepad.exe")) {
    return { kind: "notepad", spoken: "You're in Notepad." };
  }

  if (exeList.includes("antigravity.exe")) {
    return { kind: "antigravity", spoken: "You're in Antigravity desktop." };
  }

  if (exeList.includes("windsurf.exe")) {
    return { kind: "windsurf", spoken: "You're in Windsurf." };
  }

  if (
    exeList.includes("chrome.exe") ||
    exeList.includes("msedge.exe") ||
    exeList.includes("firefox.exe") ||
    exeList.includes("brave.exe")
  ) {
    return { kind: "browser", spoken: "You're in the browser." };
  }

  return { kind: "unknown", spoken: "Auto-send is on, but I don't recognize this target." };
}

function describeCurrentChannelFromEnv(env = process.env) {
  return describeCurrentChannel({
    autoSubmitEnabled: env.OPENWHISPR_AUTO_SUBMIT_VSCODE,
    mode: env.OPENWHISPR_AUTO_SUBMIT_TARGET_MODE,
    exes: env.OPENWHISPR_AUTO_SUBMIT_TARGET_EXES,
    discordContactAlias: env.OPENWHISPR_DISCORD_CONTACT_ALIAS,
    discordContactDisplayName: env.OPENWHISPR_DISCORD_CONTACT_NAME,
  });
}

module.exports = {
  describeCurrentChannel,
  describeCurrentChannelFromEnv,
  isAutoSubmitEnabled,
  parseExeList,
};
