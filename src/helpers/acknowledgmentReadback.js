const crypto = require("node:crypto");
const { spokenUpdate } = require("./spokenUpdate");
const { fullAwayReadback } = require("./awayReadback");

const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

function arm(state, requestId, timestamp) {
  const started = Date.parse(timestamp);
  const previous = state.acknowledgment;
  if (!Number.isFinite(started) || previous?.requestId === requestId || started < previous?.started)
    return;
  state.acknowledgment = { requestId, started, opening: true, seen: new Set() };
}

function identity(parts) {
  return crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function payload(kind, metadata, request, text) {
  const opening = request.opening;
  request.opening = false;
  if (!text) return null;
  const key = identity(
    text
      .toLowerCase()
      .replace(/[’]/g, "'")
      .replace(/[.!?]+$/, "")
  );
  if (request.seen.has(key)) return null;
  if (request.seen.size >= 64) request.seen.delete(request.seen.values().next().value);
  request.seen.add(key);
  // Both are local, non-final readbacks. A distinct id lets the inbox retire
  // stale updates without treating them as completions or touching a replay.
  return {
    text,
    sessionId: metadata.id,
    project: metadata.cwd || "",
    responseType: "acknowledgment",
    sourceEventId: opening
      ? `ack:${kind}:${identity([metadata.id, request.requestId])}`
      : `progress:${kind}:${identity([metadata.id, request.requestId, key])}`,
  };
}

function codexAcknowledgment(entry, state) {
  const metadata = state.metadata || {};
  const source = metadata.source;
  if (
    state.metadataHeader?.status !== "complete" ||
    !/^[\w.-]{1,128}$/.test(metadata.id || "") ||
    !["cli", "vscode"].includes(source) ||
    (metadata.thread_source != null && metadata.thread_source !== "user") ||
    metadata.parent_thread_id != null ||
    state.copiedQuestionHistory
  )
    return null;
  const item = entry?.payload;
  if (entry?.type === "event_msg" && item?.type === "user_message") {
    if (typeof item.message !== "string" || !item.message.trim() || !entry.timestamp) return null;
    const observed = Date.parse(entry.timestamp);
    if (
      observed > Date.now() ||
      (metadata.timestamp != null && !(observed >= Date.parse(metadata.timestamp)))
    )
      return null;
    if (item.message.trimStart().startsWith("<send_user_message_question_reply>")) return null;
    arm(state, identity([entry.timestamp, item.message]), entry.timestamp);
    return null;
  }
  const request = state.acknowledgment;
  if (!request || request.done || !item) return null;
  if (entry.timestamp != null) {
    const observed = Date.parse(entry.timestamp);
    if (!(observed >= request.started && observed <= Date.now())) return null;
  }
  if (
    entry.type === "event_msg" &&
    ["task_complete", "turn_aborted", "task_started"].includes(item.type)
  )
    request.done = true;
  if (entry.type !== "response_item") return null;
  if (["function_call", "custom_tool_call"].includes(item.type)) {
    request.opening = false;
    return null;
  }
  if (item.type !== "message" || item.role !== "assistant") return null;
  if (item.status != null && item.status !== "completed") return null;
  const phases = [item.channel, item.phase].filter((phase) => phase != null);
  if (phases.some((phase) => ["final", "final_answer"].includes(phase))) request.done = true;
  if (!phases.length || !phases.every((phase) => phase === "commentary")) return null;
  const text = (Array.isArray(item.content) ? item.content : [])
    .filter((block) => block?.type === "output_text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n\n");
  return payload("codex", metadata, request, spokenUpdate(text, request.opening));
}

function claudeAcknowledgment(entry, state, sessionId) {
  if (
    !entry ||
    entry.sessionId !== sessionId ||
    !UUID.test(sessionId) ||
    entry.entrypoint !== "claude-vscode" ||
    entry.isSidechain !== false ||
    entry.isMeta === true ||
    !UUID.test(entry.uuid || "") ||
    !Number.isFinite(Date.parse(entry.timestamp)) ||
    Date.parse(entry.timestamp) > Date.now() ||
    !entry.message
  )
    return null;
  const message = entry.message;
  const blocks = Array.isArray(message.content) ? message.content : [];
  if (Date.parse(entry.timestamp) < state.acknowledgment?.started) return null;
  if (entry.type === "user" && message.role === "user") {
    const text =
      typeof message.content === "string"
        ? message.content
        : blocks
            .filter((block) => block?.type === "text")
            .map((block) => block.text || "")
            .join(" ");
    if (blocks.some((block) => block?.type === "tool_result")) {
      if (state.acknowledgment) {
        state.acknowledgment.opening = false;
        state.acknowledgment.candidate = null;
      }
    } else if (text.trim()) arm(state, entry.uuid, entry.timestamp);
    return null;
  }
  const request = state.acknowledgment;
  if (!request || request.done || entry.type !== "assistant" || message.role !== "assistant")
    return null;
  if (message.stop_reason && message.stop_reason !== "tool_use") {
    request.done = true;
    return null;
  }
  // Text alone may be the final answer. Only a tool block in this same
  // assistant message proves it was an interim update.
  const messageId = message.id || entry.uuid;
  if (request.candidate?.id !== messageId)
    request.candidate = { id: messageId, text: "", sent: false, complete: fullAwayReadback() };
  const candidate = request.candidate;
  if (candidate.sent) return null;
  for (const block of blocks) {
    if (block?.type === "text" && (candidate.complete || !candidate.text)) {
      const part = spokenUpdate(block.text, request.opening, candidate.complete);
      if (part && part !== candidate.text) {
        const joined = !candidate.text || part.startsWith(candidate.text + " ")
          ? part
          : [candidate.text, part].join(" ");
        if (joined.length <= 4000) candidate.text = joined;
      }
    }
    if (block?.type === "tool_use") {
      candidate.sent = true;
      return payload("claude-code", { id: sessionId, cwd: entry.cwd }, request, candidate.text);
    }
  }
  return null;
}

module.exports = { codexAcknowledgment, claudeAcknowledgment };
