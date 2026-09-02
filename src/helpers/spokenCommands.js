// Spoken-command parser for the hands-free dictation loop.
// Kept Electron-free so the alias/target patterns can be unit-tested.

const SPOKEN_VSCODE_PATTERN =
  "(?:v\\s*s\\s*code|vs\\s*code|visual\\s+studio\\s+code|vscode|code)";
const SPOKEN_CLAUDE_WORD_PATTERN =
  "(?:claude|claud|cloud|clawed|clod|clode|clock|c\\s+clock)";
const SPOKEN_CLAUDE_CODE_PATTERN =
  "(?:" +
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
// single-word alias "visual". The trailing alias is how `command switch to
// Manny` reaches the approved-contacts handler.
const SPOKEN_CONTACT_ALIAS_PATTERN = "[a-z][a-z0-9'-]{0,31}";
const SPOKEN_TARGET_PATTERN =
  "(?:" +
  SPOKEN_CLAUDE_CODE_PATTERN +
  "|codex(?:\\s+terminal)?|" +
  SPOKEN_VSCODE_PATTERN +
  "(?:\\s+terminal)?|" +
  // "curser" is how dictation usually renders Cursor; the optional suffix
  // lets "switch to cursor agent/chat/composer" land on the same target.
  "(?:cursors?|curser)(?:\\s+(?:agent|chat|composer|ai))?" +
  "|hermes|windsurf|discord|teams|notepad|chrome|edge|browser|" +
  SPOKEN_CONTACT_ALIAS_PATTERN +
  ")";
const SPOKEN_TARGET_COMMAND_PATTERN =
  "(?:switch(?:\\s+target)?\\s+to|set(?:\\s+auto\\s*send|\\s+autosend)?(?:\\s+target)?\\s+to|auto\\s*send\\s+to|autosend\\s+to|send\\s+to|sent\\s+to|send|sent)\\s+(?:the\\s+)?" +
  SPOKEN_TARGET_PATTERN;
const SPOKEN_OFF_COMMAND_PATTERN =
  "(?:(?:auto\\s*send|autosend|auto\\s*submit|autosubmit)(?:\\s+(?:off|disabled?|false))?|stop\\s+auto\\s*send|disable\\s+auto\\s*send|turn\\s+off\\s+auto\\s*send|switch\\s+target\\s+off|clear\\s+target)";
const SPOKEN_PAUSE_COMMAND_PATTERN =
  "(?:pause|pause\\s+dictation|stop\\s+taking\\s+dictation|mute\\s+dictation)";
const SPOKEN_UNPAUSE_COMMAND_PATTERN =
  "(?:unpause|resume|resume\\s+dictation|continue\\s+dictation|start\\s+taking\\s+dictation)";
const SPOKEN_AUDIO_PROFILE_COMMAND_PATTERN =
  "(?:(?:switch|set)\\s+(?:to\\s+)?(?:the\\s+)?(?:home|away)(?:\\s+(?:audio|setup|profile|mode))?|" +
  "(?:home|away)\\s+(?:audio|setup|profile|mode))";
// "where am I" / "what channel" — spoken status of the auto-send target.
// Requires the command prefix so ordinary dictation of those words is kept.
const SPOKEN_CHANNEL_STATUS_COMMAND_PATTERN =
  "(?:where(?:\\s+am\\s+i(?:\\s+sending)?)?|" +
  "what(?:'?s|s)?(?:\\s+my)?\\s+channel(?:\\s+am\\s+i(?:\\s+in)?)?|" +
  "which\\s+channel(?:\\s+am\\s+i(?:\\s+in)?)?|" +
  "who\\s+am\\s+i\\s+(?:talking\\s+to|chatting\\s+with)|" +
  "current\\s+(?:target|channel)|" +
  "(?:channel\\s+)?status)";
const SPOKEN_STOP_READBACK_COMMAND_PATTERN =
  "(?:(?:stop|disable|turn\\s+off)\\s+(?:response\\s+)?read\\s*back|" +
  "(?:stop|disable|turn\\s+off)\\s+reading\\s+(?:back|responses?)|" +
  "(?:stop|disable|turn\\s+off)\\s+talking)";
const SPOKEN_START_READBACK_COMMAND_PATTERN =
  "(?:(?:start|enable|turn\\s+on|resume)\\s+(?:response\\s+)?read\\s*back|" +
  "(?:start|enable|turn\\s+on|resume)\\s+reading\\s+(?:back|responses?)|" +
  "(?:start|enable|turn\\s+on|resume)\\s+talking)";
const SPOKEN_READBACK_COMMAND_PATTERN =
  "(?:" + SPOKEN_STOP_READBACK_COMMAND_PATTERN + "|" + SPOKEN_START_READBACK_COMMAND_PATTERN + ")";
const SPOKEN_FINISH_COMMAND_PATTERN =
  "(?:(?:send|sent|sense|sentence|commands?)\\s+(?:and\\s+)?(?:now|it)|(?:i'?m\\s+)?done|finish)";
const SPOKEN_ANY_COMMAND_PATTERN =
  "(?:" +
  SPOKEN_PAUSE_COMMAND_PATTERN +
  "|" +
  SPOKEN_UNPAUSE_COMMAND_PATTERN +
  "|" +
  SPOKEN_AUDIO_PROFILE_COMMAND_PATTERN +
  "|" +
  SPOKEN_CHANNEL_STATUS_COMMAND_PATTERN +
  "|" +
  SPOKEN_READBACK_COMMAND_PATTERN +
  "|" +
  SPOKEN_FINISH_COMMAND_PATTERN +
  "|" +
  SPOKEN_OFF_COMMAND_PATTERN +
  "|" +
  SPOKEN_TARGET_COMMAND_PATTERN +
  ")";
const SPOKEN_PREFIXED_COMMAND_AT_END = new RegExp(
  "^([\\s\\S]*?)(?:^|[\\s,.;:!?])command(?:\\s*[:;,.-]\\s*|\\s+)(" +
    SPOKEN_ANY_COMMAND_PATTERN +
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
    SPOKEN_TARGET_COMMAND_PATTERN +
    ")\\s*[.!?]*$",
  "i"
);
// Prefix-anchored: the recipient is named before any optional body.
// Single-word aliases only — multi-word names are not disambiguated from
// the start of the message body.
const SPOKEN_MESSAGE_CONTACT_AT_START = new RegExp(
  "^\\s*command(?:\\s*[:;,.-]\\s*|\\s+)message\\s+(" +
    SPOKEN_CONTACT_ALIAS_PATTERN +
    ")(?:[\\s,.;:!?]+([\\s\\S]+))?$",
  "i"
);

function normalizeSpokenCommandText(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/g, "")
    .replace(/[,.]+/g, " ")
    .replace(/\s+/g, " ");
}

function trimSpokenCommandBody(text) {
  return String(text || "")
    .replace(/[\s,.;:!?]+$/g, "")
    .trim();
}

function classifySpokenCommand(commandText) {
  const normalized = normalizeSpokenCommandText(commandText);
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
  if (new RegExp("^" + SPOKEN_STOP_READBACK_COMMAND_PATTERN + "$", "i").test(normalized)) {
    return { type: "stopReadback" };
  }
  if (new RegExp("^" + SPOKEN_START_READBACK_COMMAND_PATTERN + "$", "i").test(normalized)) {
    return { type: "startReadback" };
  }
  if (new RegExp("^" + SPOKEN_FINISH_COMMAND_PATTERN + "$", "i").test(normalized)) {
    return { type: "finish" };
  }
  if (
    new RegExp(
      "^(?:" + SPOKEN_OFF_COMMAND_PATTERN + "|" + SPOKEN_TARGET_COMMAND_PATTERN + ")$",
      "i"
    ).test(normalized)
  ) {
    return { type: "autoSubmit", commandText: normalized };
  }
  return null;
}

function resolveSpokenTranscriptCommand(text, settings = {}) {
  const source = String(text || "").trim();
  if (!source) return null;

  const messageMatch = source.match(SPOKEN_MESSAGE_CONTACT_AT_START);
  if (messageMatch) {
    return {
      type: "autoSubmit",
      commandText: `message ${messageMatch[1].trim().toLowerCase()}`,
      body: trimSpokenCommandBody(messageMatch[2]),
      prefixed: true,
    };
  }

  let match = source.match(SPOKEN_PREFIXED_COMMAND_AT_END);
  let prefixed = true;
  let cuePrefixed = false;
  if (!match) {
    match = source.match(SPOKEN_CUE_READBACK_COMMAND_AT_END);
    cuePrefixed = !!match;
  }
  if (!match && settings.spokenCommandPrefixRequired !== true) {
    match = source.match(SPOKEN_BARE_TARGET_COMMAND_AT_END);
    prefixed = false;
  }
  if (!match) return null;

  const classification = classifySpokenCommand(match[2]);
  if (!classification) return null;

  return {
    ...classification,
    body: trimSpokenCommandBody(match[1]),
    commandText: classification.commandText || match[2],
    prefixed: cuePrefixed ? "cue" : prefixed,
  };
}

export { classifySpokenCommand, resolveSpokenTranscriptCommand, trimSpokenCommandBody };
