// The renderer may request the selected voice, but only the main process
// can recognize the exact announcement. Free-form replies take a separate route.
const { isAstraModel } = require("./astraModels");
const { describeCurrentChannel } = require("./channelStatus");

const feedback = new Map();
function add(text, speakerKind) {
  feedback.set(text, { speakerKind });
}

for (const text of [
  "There is no Orchestrator question waiting.",
  "You're sending to Cogo. Open Cogo in ChatGPT and select Cogo again to bind its composer. Nothing is sent to the passive mailbox.",
  "You're sending to Cogo. Cogo desktop chat is selected. UI submission does not confirm cloud receipt.",
  "Paused.",
  "Listening resumed.",
  "Nothing to send.",
  "Replaced selection.",
  "Home audio active.",
  "Away audio active.",
  "That audio profile's microphone is unavailable.",
  "Busy mode. Results and questions will go to Discord.",
  "Completion calls enabled.",
  "Completion notifications off.",
  "Completion notifications need setup. Check your approved contact.",
  "I only heard part of that command. Please say the full command again.",
  "I didn't catch that target. Please say the full command again.",
  "I couldn't tell which channel you're in.",
  "Auto-send target cleared",
  "Notepad is ready.",
  "Couldn't bring Notepad to the foreground. Try switching again.",
  "No auto-send target.",
  "Auto-send is on, but I don't recognize this target.",
  "Readback on.",
  "Discord readback on.",
  "All readback on.",
  "Agent readback on.",
  "You're in VS Code.",
  "You're in Teams.",
  "You're in Notepad.",
  "You're in Windsurf.",
  "You're in the browser.",
  "You're in Discord.",
])
  add(text);

for (const state of ["on", "off"]) {
  add("Question readback " + state + ".");
  add("Automatic question focus " + state + ".");
}
for (const label of ["Tasks", "Memory", "Orchestrator"]) {
  add("Opening " + label + " in VS Code.");
  add("I couldn't open " + label + " in VS Code.");
}
for (const [label, mode, speaker] of [
  ["Codex", "vscode-codex-chat", "codex"],
  ["Claude Code", "vscode-claude-code", "claude-code"],
  ["Antigravity in VS Code", "vscode-antigravity", "antigravity"],
]) {
  add(describeCurrentChannel({ autoSubmitEnabled: "true", mode }).spoken, speaker);
  add(label + " selected and its composer focused.", speaker);
  add(
    label +
      " selected, but its composer could not be focused. Open the " +
      label +
      " sidebar and try again.",
    speaker
  );
}
for (const text of [
  "I couldn't select a Codex question answer field.",
  "Switch to Codex first, then say Clanker answer question.",
  "Open the Codex question in the active editor, then repeat Clanker answer question. Dictation is held until you retry or switch targets.",
  "I couldn't verify one visible Codex question answer field. Open the question, then repeat Clanker answer question, or switch targets to resume ordinary dictation.",
  "Question answer selected. Your next spoken answer will fill it and send it.",
  "Question answer selected. Your next dictation will fill it without sending. Repeat Clanker answer question for another dictation.",
])
  add(text, "codex");

const questionNotices = new Set([
  "I couldn't select the question's answer box. Please open the question panel.",
  "I couldn't confirm the question answer was sent. Please check the question panel before trying again.",
]);

add("You're in Cursor.", "cursor");
add("You're in Antigravity desktop.", "antigravity");
add("Antigravity desktop is ready.", "antigravity");
add("Couldn't open or focus Antigravity desktop. Try switching again.", "antigravity");
for (const label of ["Hermes", "Orchestrator", "Cogo"]) add("You're sending to " + label + ".");
for (const label of [
  "Chrome",
  "Edge",
  "Browser",
  "Notepad",
  "Windsurf",
  "Teams",
  "Discord",
  "Hermes",
  "Orchestrator",
  "Cogo",
  "Cursor",
  "Codex chat",
  "Claude Code",
  "Antigravity desktop",
  "Antigravity in VS Code",
]) {
  const kind = {
    Cursor: "cursor",
    "Codex chat": "codex",
    "Claude Code": "claude-code",
    "Antigravity desktop": "antigravity",
    "Antigravity in VS Code": "antigravity",
  }[label];
  add("Auto-send target set to " + label, kind);
}

function announcementVoice(text, options, startup) {
  if (
    options.readbackVoiceProvider !== "openai" ||
    options.speakerRole === "helper" ||
    options.remoteDelivery ||
    options.backend === "piper-only" ||
    typeof text !== "string"
  )
    return null;
  if (options.announcement === "startup") {
    if (!startup?.text || startup.text !== text || options.queue !== true) return null;
    const voice = { speakerKind: startup.speakerKind };
    if (voice.speakerKind === "codex" && typeof startup.model === "string") {
      // The focused composer can show a display label instead of the API ID.
      const model = startup.model
        .toLowerCase()
        .replace(/ (?:low|medium|high|xhigh|ultra)$/, "")
        .replace(/ /g, "-");
      if (isAstraModel(model)) voice.speakerModel = model;
    }
    return voice;
  }
  if (
    options.announcement === "question-notice" &&
    options.queue === true &&
    questionNotices.has(text)
  )
    return { speakerKind: "codex" };
  if (options.announcement !== "feedback" || options.queue) return null;
  // Exact lookup excludes contacts, message bodies, raw errors and suffixes.
  return feedback.get(text) || null;
}

module.exports = { announcementVoice };
