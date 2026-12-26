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

function describeIdeas(ideas) {
  const transitions = ["First", "Second", "Third"];
  const sentences = ideas.map(
    (idea, index) => `${transitions[index]}, ${idea[0].toLowerCase()}${idea.slice(1)}.`
  );
  return `Here are three ideas. ${sentences.join(" ")}`;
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
  const model =
    lead && typeof focus?.model === "string" ? focus.model.trim() || undefined : undefined;
  const aliasPattern =
    lead === CODEX ? /\b(ASTRA|Sol)\b/i : lead === ANTIGRAVITY ? /\b(Neon|Carbon)\b/i : null;
  const alias = aliasPattern && model?.match(aliasPattern)?.[1];
  const agent = alias?.toLowerCase() === "astra" ? "ASTRA" : alias || lead?.agent;
  const focusLabel = alias ? `${lead.name} with ${agent}` : lead?.name || harness;
  const focusSource = focusLabel ? (ownWindow ? "before-launch" : "current") : "unavailable";
  const focusLine = focusLabel
    ? `${ownWindow ? "Last focus was" : "Focus is"} ${focusLabel}.`
    : "Chat focus is unavailable.";
  return {
    text: ideas.length
      ? describeIdeas(ideas)
      : `Hey Jacob. Project is ${projectName}. ${focusLine} How can I help you today?`,
    projectName,
    focusLabel,
    focusSource,
    harness,
    agent,
    model,
    speakerKind: lead?.kind,
  };
}

module.exports = { describeStartupGreeting };
