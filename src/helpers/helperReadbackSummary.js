const { toSpokenText } = require("./speechTextSanitizer");

const MAX_HELPER_SUMMARY_CHARS = 450;
const MAX_HELPER_SUMMARY_WORDS = 60;
const MAX_INPUT_CHARS = 12000;
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

function sanitizeHelperName(value) {
  if (typeof value !== "string" || /[\\/<>{}@:]|https?/i.test(value)) return "Helper";
  const name = value
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}\p{N} '-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim();
  return /[\p{L}\p{N}]/u.test(name) ? name : "Helper";
}

const AGENT_TYPE_NAMES = { "general-purpose": "General", explore: "Explore", plan: "Plan" };
const MAX_DESCRIPTION_NAME_CHARS = 48;
// Readback can reach a call or shared speakers, so a description naming a path,
// link, address or file is never spoken; the agent type is used instead.
const UNSPOKEN_DESCRIPTION = /[\\/<>{}@:]|https?|www\.|\b[\w-]+\.[a-z\d]{1,5}\b/i;

// Claude Code subagents and dispatched workers have no nickname. Name them by
// their task description, then by agent type.
function helperSpeakerName({ description, agentType } = {}) {
  if (typeof description === "string" && !UNSPOKEN_DESCRIPTION.test(description)) {
    const words = description.replace(/_+/g, " ").trim().split(/\s+/).slice(0, 6);
    while (words.length > 1 && words.join(" ").length > MAX_DESCRIPTION_NAME_CHARS) words.pop();
    const name = sanitizeHelperName(words.join(" ").slice(0, MAX_DESCRIPTION_NAME_CHARS));
    if (name !== "Helper") return name;
  }
  if (typeof agentType === "string" && agentType.trim()) {
    const known = AGENT_TYPE_NAMES[agentType.trim().toLowerCase()];
    const name = sanitizeHelperName(known || agentType.replace(/[-_]+/g, " "));
    if (name !== "Helper") return name;
  }
  return "Helper";
}

function proseParagraphs(text) {
  const raw = (typeof text === "string" ? text : "")
    .slice(0, MAX_INPUT_CHARS)
    .replace(/<oai-mem-citation>[\s\S]*?(?:<\/oai-mem-citation>|$)/gi, "\n");
  const lines = raw.split(/\r?\n/);
  const paragraphs = [];
  let paragraph = [];
  let fence = null;
  const json = { depth: 0, quoted: false, escaped: false };
  const flush = () => {
    if (paragraph.length) paragraphs.push(toSpokenText(paragraph.join(" ")));
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index].trim();
    const marker = line.match(/^(`{3,}|~{3,})/);
    if (marker) {
      flush();
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    const beginsMarkdownLink = /^\[[^\]]+\]\(/.test(line);
    const beginsJson =
      /^[{}\]]/.test(line) ||
      (line.startsWith("[") && !beginsMarkdownLink) ||
      /^"(?:[^"\\]|\\.)*"\s*:/.test(line);
    if (json.depth > 0 || beginsJson) {
      flush();
      for (const char of line) {
        if (json.quoted) {
          if (json.escaped) json.escaped = false;
          else if (char === "\\") json.escaped = true;
          else if (char === '"') json.quoted = false;
        } else if (char === '"') json.quoted = true;
        else if (char === "{" || char === "[") json.depth++;
        else if (char === "}" || char === "]") json.depth = Math.max(0, json.depth - 1);
      }
      if (!json.depth) {
        json.quoted = false;
        json.escaped = false;
      }
      continue;
    }
    if (
      !line ||
      /^#{1,6}(?:\s|$)|^[<|]|^[-=_*]{3,}$/.test(line) ||
      /^\s*(?:={3,}|-{3,})\s*$/.test(lines[index + 1] || "") ||
      /^(?:(?:const|let|var|function|class|import|export|return)\b|console\.|print\(|def\s)/.test(
        line
      )
    ) {
      flush();
      continue;
    }
    const bullet = /^(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/;
    if (bullet.test(line)) {
      flush();
      line = line.replace(bullet, "");
    }
    paragraph.push(line);
  }
  flush();
  return paragraphs;
}

// This is a short extract from the written final, not model summarization.
// Keep whole sentences and their negations; never shorten a sentence to fit.
function summarizeHelperReply(text, nickname) {
  const name = sanitizeHelperName(nickname);
  const prefix = name === "Helper" ? "Helper update." : `Helper ${name}.`;
  const fallback = `${prefix} The written reply has the details.`;
  const chosen = [];
  for (const paragraph of proseParagraphs(text)) {
    // The shared cleaner still discards metadata such as "Risk: high." Do not
    // skip an emptied paragraph and select a later success claim in its place.
    if (!paragraph) return fallback;
    for (const part of sentences.segment(paragraph)) {
      const sentence = part.segment.trim();
      if (!/[.!?][)'\u2019\u201d]*$/.test(sentence) || !/\p{L}/u.test(sentence)) continue;
      if (
        /^(?:ok(?:ay)?|sure|thanks|thank you|hello|hi|here (?:is|comes) (?:my|the) report)[.!?]$/i.test(
          sentence
        )
      )
        continue;
      const candidate = `${prefix} ${[...chosen, sentence].join(" ")}`;
      if (
        candidate.length > MAX_HELPER_SUMMARY_CHARS ||
        candidate.split(/\s+/).length > MAX_HELPER_SUMMARY_WORDS
      ) {
        return chosen.length ? `${prefix} ${chosen.join(" ")}` : fallback;
      }
      chosen.push(sentence);
      if (chosen.length === 2) return candidate;
    }
  }
  return chosen.length ? `${prefix} ${chosen.join(" ")}` : fallback;
}

module.exports = {
  helperSpeakerName,
  sanitizeHelperName,
  summarizeHelperReply,
  MAX_HELPER_SUMMARY_CHARS,
  MAX_HELPER_SUMMARY_WORDS,
};
