const { toSpokenText } = require("./speechTextSanitizer");
const { shouldSpeakCodexMessage } = require("./codexReadbackFilter");
const { fullAwayReadback } = require("./awayReadback");

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

// Screen out technical material BEFORE speech cleanup, which unwraps code and
// shortens paths. Otherwise their contents can look like ordinary sentences.
const TECH_MARK =
  /[`{}[\]<>=$#|\\/_@~^*]|::|->|\w\.\w|\b[a-z]+[A-Z]\w*|\b[A-Z]{3,}\b|\d{3,}|\d+(?:%|ms\b)/;
const TECH_WORD =
  /\b(?:skills?|tools?|commands?|npm|pnpm|yarn|git|commits?|repo(?:s|sitory)?|scripts?|logs?|stack ?trace|debug\w*|compil\w*|lint\w*|functions?|variables?|api|json|yaml|regex|terminal|shell|cli|stdout|stderr|exit code|unit tests?|test suite|tests|test cases?|endpoints?|callbacks?|dependencies|orchestrat\w*|subagents?|tokens?|quota|diff|patch|file paths?|node_modules|powershell)\b/i;
const ROUTINE =
  /^(?:(?:now|first|next|then|ok(?:ay)?),?\s+)?(?:(?:i['’]ll|i will|i['’]m going to|let me|let['’]s)\s+(?:\w+\s+)?(?:use|check|look|run|read|open|search|inspect|review|start|try|continue|verify|explore|scan|examine|investigate|dig)|(?:(?:i['’]m|i am|still)\s+)?(?:working|running|checking|looking|reading|searching|opening|inspecting|verifying|loading|scanning|analy[sz]ing|investigating|examining)|just a moment|one moment|hang on|almost there)\b/i;
const SIGNAL =
  /\b(?:found|cause[ds]?|because|fixed|resolved|saved|ready|done|completed?|finished|works?|working|blocked|stuck|can(?:['’]?t|not)?|couldn['’]t|unable|failed|passed|missing|need(?:s|ed)?|decided|chose|will|next|is|are|was|were|has|have|instead|changed|restored|added|removed|updated|confirmed|sounds?|looks?|again|now)\b|['’](?:ve|ll|s)\b/i;

function publicProse(text, complete = false) {
  const lines = [];
  let fence = "";
  let commandOutput = false;
  for (const line of text.split(/\r?\n/)) {
    const marker = line.trimStart().match(/^(`{3,}|~{3,})/)?.[0];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
    } else if (marker) {
      fence = marker;
    } else if (/^\s*(?:[<{[]|::)/.test(line)) {
      break;
    } else if (complete) {
      // Keep sentence order and list items. Commands, their output and
      // structural records must never turn into prose during cleanup.
      if (!line.trim()) {
        commandOutput = false;
        continue;
      }
      if (/^\s*(?:\$ |>>> |PS [^>]*>|[A-Z]:\\[^>]*>)/i.test(line)) commandOutput = true;
      if (commandOutput || /^(?: {4}|\t)/.test(line)) continue;
      if (/<\/?[a-z][\w-]*[ >]|^\s*(?:tool|control|function)[ _-]?(?:call|result|record|output)\s*[:=]/i.test(line))
        break;
      if (/^\s*(?:at \S+ \(|(?:npm|git|pnpm|yarn|powershell|node)\s|[A-Z]:\\|[|])/i.test(line))
        continue;
      lines.push(line);
    } else if (!/^(?: {4}|\t)/.test(line)) {
      lines.push(line);
    }
  }
  return lines.join("\n");
}

// Away reads the full public message in one turn. At Home select a single
// complete thought. Both paths exclude machine output before speech cleanup.
function spokenUpdate(text, opening = false, complete = fullAwayReadback()) {
  if (typeof text !== "string" || text.length > 4000 || !shouldSpeakCodexMessage(text)) return "";
  if (complete) return toSpokenText(publicProse(text, true));
  let fallback = "";
  for (const { segment } of sentences.segment(publicProse(text))) {
    const line = segment.trim().replace(/\*\*([^*]+)\*\*/g, "$1");
    if (
      !line ||
      line.length > (opening ? 300 : 200) ||
      line.split(/\s+/).length > (opening ? 55 : 36) ||
      /^(?:[-+>•]|\d+[.)]\s)/.test(line) ||
      TECH_MARK.test(line) ||
      TECH_WORD.test(line)
    )
      continue;
    const spoken = toSpokenText(line).replace(/\s+/g, " ").trim();
    if (!spoken) continue;
    if (opening) return spoken;
    if (ROUTINE.test(spoken) || !SIGNAL.test(spoken) || !/[.!]["'’”]?$/.test(spoken)) continue;
    // Prefer the actual finding over a generic lead-in.
    if (/^I(?:['’]ve)? found (?:it|the (?:cause|issue|problem|reason))[.!]$/i.test(spoken)) {
      fallback = spoken;
      continue;
    }
    return spoken;
  }
  return fallback;
}

module.exports = { spokenUpdate };
