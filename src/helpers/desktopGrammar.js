// Speech selects an action and a label. It never supplies keyboard events,
// UI Automation IDs, executable names or screen coordinates.
const MAX_STEPS = 4;
const unsafeChars = /[\p{C}\u2028\u2029]/u;
const connector = /(?:\s*,\s*|\s*\.+\s+|\s+)(?:and\s+)?then(?:\s*,\s*|\s+)/i;
const correction =
  /\b(?:don['’]?t|didn['’]?t|won['’]?t|can['’]?t|cannot|shouldn['’]?t|wouldn['’]?t|never\s*mind|never|not|no|nope|nah|actually|instead|sorry|oops|whoops|wait|hold on|hang on|scratch that|forget (?:it|that)|cancel|ignore|disregard|abort|undo that|i mean|meant|make that|change that|uh|um|er|erm)\b/i;
const embeddedAction =
  /(?:[,!?.]|\band\b)\s*(?:please\s+)?(?:click|press|focus|point\s+to|scroll|type|show|hide|stop)\b/i;
const blockedWords = new Set(
  (
    "send resend delete publish republish unpublish purchase submit resubmit run rerun install reinstall " +
    "uninstall approve authorize buy checkout pay transfer remove erase wipe purge destroy revoke deploy " +
    "execute exec launch shutdown reboot restart terminate kill post sudo bash powershell shell terminal " +
    "confirm accept allow agree discard format reset close quit exit share save apply password ok yes continue"
  ).split(" ")
);
const blockedPhrases =
  /\b(?:check out|place order|complete order|shut down|sign (?:in|out)|log (?:in|out)|empty trash|command prompt)\b/;
const commands = new Map([
  ["show controls", "show"],
  ["hide controls", "hide"],
  ["stop", "stop"],
  ["scroll down", "scrollDown"],
  ["scroll up", "scrollUp"],
]);

function normalizeControlLabel(label) {
  if (typeof label !== "string" || unsafeChars.test(label)) return "";
  return label
    .normalize("NFC")
    .replace(/\u2212/g, "-")
    .replace(/&&|&(?=[\p{L}\p{N}])/gu, (match) => (match === "&&" ? "&" : ""))
    .replace(/__|_(?=[\p{L}\p{N}])/gu, (match) => (match === "__" ? "_" : ""))
    .replace(/(?:…|\.{3,})/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// Both Windows access keys ("D_elete") and app-style labels ("QuickSend",
// "auto_delete") must be checked, including when the speaker uses a number.
function isBlockedControl(label) {
  const clean = normalizeControlLabel(label);
  if (!clean) return true;
  const expanded = label
    .normalize("NFKC")
    .replace(/([\p{Ll}\p{N}])([\p{Lu}])/gu, "$1 $2")
    .replace(/([\p{Lu}]+)([\p{Lu}][\p{Ll}])/gu, "$1 $2");
  return [clean.normalize("NFKC"), expanded].some((s) => {
    const tokens = s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    return tokens.some((t) => blockedWords.has(t)) || blockedPhrases.test(tokens.join(" "));
  });
}

const numbers = new Map();
const small =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " "
  );
for (let i = 1; i < small.length; i++) numbers.set(small[i], i);
"twenty thirty forty fifty sixty seventy eighty ninety".split(" ").forEach((word, i) => {
  const base = (i + 2) * 10;
  numbers.set(word, base);
  for (let j = 1; j < 10; j++) numbers.set(word + " " + small[j], base + j);
});
numbers.set("one hundred", 100);

function targetNumber(label) {
  const s = String(label).trim().toLowerCase();
  const raw = s.replace(/^number\s+/, "");
  if (/^[1-9]\d?$|^100$/.test(raw)) return Number(raw);
  return s === raw ? null : (numbers.get(raw.replaceAll("-", " ")) ?? null);
}

function parseTarget(raw, verb) {
  const target = raw
    .trim()
    .replace(/\s+/g, " ")
    .replace(/ button$/i, "");
  if (
    !target ||
    target.length > 80 ||
    target.split(" ").length > 10 ||
    /^(?:the|an?|this|that|button)$|^[,;.!?]|,$|\b(?:then|please)\b|[;|]|&&|\$[({]/i.test(target) ||
    correction.test(target) ||
    embeddedAction.test(target) ||
    /^(?:ctrl|alt|cmd|shift|win|command|control)[ +-]|^(?:enter|escape|return|backspace|tab|f\d{1,2})$/i.test(
      target
    )
  )
    return null;
  const n = targetNumber(target);
  if (n != null) return String(n);
  if (/^number\b|^[+-]?\d+(?:[.e]\d+)?$/i.test(target)) return null;
  if (verb !== "point" && isBlockedControl(target)) return null;
  return target;
}

function stripPoliteWrapper(clause) {
  return clause
    .trim()
    .replace(/[.!?…]+$/, "")
    .replace(/^please(?:,\s*|\s+)/i, "")
    .replace(/(?:,\s*|\s+)please$/i, "")
    .trim();
}

function parseDesktopPlan(body) {
  if (typeof body !== "string" || body.length > 512 || unsafeChars.test(body)) return null;
  let remaining = body.trim();
  const steps = [];
  while (remaining) {
    if (steps.length >= MAX_STEPS) return null;
    // A type clause consumes the rest. "Then" before "into" is literal text.
    const typing = /^(?:please(?:,\s*|\s+))?type\s+/i.test(remaining);
    const split = !typing && connector.exec(remaining);
    const clause = stripPoliteWrapper(split ? remaining.slice(0, split.index) : remaining);
    remaining = split ? remaining.slice(split.index + split[0].length).trim() : "";
    if (!clause || (split && !remaining)) return null;
    const simple = commands.get(clause.toLowerCase().replace(/\s+/g, " "));
    if (simple) {
      if (!simple.startsWith("scroll") && (steps.length || remaining)) return null;
      steps.push({ verb: simple });
      continue;
    }
    let verb, label, text;
    if (typing) {
      const parts = clause.replace(/^type\s+/i, "").split(/\binto\b(?=\s|$)/i);
      if (
        parts.length !== 2 ||
        !parts[0].endsWith(" ") ||
        !parts[0].trim() ||
        parts[0].trim().length > 200
      )
        return null;
      text = parts[0].trim();
      label = parts[1];
      verb = "type";
    } else {
      const action = /^(click|press|focus|point\s+(?:to|two))\s+(.+)$/i.exec(clause);
      if (!action) return null;
      verb = /^point/i.test(action[1]) ? "point" : /^focus/i.test(action[1]) ? "focus" : "click";
      label = action[2];
      if (verb === "point" && remaining) return null;
    }
    const target = parseTarget(label, verb);
    if (!target || (targetNumber(target) != null && steps.length)) return null;
    steps.push(typing ? { verb, target, text } : { verb, target });
  }
  return steps.length ? steps : null;
}

function matchDesktopControl(target, controls) {
  const exact = normalizeControlLabel(target);
  const number = targetNumber(target);
  const candidates = new Set();
  for (const [i, item] of controls.entries()) {
    if (exact && normalizeControlLabel(item.label) === exact) candidates.add(i);
  }
  // A control called "2" and the second badge might be different controls.
  if (number != null && number <= controls.length) candidates.add(number - 1);
  if (candidates.size !== 1) return { ok: false, error: candidates.size ? "ambiguous" : "missing" };
  return { ok: true, control: controls[[...candidates][0]] };
}

module.exports = { parseDesktopPlan, isBlockedControl, targetNumber, matchDesktopControl };
