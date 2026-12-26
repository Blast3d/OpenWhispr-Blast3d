import { voiceCommandSections } from "./voiceCommandCatalog.js";

// Only fixed, public phrases can be spoken back. Never include contacts,
// example message bodies, search terms or routine names in a retry hint.
const normalize = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// Optimal string alignment distance counts a swapped adjacent pair as one edit.
// Two previous rows are enough, including for the transposition case.
function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let older = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let row = [];
  for (let i = 1; i <= a.length; i++) {
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], older[j - 2] + 1);
      }
    }
    [older, prev, row] = [prev, row, older];
  }
  return prev[b.length];
}

const candidates = [];
const wordMistakes = new Map();
function remember(words, phrase) {
  const key = words.join(" ");
  if (wordMistakes.has(key) && wordMistakes.get(key) !== phrase) phrase = null;
  wordMistakes.set(key, phrase);
}

for (const [, , rows] of voiceCommandSections(null)) {
  for (const [example, , stem] of rows) {
    const phrase = stem ?? example.replace(/^Clanker,? /, "").replace(/\?$/, "");
    const normalized = normalize(phrase);
    const words = normalized.split(" ");
    candidates.push({ phrase, normalized, compact: words.join(""), stem, wordCount: words.length });
    if (stem) continue;
    // Missing and reversed words can leave what looks like a name and
    // message, e.g. "Clanker to Chrome" or "Clanker audio home".
    remember(["uh", ...words], phrase);
    for (let i = 0; i < words.length; i++) {
      if (words.length > 1) remember(words.toSpliced(i, 1), phrase);
      if (words[i] === "the") remember(words.toSpliced(i, 1, "a"), phrase);
      remember(words.toSpliced(i, 0, words[i]), phrase);
      if (i + 1 < words.length) remember(words.toSpliced(i, 2, words[i + 1], words[i]), phrase);
    }
  }
}

// Hints are only for a rejected control. They are never fed back to the parser.
export function matchCommandMistake(heard) {
  if (!heard || heard.length > 64) return null;
  const spoken = normalize(heard);
  // A tie still blocks accidental contact selection but gives no specific hint.
  if (wordMistakes.has(spoken)) return { suggestion: wordMistakes.get(spoken) };
  const compact = spoken.replaceAll(" ", "");
  if (compact.length < 3) return null;
  let best = null;
  let template = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    if (spoken === candidate.normalized) return null;
    // Compare just the fixed verb for a template, never include the payload
    // in a hint. The normal parser has already handled exact commands.
    if (candidate.stem && spoken.startsWith(candidate.normalized + " ")) continue;
    if (candidate.stem && compact.length > candidate.compact.length) {
      const prefix = spoken.split(" ").slice(0, candidate.wordCount).join("");
      if (compact.startsWith(candidate.compact) || distance(prefix, candidate.compact, 1) <= 1)
        template = { suggestion: candidate.phrase };
    }
    const limit = candidate.compact.length < 8 ? 1 : 2;
    const edits = distance(compact, candidate.compact, limit);
    if (edits > limit || edits > bestDistance) continue;
    best = edits === bestDistance ? null : candidate.phrase;
    bestDistance = edits;
  }
  return Number.isFinite(bestDistance) ? { suggestion: best } : template;
}
