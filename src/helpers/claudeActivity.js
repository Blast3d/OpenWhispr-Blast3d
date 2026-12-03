const path = require("node:path");
const { CodexActivity } = require("./codexActivity");

const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

// Reuse the bounded, silent display store without sharing Codex session state.
class ClaudeActivity extends CodexActivity {
  snapshot() {
    const snapshot = super.snapshot();
    snapshot.sessions = snapshot.sessions.map((session) => ({
      ...session,
      label: session.worker
        ? `Claude Code · ${session.project}`
        : `Claude Code · ${path.win32.basename(session.project) || "session"} · ${session.id.slice(0, 8)}`,
    }));
    return snapshot;
  }

  observe(entry, expectedSessionId) {
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof expectedSessionId !== "string" ||
      !UUID.test(expectedSessionId) ||
      entry.sessionId !== expectedSessionId ||
      entry.entrypoint !== "claude-vscode" ||
      entry.isSidechain !== false ||
      !UUID.test(entry.uuid || "") ||
      !Number.isFinite(Date.parse(entry.timestamp)) ||
      !entry.message ||
      !Array.isArray(entry.message.content)
    )
      return false;

    const metadata = {
      id: expectedSessionId,
      source: "vscode",
      thread_source: "user",
      cwd: typeof entry.cwd === "string" ? entry.cwd : "",
    };
    const project = (payload) =>
      super.observe({ type: "response_item", timestamp: entry.timestamp, payload }, metadata);
    let changed = false;
    for (const [index, block] of entry.message.content.slice(0, 32).entries()) {
      if (!block || typeof block !== "object") continue;
      if (entry.type === "assistant" && entry.message.role === "assistant") {
        if (block.type === "text" && typeof block.text === "string") {
          changed =
            project({
              type: "message",
              role: "assistant",
              channel: "commentary",
              id: `${entry.uuid}.${index}`,
              content: [{ type: "output_text", text: block.text }],
            }) || changed;
        } else if (block.type === "tool_use") {
          changed =
            project({
              type: "function_call",
              channel: "commentary",
              call_id: block.id,
              name: block.name,
            }) || changed;
        }
      } else if (
        entry.type === "user" &&
        entry.message.role === "user" &&
        block.type === "tool_result"
      ) {
        changed =
          project({
            type: "function_call_output",
            channel: "commentary",
            call_id: block.tool_use_id,
            output: block.content,
          }) || changed;
      }
    }
    return changed;
  }

  discardPendingSession(id) {
    for (const [key, call] of this.pendingCalls) {
      if (call.sessionId === id) this.pendingCalls.delete(key);
    }
  }
}

module.exports = { ClaudeActivity, claudeActivity: new ClaudeActivity() };
