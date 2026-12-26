// The trusted dictation window owns the live profile. Read its existing
// expiring context at ingestion, before summarizing or deduplicating speech.
let currentContext;

function bindReadbackContext(read) {
  currentContext = read;
  return () => {
    if (currentContext === read) currentContext = undefined;
  };
}

function fullAwayReadback() {
  return currentContext?.().away === true;
}

// A notification question can have both a DM and a spoken copy. A normal
// conversational final never becomes a project report or another dial.
function canReadAwayReply(item) {
  const current = currentContext?.();
  if (!current?.away || !current.canSpeak || current.mode !== "call") return false;
  if (!item || item.speakerRole || item.recovered || item.attempt !== 1) return false;
  if (item.responseType === "question") return item.kind === "codex";
  return (
    current.trigger === "project" &&
    !current.deliveringReport &&
    item.responseType === "final" &&
    ["codex", "claude-code", "cursor", "antigravity"].includes(item.kind)
  );
}

module.exports = { bindReadbackContext, fullAwayReadback, canReadAwayReply };
