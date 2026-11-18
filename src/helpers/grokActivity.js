const { AgentActivity, UUID } = require("./agentActivity");

function projectGrokUpdate(entry, sessionId) {
  if (!["number", "string"].includes(typeof entry?.timestamp)) return null;
  const observed = new Date(entry?.timestamp);
  if (
    !UUID.test(sessionId || "") ||
    entry?.method !== "session/update" ||
    entry.params?.sessionId !== sessionId ||
    !Number.isFinite(observed.getTime())
  )
    return null;
  const timestamp = observed.toISOString();
  const update = entry.params.update,
    meta = entry.params._meta;
  if (!update || !meta || typeof meta.eventId !== "string" || meta.eventId.length > 128)
    return null;
  if (update.sessionUpdate === "agent_message_chunk") {
    if (update.content?.type !== "text" || typeof update.content.text !== "string") return null;
    const group =
      typeof meta.promptId === "string" &&
      meta.promptId.length <= 128 &&
      Number.isFinite(meta.streamStartMs)
        ? `${meta.promptId}.${meta.streamStartMs}`
        : meta.eventId;
    return {
      id: `message.${group}`,
      eventId: meta.eventId,
      kind: "commentary",
      text: update.content.text,
      timestamp,
    };
  }
  if (
    !["tool_call", "tool_call_update"].includes(update.sessionUpdate) ||
    typeof update.toolCallId !== "string" ||
    update.toolCallId.length > 128 ||
    update.kind === "think"
  )
    return null;
  const title = typeof update.title === "string" ? update.title : "";
  if (update.sessionUpdate === "tool_call" && !title.trim()) return null;
  // ACP v1 updates are partial. Only explicit rendered text content is public output.
  const output = Array.isArray(update.content)
    ? update.content
        .slice(0, 32)
        .filter(
          (part) =>
            part?.type === "content" &&
            part.content?.type === "text" &&
            typeof part.content.text === "string"
        )
        .map((part) => part.content.text.slice(0, 2000))
        .join("\n")
        .slice(0, 2000)
    : "";
  return {
    id: `tool.${update.toolCallId}`,
    kind: "tool",
    toolName: title,
    text: output,
    status: update.status,
    timestamp,
    partial: update.sessionUpdate === "tool_call_update",
  };
}

class GrokActivity extends AgentActivity {
  constructor() {
    super("Grok");
    this.chunks = new Map();
    this.events = new Set();
    this.tools = new Map();
  }

  observe(entry, id, project) {
    const record = projectGrokUpdate(entry, id);
    if (!record) return false;
    const event = `${id}:${entry.params._meta.eventId}`;
    if (this.events.has(event)) return false;
    this.events.add(event);
    while (this.events.size > 1024) this.events.delete(this.events.values().next().value);
    if (record.kind === "tool") {
      const key = `${id}:${record.id}`,
        previous = this.tools.get(key);
      if (record.partial && !previous) return false;
      record.toolName ||= previous?.toolName || "";
      record.text ||= previous?.text || record.toolName;
      record.status ||= previous?.status || "in_progress";
      this.tools.delete(key);
      this.tools.set(key, record);
      while (this.tools.size > 64) this.tools.delete(this.tools.keys().next().value);
    } else {
      const key = `${id}:${record.id}`;
      const text = ((this.chunks.get(key) || "") + record.text).slice(0, 12000);
      this.chunks.delete(key);
      this.chunks.set(key, text);
      while (this.chunks.size > 32) this.chunks.delete(this.chunks.keys().next().value);
      record.text = text;
    }
    return this.upsert(id, record, project);
  }

  reset() {
    this.chunks.clear();
    this.events.clear();
    this.tools.clear();
    super.reset();
  }
}

module.exports = { projectGrokUpdate, GrokActivity, grokActivity: new GrokActivity() };
