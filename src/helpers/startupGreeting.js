const fs = require("node:fs/promises");
const path = require("node:path");

const CODEX = { name: "Codex", agent: "Codex", kind: "codex" };
const CLAUDE_CODE = { name: "Claude Code", agent: "Claude", kind: "claude-code" };
const ANTIGRAVITY = { name: "Antigravity", kind: "antigravity" };
const CURSOR = { name: "Cursor", kind: "cursor" };
const COPILOT = { name: "GitHub Copilot", agent: "Copilot" };

const editorLeads = new Map([
  ["openai.chatgpt", CODEX],
  ["anthropic.claude-code", CLAUDE_CODE],
  ["google.google-antigravity", ANTIGRAVITY],
  ["github.copilot-chat", COPILOT],
]);
const desktopLeads = new Map([
  ["codex", CODEX],
  ["claude", { name: "Claude Desktop", agent: "Claude", kind: "claude-code" }],
  ["antigravity", ANTIGRAVITY],
  ["cursor", CURSOR],
]);
const appNames = new Map([
  ["code", "VS Code"],
  ["code - insiders", "VS Code Insiders"],
  ["codium", "VSCodium"],
  ["chatgpt", "ChatGPT"],
  ["discord", "Discord"],
  ["discordcanary", "Discord Canary"],
  ["discordptb", "Discord PTB"],
  ["notepad", "Notepad"],
  ["explorer", "File Explorer"],
  ["windowsterminal", "Windows Terminal"],
  ["powershell", "PowerShell"],
  ["pwsh", "PowerShell"],
  ["cmd", "Command Prompt"],
  ["chrome", "Chrome"],
  ["msedge", "Microsoft Edge"],
  ["firefox", "Firefox"],
  ["brave", "Brave"],
]);

const ideaLists = [
  [
    "Build a tool that maps a folder of survey photos",
    "Make a voice shortcut that turns a rough note into a task",
    "Build a local viewer for comparing drone flight logs",
    "Prototype a test dashboard that groups failures by cause",
    "Make a utility that checks a CSV before importing it",
  ],
  [
    "Sketch a weekend app that tracks 3D prints and material use",
    "Design a field checklist that works offline",
    "Prototype a personal dashboard for projects and deadlines",
    "Make a pocket app for recording measurements by voice",
    "Build a small app that turns screenshots into searchable notes",
    "Make a desktop timer with a quick voice note at the end",
  ],
  [
    "Get a quick news brief on local AI tools",
    "Catch up on drone and mapping news",
    "Get a quick brief on updates to VS Code and its coding assistants",
    "Catch up on open-source speech recognition",
    "Get a short brief on what's new in 3D printing",
    "Catch up on browser and web development news",
    "Get a quick brief on recent Windows developer tools",
  ],
];
// Pairwise coprime lengths keep each idea fresh on the next launch and
// give 210 distinct combinations before the rotation returns to its start.
const rotationLength = ideaLists.reduce((total, ideas) => total * ideas.length, 1);

async function rotateStartupIdeas(directory) {
  const statePath = path.join(directory, "startup-greeting-index");
  const storedIndex = await fs.readFile(statePath, "utf8").catch(() => "");
  const index = /^\d{1,3}$/.test(storedIndex) ? Number(storedIndex) % rotationLength : 0;
  await fs.writeFile(statePath, String((index + 1) % rotationLength)).catch(() => {});

  return ideaLists.map((choices) => choices[index % choices.length]);
}

function describeStartupGreeting(ideas, foreground, launchFocus) {
  const projectName = "OpenWhispr";
  const ownWindow = foreground?.exeName?.toLowerCase() === "openwhispr.exe";
  const focus = ownWindow ? launchFocus : foreground;
  const exeName = focus?.exeName?.toLowerCase();
  const exe = (exeName === "openwhispr.exe" ? undefined : exeName)
    ?.match(/^([a-z0-9][a-z0-9 ._+-]{0,63})\.exe$/i)?.[1]
    .toLowerCase();
  const editor = appNames.get(exe);
  const editorLead = ["code", "code - insiders", "codium"].includes(exe)
    ? editorLeads.get(focus?.extension)
    : undefined;
  const lead = editorLead || desktopLeads.get(exe);
  const harness = editorLead ? `${editor} ${editorLead.name}` : lead?.name || editor || exe;
  const model = lead && typeof focus?.model === "string" ? focus.model.trim() || undefined : undefined;
  const aliasPattern =
    lead === CODEX ? /\b(ASTRA|Sol)\b/i : lead === ANTIGRAVITY ? /\b(Neon|Carbon)\b/i : null;
  const alias = aliasPattern && model?.match(aliasPattern)?.[1];
  const agent = alias?.toLowerCase() === "astra" ? "ASTRA" : alias || lead?.agent;
  const focusLabel = alias ? `${lead.name} with ${agent}` : lead?.name || harness;
  const focusSource = focusLabel ? (ownWindow ? "before-launch" : "current") : "unavailable";
  const focusLine = focusLabel
    ? `${ownWindow ? "Last focus was" : "Focus is"} ${focusLabel}.`
    : "Chat focus is unavailable.";
  const suggestions = ideas.length
    ? ` Here are a few ideas to get started. ${ideas.join(". ")}.`
    : "";
  return {
    text: `Hey Jacob. Project is ${projectName}. ${focusLine} How can I help you today?${suggestions}`,
    projectName,
    focusLabel,
    focusSource,
    harness,
    agent,
    model,
    speakerKind: lead?.kind,
  };
}

module.exports = { rotateStartupIdeas, describeStartupGreeting };
