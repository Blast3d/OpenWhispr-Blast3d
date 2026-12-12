const { toSpokenText } = require("./speechTextSanitizer");

// Work from the original Markdown before ordinary speech cleanup unwraps code.
function withoutCode(text) {
  const lines = [];
  let fence;
  for (const line of text.split(/\r?\n/)) {
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = null;
    } else if (marker) {
      fence = marker[1];
    } else {
      lines.push(line.replace(/(`{1,3})[^`]+\1/g, " "));
    }
  }
  return toSpokenText(lines.join("\n"));
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });

// Bookmarks live only in the current session. A replay starts from the original
// text. Short excerpts leave the position in the longer answer intact.
class ReadbackBookmark {
  constructor(original, body, start = 0, excerpt = "") {
    this.original = original;
    this.body = body ?? toSpokenText(original);
    this.text = body === undefined ? original : excerpt || body.slice(start);
    this.start = start;
    this.cursor = start;
    this.excerpt = excerpt;
  }

  progress({ offset, length, durationMs, startedAt }) {
    if (this.excerpt) return;
    this.cursor = this.start + offset;
    this.playing = durationMs > 0 ? { length, durationMs, startedAt } : null;
  }

  pause(completed, now = Date.now()) {
    if (this.excerpt) return;
    if (completed) this.cursor = this.body.length;
    else if (this.playing) {
      const { length, durationMs, startedAt } = this.playing;
      // The waveform supplies elapsed time, not word alignment. Restart the
      // estimated sentence rather than cutting in partway through a word.
      const elapsed = Math.max(0, now - startedAt);
      this.cursor += Math.min(length - 1, Math.floor((elapsed / durationMs) * length));
    }
    this.playing = null;
  }

  navigate(mode) {
    if (mode === "skip-code") {
      const prose = withoutCode(this.original);
      if (!prose) throw new Error("There is no prose to read after skipping code.");
      return new ReadbackBookmark(this.original, prose);
    }
    const starts = [];
    for (const { index } of segmenter.segment(this.body)) starts.push(index);
    if (mode === "short") {
      const opening = this.body.slice(0, starts[2]).trim();
      const words = opening.split(/\s+/);
      const excerpt = words.length > 60 ? words.slice(0, 60).join(" ") + "…" : opening;
      return new ReadbackBookmark(this.original, this.body, this.cursor, excerpt);
    }
    if (mode !== "back" && mode !== "continue") throw new Error("Unknown readback command.");
    const finished = this.cursor >= this.body.length;
    if (finished && mode === "continue") throw new Error("Reply finished. Use Replay to hear it again.");
    const current = finished ? starts.length : starts.findLastIndex((n) => n <= this.cursor);
    const index = mode === "back" ? Math.max(0, current - 2) : current;
    return new ReadbackBookmark(this.original, this.body, starts[index]);
  }
}

module.exports = { ReadbackBookmark };
