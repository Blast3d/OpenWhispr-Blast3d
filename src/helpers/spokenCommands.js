// Spoken-command parser for the hands-free dictation loop.
// Kept Electron-free so the alias/target patterns can be unit-tested.

const SPOKEN_VSCODE_PATTERN = "(?:v\\s*s\\s*code|vs\\s*code|visual\\s+studio\\s+code|vscode|code)";
// "clot" and "claw" are how the streaming recognizer rendered "Claude" in real
// transcripts (October 11, 2026), as "CL code" was for "Claude Code".
const SPOKEN_CLAUDE_WORD_PATTERN =
  "(?:claude|claud|cloud|clawed|claw|clod|clode|clot|clock|c\\s+clock)";
const SPOKEN_CLAUDE_CODE_PATTERN =
  "(?:cl\\s+code|" +
  SPOKEN_CLAUDE_WORD_PATTERN +
  "(?:\\s+code)?|" +
  SPOKEN_CLAUDE_WORD_PATTERN +
  "\\s+in\\s+" +
  SPOKEN_VSCODE_PATTERN +
  "|" +
  SPOKEN_VSCODE_PATTERN +
  "\\s+" +
  SPOKEN_CLAUDE_WORD_PATTERN +
  "(?:\\s+code)?)";
// Known apps first so "switch to visual studio code" is not eaten as the
// single-word alias "visual". The trailing alias is how `clanker switch to
// Manny` reaches the approved-contacts handler.
const SPOKEN_CONTACT_ALIAS_PATTERN = "[a-z][a-z0-9'-]{0,31}";
const SPOKEN_ANTIGRAVITY_NAME = "(?:antigravity|anti[\\s-]+gravity)";
const SPOKEN_ANTIGRAVITY_PATTERN =
  `(?:${SPOKEN_ANTIGRAVITY_NAME}(?:\\s+desktop)?|(?:v\\s*s\\s*code|visual\\s+studio\\s+code)\\s+${SPOKEN_ANTIGRAVITY_NAME})`;
const SPOKEN_DOT_NAME_PATTERN = "(?:cogo|relay)";
const SPOKEN_EXCLUDE_DOT_NAME_PATTERN = "(?!" + SPOKEN_DOT_NAME_PATTERN + "(?![a-z0-9'-]))";
const SPOKEN_APP_TARGET_PATTERN =
  "(?:" +
  SPOKEN_CLAUDE_CODE_PATTERN +
  // "dex" is how the recognizer rendered "Codex" when the first syllable dropped.
  "|(?:codex|dex)(?:\\s+terminal)?|" +
  SPOKEN_VSCODE_PATTERN +
  "(?:\\s+terminal)?|" +
  // "curser" is how dictation usually renders Cursor; the optional suffix
  // lets "switch to cursor agent/chat/composer" land on the same target.
  "(?:cursors?|curser)(?:\\s+(?:agent|chat|composer|ai))?|" +
  SPOKEN_ANTIGRAVITY_PATTERN +
  // "nopad", "note pad" and "totepad" are real renderings of Notepad.
  "|orchestrator|" +
  SPOKEN_DOT_NAME_PATTERN +
  "|hermes|windsurf|discord|teams|(?:notepad|nopad|note\\s+pad|totepad)|chrome|edge|browser)";
// clanker-prefixed launch/focus phrases for Antigravity so `clanker open
// antigravity` or `clanker focus antigravity` opens and focuses it without
// turning ordinary phrases like "let's open antigravity" into commands.
const SPOKEN_OPEN_ANTIGRAVITY_PATTERN =
  "(?:(?:open|launch|focus(?:\\s+on)?|open\\s+and\\s+focus(?:\\s+on)?)\\s+(?:the\\s+)?" +
  SPOKEN_ANTIGRAVITY_PATTERN +
  ")";
const SPOKEN_TARGET_PATTERN =
  "(?:" + SPOKEN_APP_TARGET_PATTERN + "|" + SPOKEN_CONTACT_ALIAS_PATTERN + ")";
// "switch totepad" is the recognizer running "switch to" and "Notepad" together;
// the lookahead keeps this from turning "switch" plus any word into a command.
const SPOKEN_ROUTING_VERB_PATTERN =
  "(?:switch(?:\\s+target)?\\s+to|switch(?=\\s+totepad\\b)|set(?:\\s+auto\\s*send|\\s+autosend)?(?:\\s+target)?\\s+to|auto\\s*send\\s+to|autosend\\s+to|send\\s+to|sent\\s+to)";
const SPOKEN_TARGET_VERB_PATTERN =
  "(?:" + SPOKEN_ROUTING_VERB_PATTERN + "|send|sent)\\s+(?:the\\s+)?";
const SPOKEN_TARGET_COMMAND_PATTERN = SPOKEN_TARGET_VERB_PATTERN + SPOKEN_TARGET_PATTERN;
// Selected dot names require the deliberate clanker prefix.
const SPOKEN_BARE_TARGET_COMMAND_PATTERN =
  "(?:" +
  SPOKEN_TARGET_VERB_PATTERN +
  SPOKEN_EXCLUDE_DOT_NAME_PATTERN +
  SPOKEN_APP_TARGET_PATTERN +
  "|" +
  // A bare "send it" / "send the email" is dictation, not a contact or finish.
  // Generic contact aliases still work after an explicit routing verb.
  SPOKEN_ROUTING_VERB_PATTERN +
  "\\s+(?:the\\s+)?" +
  SPOKEN_EXCLUDE_DOT_NAME_PATTERN +
  SPOKEN_CONTACT_ALIAS_PATTERN +
  ")";
const SPOKEN_OFF_COMMAND_PATTERN =
  "(?:(?:auto\\s*send|autosend|auto\\s*submit|autosubmit)(?:\\s+(?:off|disabled?|false))?|stop\\s+auto\\s*send|disable\\s+auto\\s*send|turn\\s+off\\s+auto\\s*send|switch\\s+target\\s+off|clear\\s+target)";
const SPOKEN_PAUSE_COMMAND_PATTERN =
  "(?:pause|pause\\s+dictation|stop\\s+taking\\s+dictation|mute\\s+dictation)";
const SPOKEN_UNPAUSE_COMMAND_PATTERN =
  "(?:unpause|resume|resume\\s+dictation|continue\\s+dictation|start\\s+taking\\s+dictation)";
const SPOKEN_AUDIO_PROFILE_COMMAND_PATTERN =
  "(?:(?:switch|set)\\s+(?:to\\s+)?(?:the\\s+)?(?:home|away)(?:\\s+(?:audio|setup|profile|mode))?|" +
  "(?:home|away)\\s+(?:audio|setup|profile|mode))";
// The streaming recognizer has rendered the deliberate phrase as "answered question".
const SPOKEN_ANSWER_QUESTION_COMMAND_PATTERN = "answer(?:ed)?\\s+(?:the\\s+)?question";
// "where am I" / "what channel" — spoken status of the auto-send target.
// Requires the clanker prefix so ordinary dictation of those words is kept.
const SPOKEN_CHANNEL_STATUS_COMMAND_PATTERN =
  "(?:where(?:\\s+am\\s+i(?:\\s+sending)?)?|" +
  "what(?:'?s|s)?(?:\\s+my)?\\s+channel(?:\\s+am\\s+i(?:\\s+in)?)?|" +
  "which\\s+channel(?:\\s+am\\s+i(?:\\s+in)?)?|" +
  "who\\s+am\\s+i\\s+(?:talking\\s+to|chatting\\s+with)|" +
  "current\\s+(?:target|channel)|" +
  "(?:channel\\s+)?status)";
const SPOKEN_READBACK_CHANNEL_PATTERN = "(?:agent|discord|all)";
const SPOKEN_READBACK_ACTION_TAIL_PATTERN =
  "(?:(?:response\\s+)?read\\s*back|reading\\s+(?:back|responses?)|talking)";
const SPOKEN_STOP_READBACK_COMMAND_PATTERN =
  "(?:(?:stop|disable|turn\\s+off)\\s+(?:response\\s+)?read\\s*back|" +
  "(?:stop|disable|turn\\s+off)\\s+reading\\s+(?:back|responses?)|" +
  "(?:stop|disable|turn\\s+off)\\s+talking)";
const SPOKEN_START_READBACK_COMMAND_PATTERN =
  "(?:(?:start|enable|turn\\s+on|resume)\\s+(?:response\\s+)?read\\s*back|" +
  "(?:start|enable|turn\\s+on|resume)\\s+reading\\s+(?:back|responses?)|" +
  "(?:start|enable|turn\\s+on|resume)\\s+talking)";
const SPOKEN_SCOPED_STOP_READBACK_COMMAND_PATTERN =
  "(?:(?:stop|disable|turn\\s+off)\\s+" +
  SPOKEN_READBACK_CHANNEL_PATTERN +
  "\\s+" +
  SPOKEN_READBACK_ACTION_TAIL_PATTERN +
  ")";
const SPOKEN_SCOPED_START_READBACK_COMMAND_PATTERN =
  "(?:(?:start|enable|turn\\s+on|resume)\\s+" +
  SPOKEN_READBACK_CHANNEL_PATTERN +
  "\\s+" +
  SPOKEN_READBACK_ACTION_TAIL_PATTERN +
  ")";
const SPOKEN_READBACK_COMMAND_PATTERN =
  "(?:" +
  SPOKEN_SCOPED_STOP_READBACK_COMMAND_PATTERN +
  "|" +
  SPOKEN_SCOPED_START_READBACK_COMMAND_PATTERN +
  "|" +
  SPOKEN_STOP_READBACK_COMMAND_PATTERN +
  "|" +
  SPOKEN_START_READBACK_COMMAND_PATTERN +
  ")";
const SPOKEN_FINISH_COMMAND_PATTERN =
  "(?:(?:send|sent|sense|sentence|commands?)\\s+(?:and\\s+)?(?:now|it)|(?:i'?m\\s+)?done|finish)";
// Short local-transcription fragments can append a polite sign-off after a
// complete command (for example, "Clanker where am I, thank you"). This is
// considered only as a fallback after normal parsing fails, so actual dictated
// text is never changed unless it reveals a valid trailing command.
const SPOKEN_TRAILING_COURTESY_PATTERN = /(?:[\s,.;:!?]+)(?:thank\s+you|thanks?|please)\s*[.!?]*$/i;
const SPOKEN_ANY_COMMAND_PATTERN =
  "(?:" +
  SPOKEN_PAUSE_COMMAND_PATTERN +
  "|" +
  SPOKEN_UNPAUSE_COMMAND_PATTERN +
  "|" +
  SPOKEN_AUDIO_PROFILE_COMMAND_PATTERN +
  "|" +
  SPOKEN_ANSWER_QUESTION_COMMAND_PATTERN +
  "|" +
  SPOKEN_CHANNEL_STATUS_COMMAND_PATTERN +
  "|" +
  SPOKEN_READBACK_COMMAND_PATTERN +
  "|" +
  SPOKEN_FINISH_COMMAND_PATTERN +
  "|" +
  SPOKEN_OFF_COMMAND_PATTERN +
  "|" +
  SPOKEN_OPEN_ANTIGRAVITY_PATTERN +
  "|" +
  SPOKEN_TARGET_COMMAND_PATTERN +
  "|" +
  SPOKEN_DOT_NAME_PATTERN +
  ")";
// Confirmed by the user as "switch to Claude Code" (October 24, 2026).
// Keep this phrase in the clanker-prefixed matcher so bare "code" routing stays unchanged.
const SPOKEN_CLAUDE_SWITCH_ALIAS = "switch tod code";
// Confirmed by the user as "switch to Codex" (October 29, 2026).
const SPOKEN_CODEX_SWITCH_ALIAS = "switch todex";
const SPOKEN_PREFIXED_COMMAND_AT_END = new RegExp(
  "^([\\s\\S]*?)(?:^|[\\s,.;:!?])clanker(?:\\s*[:;,.-]\\s*|\\s+)(" +
    SPOKEN_ANY_COMMAND_PATTERN +
    "|" +
    SPOKEN_CLAUDE_SWITCH_ALIAS.replace(/ /g, "\\s+") +
    "|" +
    SPOKEN_CODEX_SWITCH_ALIAS.replace(/ /g, "\\s+") +
    ")\\s*[.!?]*$",
  "i"
);
const SPOKEN_CUE_READBACK_COMMAND_AT_END = new RegExp(
  "^([\\s\\S]*?)(?:^|[\\s,.;:!?])(?:q|cue|queue)(?:\\s*[:;,.-]\\s*|\\s+)(" +
    SPOKEN_READBACK_COMMAND_PATTERN +
    ")\\s*[.!?]*$",
  "i"
);
const SPOKEN_BARE_TARGET_COMMAND_AT_END = new RegExp(
  "^([\\s\\S]*?)(?:^|[\\s,.;:!?])(" +
    SPOKEN_OFF_COMMAND_PATTERN +
    "|" +
    SPOKEN_BARE_TARGET_COMMAND_PATTERN +
    ")\\s*[.!?]*$",
  "i"
);
// A finished dot command with a message uses the ChatGPT route.
const SPOKEN_RELAY_AT_START = new RegExp(
  "^\\s*clanker(?:\\s*[:;,.-]\\s*|\\s+)" +
    SPOKEN_DOT_NAME_PATTERN +
    "(?:[\\s,.;:!?]+([\\s\\S]+))?$",
  "i"
);
// Prefix-anchored: the recipient is named before any optional body.
// Single-word aliases only — multi-word names are not disambiguated from
// the start of the message body.
const SPOKEN_MESSAGE_CONTACT_AT_START = new RegExp(
  "^\\s*clanker(?:\\s*[:;,.-]\\s*|\\s+)message\\s+(" +
    SPOKEN_CONTACT_ALIAS_PATTERN +
    ")(?:[\\s,.;:!?]+([\\s\\S]+))?$",
  "i"
);
// An approved name immediately after the command prefix is the short form
// for opening that person's Discord conversation. Approval happens in the
// main process, against contacts.local.json; keeping this parser generic means
// contact edits take effect without rebuilding the renderer.
const SPOKEN_DIRECT_CONTACT_AT_START = new RegExp(
  "^\\s*clanker(?:\\s*[:;,.-]\\s*|\\s+)(" +
    SPOKEN_CONTACT_ALIAS_PATTERN +
    ")(?:[\\s,.;:!?]+([\\s\\S]+))?$",
  "i"
);
// A deliberate, trailing selection is also valid after a misheard fragment or
// a repeated selection. Its preceding text is never a message to the contact.
const SPOKEN_CONTACT_SELECTION_AT_END = new RegExp(
  "(?:^|[\\s,.;:!?])clanker(?:\\s*[:;,.-]\\s*|\\s+)(" +
    SPOKEN_CONTACT_ALIAS_PATTERN +
    ")\\s*[.!?]*$",
  "i"
);
// Verbs and control words of the app's own commands. A name after `clanker` that
// is one of these is a command that was not understood, never a person: the
// recognizer turns "switch to Notepad" into "switch tod code" and the like, and
// that must not be sent down the Discord contact path. An explicit
// `clanker message <name>` can still use any alias.
const SPOKEN_RESERVED_CONTROL_WORDS = new Set([
  "show",
  "hide",
  "close",
  "switch",
  "set",
  "send",
  "sent",
  "sense",
  "sentence",
  "open",
  "launch",
  "focus",
  "auto",
  "autosend",
  "autosubmit",
  "clear",
  "home",
  "away",
  "busy",
  "call",
  "notification",
  "notifications",
  "commands",
  "i'm",
  "im",
  "stop",
  "start",
  "turn",
  "resume",
  "pause",
  "unpause",
  "mute",
  "continue",
  "answer",
  "answered",
  "where",
  "what",
  "whats",
  "which",
  "who",
  "current",
  "channel",
  "status",
  "finish",
  "done",
  "disable",
  "enable",
  "read",
  "reading",
  "readback",
]);
// Keep references to the wake word as a noun in ordinary dictation.
const SPOKEN_NOUN_BEFORE_COMMAND =
  /(?:^|\s)(?:the|that|this|those|these|a|an|my|your|our|his|her|their|its|last|next|previous|first|second|another|each|every|which|what|same|voice|spoken|npm|git|build|shell|terminal|cli|sql|bash|powershell)$/i;
const SPOKEN_NOUN_AFTER_COMMAND = /^(?:palette|line|prompt)\b/i;
// In the supported trailing-command form, "check this" / "please note this"
// are the dictated body. Do not mistake their object pronoun for a determiner.
const SPOKEN_BODY_BEFORE_COMMAND =
  /(?:^|\s)(?:check|review|note|summarize|explain|fix)\s+(?:this|that|these|those)$/i;
const SPOKEN_CONTROL_VERB_AFTER_COMMAND =
  /^(?:switch|set|send|sent|start|stop|turn|answer|answered|pause|unpause|resume|continue|disable|enable|open|launch|focus)\b/i;
const SPOKEN_COMMAND_FRAGMENT_AT_END =
  /(?:^|[\s,.;:!?])clanker(?:\s*[:;,.-]\s*|\s+)((?:(?!\bclanker\b)[\s\S])+)$/i;
// These are unfinished forms of supported controls, not fuzzy aliases. Without
// this guard, `clanker switch to` becomes a message to a contact named "switch"
// and a streaming preview can stop the microphone before the target is spoken.
const SPOKEN_INCOMPLETE_CONTROL_PATTERNS = [
  /^(?:switch(?: target)?|set(?: (?:auto send|autosend))?(?: target)?)(?: to(?: the)?)?$/,
  /^(?:switch|set)(?: to)? the$/,
  /^(?:auto send|autosend|send|sent) to(?: the)?$/,
  /^(?:switch(?: target)?|set(?: (?:auto send|autosend))?(?: target)?|auto send|autosend|send|sent) to(?: the)? anti$/,
  /^(?:open|launch|focus(?: on)?|open and focus(?: on)?)(?: (?:the|anti))?$/,
  /^(?:send|sent) the$/,
  /^(?:stop taking|mute|continue|start taking)$/,
  /^(?:stop|disable|start|enable|turn(?: off| on)?)(?: response(?: read)?| read| reading)?$/,
  /^resume(?: response(?: read)?| read| reading)$/,
  /^(?:stop|disable|start|enable|turn(?: off| on)?|resume)(?: (?:the )?(?:agent|discord|all))(?: (?:response(?: read)?|read|reading))?$/,
  /^(?:stop|disable|turn off) auto$/,
  /^(?:answer(?:ed)?(?: the)?|message|auto)$/,
  /^where am$/,
  /^(?:what(?:'?s|s)?(?: my)?|which)(?: channel am)?$/,
  /^who(?: am(?: i(?: (?:talking|chatting))?)?)?$/,
  /^(?:current|channel)$/,
  /^(?:send|sent|sense|sentence|commands?)(?: and)?$/,
  /^i'?m$/,
];

function normalizeSpokenCommandText(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/g, "")
    .replace(/[,.]+/g, " ")
    .replace(/\s+/g, " ");
}

function unrecognizedSpokenCommand(commandText) {
  return {
    type: "unrecognizedCommand",
    commandText: String(commandText || "").trim(),
    body: "",
    prefixed: true,
  };
}

// The recognizer sometimes runs "switch to" into the next word. Spell out the
// forms it produces so the main process, which splits on "to ", sees them.
function canonicalSpokenTargetText(normalized) {
  return normalized
    .replace(/^switch totepad\b/, "switch to totepad")
    .replace(/ cogo$/, " relay")
    .replace(/\banti[\s-]+gravity\b/, "antigravity")
    .replace(/\b(?:v\s*s\s*code|visual studio code) antigravity$/, "antigravity");
}

function trimSpokenCommandBody(text) {
  return String(text || "")
    .replace(/[\s,.;:!?]+$/g, "")
    .trim();
}

function isSpokenCommandNoun(before, after = "") {
  if (
    SPOKEN_BODY_BEFORE_COMMAND.test(before.trimEnd()) &&
    SPOKEN_CONTROL_VERB_AFTER_COMMAND.test(after)
  ) {
    return false;
  }
  return SPOKEN_NOUN_BEFORE_COMMAND.test(before.trimEnd()) || SPOKEN_NOUN_AFTER_COMMAND.test(after);
}

function findSpokenCommandAtEnd(source, settings, hasLeadingRecipient) {
  let match = source.match(SPOKEN_PREFIXED_COMMAND_AT_END);
  if (match) {
    return isSpokenCommandNoun(match[1], match[2]) ? null : { match, prefixed: true };
  }

  match = source.match(SPOKEN_CUE_READBACK_COMMAND_AT_END);
  if (match) return { match, prefixed: "cue" };

  if (settings.spokenCommandPrefixRequired !== true && !hasLeadingRecipient) {
    match = source.match(SPOKEN_BARE_TARGET_COMMAND_AT_END);
    // An old wake phrase must not become a bare switch with "command" as its body.
    if (match && !/\bcommand[\s,.;:!?-]*$/i.test(match[1])) return { match, prefixed: false };
  }

  return null;
}

function classifySpokenCommand(commandText) {
  const normalized = normalizeSpokenCommandText(commandText);
  if (normalized === SPOKEN_CODEX_SWITCH_ALIAS) {
    return { type: "autoSubmit", commandText: "switch to codex" };
  }
  if (normalized === SPOKEN_CLAUDE_SWITCH_ALIAS) {
    return { type: "autoSubmit", commandText: "switch to claude code" };
  }
  if (new RegExp("^" + SPOKEN_ANSWER_QUESTION_COMMAND_PATTERN + "$", "i").test(normalized)) {
    return { type: "answerQuestion", commandText: "answer question" };
  }
  if (new RegExp("^" + SPOKEN_PAUSE_COMMAND_PATTERN + "$", "i").test(normalized)) {
    return { type: "pause" };
  }
  if (new RegExp("^" + SPOKEN_UNPAUSE_COMMAND_PATTERN + "$", "i").test(normalized)) {
    return { type: "unpause" };
  }
  if (new RegExp("^" + SPOKEN_AUDIO_PROFILE_COMMAND_PATTERN + "$", "i").test(normalized)) {
    return { type: "audioProfile", profile: /\baway\b/i.test(normalized) ? "away" : "home" };
  }
  if (new RegExp("^" + SPOKEN_CHANNEL_STATUS_COMMAND_PATTERN + "$", "i").test(normalized)) {
    return { type: "channelStatus" };
  }
  const scopedStop = normalized.match(
    new RegExp("^" + SPOKEN_SCOPED_STOP_READBACK_COMMAND_PATTERN + "$", "i")
  );
  if (scopedStop) {
    const channel = normalized.match(/\b(agent|discord|all)\b/i)[1].toLowerCase();
    return { type: "stopReadback", channel };
  }
  const scopedStart = normalized.match(
    new RegExp("^" + SPOKEN_SCOPED_START_READBACK_COMMAND_PATTERN + "$", "i")
  );
  if (scopedStart) {
    const channel = normalized.match(/\b(agent|discord|all)\b/i)[1].toLowerCase();
    return { type: "startReadback", channel };
  }
  if (new RegExp("^" + SPOKEN_STOP_READBACK_COMMAND_PATTERN + "$", "i").test(normalized)) {
    return { type: "stopReadback" };
  }
  if (new RegExp("^" + SPOKEN_START_READBACK_COMMAND_PATTERN + "$", "i").test(normalized)) {
    return { type: "startReadback" };
  }
  if (new RegExp("^" + SPOKEN_FINISH_COMMAND_PATTERN + "$", "i").test(normalized)) {
    return { type: "finish" };
  }
  if (normalized === "cogo" || normalized === "relay") {
    return { type: "autoSubmit", commandText: "switch to relay" };
  }
  if (new RegExp("^" + SPOKEN_OPEN_ANTIGRAVITY_PATTERN + "$", "i").test(normalized)) {
    const target = normalized.endsWith(" desktop") ? "antigravity desktop" : "antigravity";
    return { type: "autoSubmit", commandText: `switch to ${target}` };
  }
  if (
    new RegExp(
      "^(?:" + SPOKEN_OFF_COMMAND_PATTERN + "|" + SPOKEN_TARGET_COMMAND_PATTERN + ")$",
      "i"
    ).test(normalized)
  ) {
    return { type: "autoSubmit", commandText: canonicalSpokenTargetText(normalized) };
  }
  return null;
}

function identifyMissionCommand(text) {
  const command = text.toLowerCase().replace(/[.,:!?]/g, " ").replace(/\s+/g, " ").trim();
  const nav = {
    "clanker give me the short version": "short",
    "clanker short version": "short",
    "clanker go back two sentences": "back",
    "clanker go back 2 sentences": "back",
    "clanker skip the code": "skip-code",
    "clanker skip code": "skip-code",
    "clanker continue where you stopped": "continue",
    "clanker continue readback": "continue",
  };
  if (Object.hasOwn(nav, command)) return { type: "navigate", id: nav[command] };
  if (command === "clanker what did i miss" || command === "clanker catch me up")
    return { type: "brief", id: "" };
  if (command === "clanker open mission control" || command === "clanker open workshop")
    return { type: "open", id: command.endsWith("workshop") ? "Workshop" : "Overview" };
  const match = /^clanker (search workspace|run routine)(?: (.*))?$/.exec(command);
  if (match) return { type: match[1] === "run routine" ? "routine" : "search", id: match[2] || "" };
  return null;
}

function resolveSpokenTranscriptCommand(text, settings = {}) {
  const source = String(text || "").trim();
  if (!source) return null;

  // Only a complete help request opens the list. A streaming preview may still grow.
  const help = /^clanker(?:\s*[,.:;!?-]\s*|\s+)(show|hide|close)\s+commands[.!?]*$/i.exec(source);
  if (help) {
    return { type: "visualizerCommands", show: help[1].toLowerCase() === "show",
      commandText: source, body: "", prefixed: true };
  }

  const mission = identifyMissionCommand(source);
  if (mission) return { type: "mission", mission, commandText: source, body: "", prefixed: true };

  // Wait for the complete utterance so "clanker open task manager" cannot
  // navigate away while the speaker is still dictating.
  const dashboard = source.match(
    /^clanker(?:\s*[:;,.-]\s*|\s+)open\s+(tasks?|memory|brain|orchestrator)[.!?]*$/i
  );
  if (dashboard) {
    const name = dashboard[1].toLowerCase();
    const aliases = { task: "tasks", memory: "brain" };
    return {
      type: "openWorkspaceDashboard",
      id: aliases[name] || name,
      commandText: `open ${name}`,
      body: "",
      prefixed: true,
    };
  }

  const messageMatch = source.match(SPOKEN_MESSAGE_CONTACT_AT_START);
  if (messageMatch) {
    return {
      type: "autoSubmit",
      commandText: `message ${messageMatch[1].trim().toLowerCase()}`,
      body: trimSpokenCommandBody(messageMatch[2]),
      prefixed: true,
      contactMessage: true,
    };
  }

  const relayMatch = source.match(SPOKEN_RELAY_AT_START);
  const directContactMatch = source.match(SPOKEN_DIRECT_CONTACT_AT_START);
  const directContactIsNoun = directContactMatch && isSpokenCommandNoun("", directContactMatch[1]);
  const hasLeadingRecipient =
    !!relayMatch ||
    (directContactMatch &&
      !directContactIsNoun &&
      !SPOKEN_RESERVED_CONTROL_WORDS.has(directContactMatch[1].trim().toLowerCase()));

  const fragment = source.match(SPOKEN_COMMAND_FRAGMENT_AT_END);
  if (
    fragment &&
    !isSpokenCommandNoun(source.slice(0, fragment.index), fragment[1]) &&
    SPOKEN_INCOMPLETE_CONTROL_PATTERNS.some((pattern) =>
      pattern.test(normalizeSpokenCommandText(fragment[1]))
    )
  ) {
    return { type: "incompleteCommand", commandText: fragment[1].trim(), body: "", prefixed: true };
  }

  let resolved = findSpokenCommandAtEnd(source, settings, hasLeadingRecipient);
  if (!resolved) {
    const withoutTrailingCourtesy = source.replace(SPOKEN_TRAILING_COURTESY_PATTERN, "").trim();
    if (withoutTrailingCourtesy && withoutTrailingCourtesy !== source) {
      resolved = findSpokenCommandAtEnd(withoutTrailingCourtesy, settings, hasLeadingRecipient);
    }
  }
  if (!resolved) {
    const selectionMatch = source.match(SPOKEN_CONTACT_SELECTION_AT_END);
    const usedAsNoun =
      selectionMatch &&
      isSpokenCommandNoun(source.slice(0, selectionMatch.index), selectionMatch[1]);
    if (selectionMatch && !usedAsNoun) {
      if (SPOKEN_RESERVED_CONTROL_WORDS.has(selectionMatch[1].trim().toLowerCase())) {
        return unrecognizedSpokenCommand(selectionMatch[1]);
      }
      return {
        type: "autoSubmit",
        commandText: `message ${selectionMatch[1].trim().toLowerCase()}`,
        body: "",
        prefixed: true,
        contactMessage: true,
      };
    }
    if (relayMatch) {
      return {
        type: "autoSubmit",
        commandText: "switch to relay",
        body: trimSpokenCommandBody(relayMatch[1]),
        prefixed: true,
      };
    }
    if (!directContactMatch || directContactIsNoun) return null;
    if (SPOKEN_RESERVED_CONTROL_WORDS.has(directContactMatch[1].trim().toLowerCase())) {
      return unrecognizedSpokenCommand(
        `${directContactMatch[1]} ${trimSpokenCommandBody(directContactMatch[2])}`
      );
    }
    return {
      type: "autoSubmit",
      commandText: `message ${directContactMatch[1].trim().toLowerCase()}`,
      body: trimSpokenCommandBody(directContactMatch[2]),
      prefixed: true,
      contactMessage: true,
    };
  }

  const classification = classifySpokenCommand(resolved.match[2]);
  if (!classification) return null;

  return {
    ...classification,
    body: trimSpokenCommandBody(resolved.match[1]),
    commandText: classification.commandText || resolved.match[2],
    prefixed: resolved.prefixed,
  };
}

// Commands on this list are self-contained once the recognizer has matched
// the full phrase, so dictation can stop immediately instead of waiting for
// the hands-free silence timeout. A bare "clanker" prefix never reaches this
// function as a command, which leaves room for the rest of the spoken phrase.
function shouldStopForSpokenPreviewCommand(command, { handsFreePaused = false } = {}) {
  if (!command) return false;

  if (command.type === "pause") return !command.body;
  if (command.type === "unpause") return !command.body || handsFreePaused;
  // Neither a selection nor the first message word proves that the utterance
  // is finished. Wait for the existing silence timer or physical commit so
  // `clanker dax are you free tonight` is not cut off after "are".
  if (command.type === "autoSubmit" && command.contactMessage) return false;
  // A preview can still grow into "VS Code Antigravity" or "Antigravity desktop".
  if (
    command.type === "autoSubmit" &&
    /\b(?:antigravity|v|v\s*s(?:\s*code)?|visual(?: studio(?: code)?)?)$/.test(command.commandText)
  ) return false;

  return [
    "autoSubmit",
    "finish",
    "audioProfile",
    "channelStatus",
    "answerQuestion",
    "stopReadback",
    "startReadback",
  ].includes(command.type);
}

export {
  classifySpokenCommand,
  resolveSpokenTranscriptCommand,
  shouldStopForSpokenPreviewCommand,
  trimSpokenCommandBody,
};
