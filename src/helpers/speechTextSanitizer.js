// Turns an agent's written answer (Claude Code / Codex / Discord readback)
// into something that sounds like a person talking through a headset.
//
// Windows SAPI reads source text literally: backticks become "grave", markdown
// emphasis becomes "asterisk asterisk", paths become noisy, and leaked escape
// text can be spoken as words like "gamma" or "yen". None of that carries
// meaning out loud, so it is removed before the text reaches TTS.
//
// Guiding rule from the grill doc (idea-backlog item 7): drop punctuation
// chatter and markdown clutter, keep the words. Short confirmations like
// "Docked." must survive untouched - they are how the user knows the answer
// landed.
// CSI and OSC escape sequences from terminal-flavored output.
const ANSI_PATTERN = new RegExp(
  "\\u001B\\[[0-9;?]*[ -/]*[@-~]" + "|" + "\\u001B\\][\\s\\S]*?(?:\\u0007|\\u001B\\\\)",
  "g"
);

// PowerShell (backtick r backtick n) and JS escapes that survived as literal
// text. Built with new RegExp below so the escape sequence never appears
// literally in this file - written literally, an editing tool expands it to a
// real CR+LF and breaks the regex.
//
// Only the *paired* forms are matched unconditionally. A lone `n would also
// match the start of inline code like `npm test`, eating the "n" and leaving
// the reader saying "pm test" - so the single-character forms are handled by
// LONE_ESCAPES below, and only for text that has no real line breaks at all
// (a flattened blob is where a leaked escape actually shows up; text that
// already has newlines is far more likely to contain a genuine path).
const PAIRED_NEWLINE_ESCAPES = new RegExp("`r`n|\\\\r\\\\n", "g");
const LONE_ESCAPES = /\\[nr]/g;
const LITERAL_TAB_ESCAPES = /\\t/g;
const CONTROL_CHARS = new RegExp("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]", "g");

const FENCED_CODE = /(^|\n)[ \t]*(```|~~~)[^\n]*\n?[\s\S]*?(?:\n[ \t]*\2[^\n]*|$)/g;

// Progress/metadata lines that repeat on every finding and add nothing aloud.
// risk/security/safety + level + value: drop the rest of the line.
// Other labels: drop only a separator, a recognised value, and closing punctuation.
const NOISE_LINE =
  /^\s*(?:(?:risk|security|safety)[\s_]+level\s*(?::|=|-)?\s*(?:low|medium|high|critical|none|ok|okay|\d+(?:\.\d+)?(?:\/\d+)?%?)\b|(?:risk|security|safety|severity|confidence|impact|category|verdict|status|priority|effort)\s*(?::|=|-)\s*(?:low|medium|high|critical|none|ok|okay|\d+(?:\.\d+)?(?:\/\d+)?%?)\s*[.!?]*\s*$)/i;

const EMOJI =
  /[\u{1F000}-\u{1FAFF}\u{2190}-\u{21FF}\u{2300}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu;

// A path only reads well as its last segment: "src/helpers/clipboard.js"
// should be "clipboard.js", not eleven spoken letters and two "slash"es.
const PATH_LIKE =
  /(?<![\w`])(?:~|\.{1,2}|[A-Za-z]:|[\w@.-]+)?(?:[\\/][\w@.-]+){1,}[\\/]?(?![\w`])/g;

const PUNCTUATION_ONLY = /^[\s\p{P}\p{S}]*$/u;
const SPOKEN_PUNCTUATION_WORD =
  "(?:gamma|yen|colon|period|dot|full stop|exclamation(?: point)?|question mark)";
const SPOKEN_PUNCTUATION_RUN = new RegExp(
  `(^|[\\s,.;:!?()[\\]{}])(?:(?:gamma|yen)\\s+${SPOKEN_PUNCTUATION_WORD}|(?:colon|period|dot|full stop|exclamation(?: point)?|question mark)\\s+${SPOKEN_PUNCTUATION_WORD})(?:\\s+${SPOKEN_PUNCTUATION_WORD})*(?=\\s|$|[,.!?;:])`,
  "gi"
);
const SPOKEN_PUNCTUATION_ARTIFACT =
  /(^|[\s,.;:!?()[\]{}])(?:gamma|yen|colon|period|dot|full stop|exclamation(?: point)?|question mark)(?=\s*(?:[-\u2013\u2014_=*~#\u00a5\uffe5]|$|[,.!?;:]))/gi;
const SPOKEN_PUNCTUATION_ONLY =
  /^(?:\s*(?:gamma|yen|colon|period|dot|full stop|exclamation(?: point)?|question mark)\s*)+$/i;

function stripFencedCode(text) {
  // Unwrap fenced blocks so their useful text still goes through the same
  // speech cleanup as everything else. The spoken path should keep the words,
  // not the markdown container.
  return text.replace(FENCED_CODE, (block, prefix = "") => {
    const body = block.slice(prefix.length);
    const lines = body.split(/\r?\n/);
    if (/^[ \t]*(```|~~~)/.test(lines[0] || "")) lines.shift();
    if (/^[ \t]*(```|~~~)/.test(lines[lines.length - 1] || "")) lines.pop();
    return prefix + lines.join("\n");
  });
}

function shortenPaths(text) {
  return text.replace(PATH_LIKE, (match) => {
    if (!/[\\/]/.test(match)) return match;
    // Leave prose fractions and idioms ("and/or", "24/7") alone.
    if (/^\d+\/\d+$/.test(match)) return match;
    const segments = match.split(/[\\/]/).filter(Boolean);
    if (segments.length < 2) return match;

    // A single slash is far more often prose than a path, so require some
    // other evidence: a deeper tree, a file extension, or a root-ish prefix.
    const slashCount = (match.match(/[\\/]/g) || []).length;
    const hasExtension = /\.[A-Za-z0-9]{1,6}$/.test(segments[segments.length - 1]);
    const hasRootPrefix = /^(~|\.{1,2}|[A-Za-z]:)$/.test(segments[0]);
    if (slashCount < 2 && !hasExtension && !hasRootPrefix) return match;

    // Trailing-slash directory reference: name the directory, not the tree.
    return segments[segments.length - 1] || match;
  });
}

function stripMarkdown(line) {
  return (
    line
      // Images and links: keep the label, drop the destination.
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<https?:\/\/[^>]*>/gi, "link")
      .replace(/\bhttps?:\/\/\S+/gi, "link")
      .replace(/`+([^`]*)`+/g, "$1")
      .replace(/^\s{0,3}#{1,6}\s+/, "")
      .replace(/^\s{0,3}>\s?/, "")
      .replace(/^\s*[-*+•·]\s+\[[ xX]\]\s*/, "")
      .replace(/^\s*[-*+•·]\s+/, "")
      .replace(/^\s*(\d+)[.)]\s+/, "$1. ")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/(^|\s)\*([^*\s][^*]*)\*(?=\s|$|[\p{P}])/gu, "$1$2")
      .replace(/(^|\s)_([^_\s][^_]*)_(?=\s|$|[\p{P}])/gu, "$1$2")
      .replace(/~~([^~]+)~~/g, "$1")
  );
}

function isTableSeparator(line) {
  return /^\s*\|?[\s:|-]*-{2,}[\s:|-]*\|?\s*$/.test(line) && line.includes("-");
}

function isHorizontalRule(line) {
  return /^([-*_=])\1{2,}$/.test(line.replace(/\s+/g, ""));
}

function cleanLine(rawLine) {
  let line = rawLine;
  if (isTableSeparator(line) || isHorizontalRule(line)) return "";
  if (NOISE_LINE.test(line)) return "";
  if (SPOKEN_PUNCTUATION_ONLY.test(line)) return "";

  if (line.includes("|")) {
    // Table row: the outer pipes are borders, the inner ones are separators.
    line = line
      .replace(/^\s*\|/, "")
      .replace(/\|\s*$/, "")
      .replace(/\s*\|\s*/g, ", ");
  }
  line = stripMarkdown(line);
  if (NOISE_LINE.test(line)) return "";
  line = shortenPaths(line);
  line = line.replace(EMOJI, " ");
  line = line.replace(/[“”"]/g, "");
  line = line.replace(/(^|\W)'([^']*)'(\W|$)/g, "$1$2$3");
  const andOrToken = "__OPENWHISPR_AND_OR__";
  line = line.replace(/\band\/or\b/gi, andOrToken);
  line = line.replace(/(?<=\p{L})\s*[\/]\s*(?=\p{L})/gu, " or ");
  line = line.replace(new RegExp(andOrToken, "g"), "and/or");
  // Leftover punctuation runs: "---", "===", "***", "___".
  line = line.replace(/([-\u2013\u2014_=*~#\u00a5\uffe5])\1{2,}/g, " ");
  // Some readback paths turn punctuation into literal words. Drop those words
  // only when they sit where punctuation chatter normally appears.
  line = line.replace(SPOKEN_PUNCTUATION_RUN, "$1");
  line = line.replace(SPOKEN_PUNCTUATION_ARTIFACT, "$1");
  // snake_case is words to a reader and "underscore" to a synthesizer, so
  // separate rather than delete - deleting mashes "manny_the_dev" into
  // "mannythedev", which is worse aloud than either.
  line = line.replace(/(?<=\w)_(?=\w)/g, " ");
  // Leading dashes on CLI flags ("--force", "-v") are read as "dash dash".
  line = line.replace(/(^|\s)--?(?=[A-Za-z])/g, "$1");
  line = line.replace(/(^|\s)--(?=\s|$)/g, "$1");
  // Stray emphasis/code marks that had no partner to close them.
  line = line.replace(/[`*_~]/g, "");
  // Em/en dashes and yen/backslash-looking mojibake are pauses or noise out loud.
  line = line.replace(/\s*[\u2013\u2014\u00a5\uffe5]\s*/g, ", ");
  line = line.replace(/\s+-\s+/g, ", ");
  line = line.replace(/(?<=\p{L})-(?=\p{L})/gu, " ");
  line = line.replace(/^[\s,.;:!?]+/, "");
  line = line.replace(/\s+/g, " ").trim();

  if (PUNCTUATION_ONLY.test(line)) return "";
  return line;
}
function joinLines(lines) {
  let out = "";
  for (const line of lines) {
    if (!out) {
      out = line;
      continue;
    }
    // A line that already ends a sentence just needs a space; anything else
    // gets a full stop so TTS pauses instead of running paragraphs together.
    out += /[.!?:,]$/.test(out) ? " " : ". ";
    out += line;
  }
  return out;
}

// Internal source trailers are metadata, not spoken answer content.
const MEMORY_CITATION =
  /(?:^|\n)[ \t]*<oai-mem-citation>[ \t]*(?:\r?\n|$)[\s\S]*?(?:<\/oai-mem-citation\s*>|$)/gi;

function toSpokenText(text) {
  let working = String(text ?? "");
  if (!working.trim()) return "";

  working = working.replace(ANSI_PATTERN, " ");
  working = working.replace(PAIRED_NEWLINE_ESCAPES, "\n");
  if (!/\r|\n/.test(working)) working = working.replace(LONE_ESCAPES, "\n");
  working = working.replace(LITERAL_TAB_ESCAPES, " ");
  working = working.replace(CONTROL_CHARS, " ");
  working = working.replace(MEMORY_CITATION, "\n");
  working = stripFencedCode(working);

  const lines = [];
  let lastLine = "";
  for (const rawLine of working.split(/\r?\n/)) {
    const line = cleanLine(rawLine);
    if (!line) continue;
    // Repeated boilerplate ("Code block." between every snippet) reads as a
    // stutter; one is enough to convey what was skipped.
    if (line === lastLine) continue;
    lines.push(line);
    lastLine = line;
  }

  return joinLines(lines)
    .replace(/\s*\.\s*(?=[.,])/g, "")
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/,\s*,+/g, ",")
    .replace(/\s+/g, " ")
    .replace(/[,;:\s]+$/, "")
    .trim();
}

// Chat handles are the densest source of spoken punctuation in a readback:
// "@big_rig-manny#1234" is nine spoken symbols and one actual name. This says
// the name the way a person would.
function humanizeHandle(handle) {
  const cleaned = String(handle ?? "")
    .trim()
    .replace(/^@+/, "")
    // Discord's legacy discriminator carries no meaning out loud.
    .replace(/#\d{2,6}\b/g, "")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || String(handle ?? "").trim();
}

module.exports = { toSpokenText, humanizeHandle };
