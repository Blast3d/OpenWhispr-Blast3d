#!/usr/bin/env node
// Claude Code "Stop" and "SubagentStop" hook. Stop fires once per finished
// main-agent turn; its final answer is forwarded to a running OpenWhispr
// desktop app and read aloud hands-free. SubagentStop fires when a subagent
// the session spawned finishes; its report is forwarded as a helper reply,
// which OpenWhispr speaks as a short summary in the helper voice. No VS Code
// UI Automation scraping is involved, so it doesn't matter what the chat panel
// looks like or whether a given build renders a "done" marker anywhere.
//
// Setup: add to ~/.claude/settings.json (global, so it applies in every
// project) or a project's .claude/settings.json:
// Codex uses its session watcher; do not register this in .codex/hooks.json.
//
//   {
//     "hooks": {
//       "Stop": [
//         { "hooks": [ { "type": "command", "command": "node C:/Users/jacob/openwhispr/scripts/claude-code-stop-hook.js" } ] }
//       ],
//       "SubagentStop": [
//         { "hooks": [ { "type": "command", "command": "node C:/Users/jacob/openwhispr/scripts/claude-code-stop-hook.js", "async": true } ] }
//       ]
//     }
//   }
//
// Safe by construction: if OpenWhispr isn't running, the bridge file is
// missing/stale, or the request fails, this exits 0 without output so it
// never blocks or errors out a real Claude Code session.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { createHash } = require("node:crypto");

const REQUEST_TIMEOUT_MS = 4000;
const TRANSCRIPT_STABILITY_INTERVAL_MS = 300;
const TRANSCRIPT_STABILITY_MAX_ATTEMPTS = 6;
// The answer is at the end of the transcript; long sessions grow to tens of MB.
const TRANSCRIPT_TAIL_BYTES = 4 * 1024 * 1024;
// OpenWhispr speaks a one- or two-sentence extract of a helper report.
const MAX_HELPER_TEXT_CHARS = 16000;
const MAX_DESCRIPTION_CHARS = 200;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
    // Stop hooks always receive stdin, but guard against a hung read anyway.
    setTimeout(() => resolve(data), 2000).unref?.();
  });
}

function trimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isCodexTranscript(transcriptPath) {
  if (!transcriptPath) return false;
  if (/(?:^|[/\\])\.codex[/\\]sessions[/\\]/i.test(transcriptPath)) return true;
  // CODEX_HOME can put rollouts elsewhere. Read only the session header,
  // which identifies Codex even when the hook also supplies final text.
  let fd;
  try {
    fd = fs.openSync(transcriptPath, "r");
    const buffer = Buffer.alloc(64 * 1024);
    const length = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const firstLine = buffer
      .toString("utf8", 0, length)
      .split("\n")
      .find((line) => line.trim());
    return JSON.parse(firstLine || "{}").type === "session_meta";
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Newest-first parsed JSONL entries from the transcript's tail. A partial
// first line left by the byte cut is dropped rather than misparsed.
function readTranscriptEntries(transcriptPath) {
  let raw;
  try {
    const fd = fs.openSync(transcriptPath, "r");
    try {
      const { size } = fs.fstatSync(fd);
      const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
      const buffer = Buffer.alloc(length);
      fs.readSync(fd, buffer, 0, length, size - length);
      raw = buffer.toString("utf8");
      if (length < size) raw = raw.slice(raw.indexOf("\n") + 1);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
  const entries = [];
  const lines = raw.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // Ignore a torn or non-JSON line.
    }
  }
  return entries;
}

// Extracts the plain-text content of the last assistant message that
// actually has text, scanning from the end so trailing tool-call-only
// entries (no natural-language content) are skipped.
function extractFinalAssistantText(transcriptPath) {
  for (const entry of readTranscriptEntries(transcriptPath)) {
    if (entry?.type !== "assistant") continue;
    const content = entry?.message?.content;
    if (!Array.isArray(content)) continue;
    const text = content
      .filter((block) => block?.type === "text" && typeof block.text === "string")
      .map((block) => block.text.trim())
      .filter(Boolean)
      .join("\n\n");
    if (text) return text;
  }
  return "";
}

function matchingFinalEventId(transcriptPath, text, sessionId) {
  if (!transcriptPath || !sessionId) return "";
  for (const entry of readTranscriptEntries(transcriptPath)) {
    // The final text can reach the hook before its transcript record. Never
    // borrow an earlier turn's identity while a newer user turn is pending.
    if (entry?.type === "user") return "";
    if (entry?.type !== "assistant" || !Array.isArray(entry.message?.content)) continue;
    const candidate = entry.message.content
      .filter((block) => block?.type === "text" && typeof block.text === "string")
      .map((block) => block.text.trim())
      .filter(Boolean)
      .join("\n\n");
    if (!candidate) continue;
    if (candidate !== text) return "";
    const messageId = trimmedString(entry.uuid) || trimmedString(entry.message.id);
    if (!messageId || messageId.length > 512 || /[\u0000-\u001f\u007f]/.test(messageId)) return "";
    return `claude-code-response:${createHash("sha256")
      .update(JSON.stringify([sessionId, messageId]))
      .digest("hex")}`;
  }
  return "";
}

function transcriptSnapshot(transcriptPath, extract) {
  let size = -1;
  try {
    size = fs.statSync(transcriptPath).size;
  } catch {
    // Not written yet.
  }
  return { size, text: size >= 0 ? extract(transcriptPath) : "" };
}

// A hook can fire a beat before Claude Code finishes flushing the transcript
// on disk — reading it immediately once already caught a mid-turn message
// ("I'll update the config to Opus 5.") instead of the real final answer
// that followed a tool call. Poll until two reads of an existing, unchanged
// file agree; a missing or still-growing file gets another chance.
async function readSettled(transcriptPath, extract) {
  let previous = transcriptSnapshot(transcriptPath, extract);
  for (let attempt = 0; attempt < TRANSCRIPT_STABILITY_MAX_ATTEMPTS; attempt++) {
    await sleep(TRANSCRIPT_STABILITY_INTERVAL_MS);
    const current = transcriptSnapshot(transcriptPath, extract);
    if (current.size >= 0 && current.size === previous.size && current.text === previous.text) {
      return current.text;
    }
    previous = current;
  }
  return previous.text;
}

function extractStableFinalAssistantText(transcriptPath) {
  return readSettled(transcriptPath, extractFinalAssistantText);
}

// A subagent may deliver its report through the SubagentHandback tool, in
// which case last_assistant_message holds only its closing text.
function extractHandbackReport(agentTranscriptPath) {
  for (const entry of readTranscriptEntries(agentTranscriptPath)) {
    if (entry?.type !== "assistant" || !Array.isArray(entry?.message?.content)) continue;
    for (const block of [...entry.message.content].reverse()) {
      const message = trimmedString(block?.input?.message);
      if (block?.type === "tool_use" && block.name === "SubagentHandback" && message)
        return message;
    }
  }
  return "";
}

// The task description from the Agent call, saved beside the transcript.
function readAgentDescription(agentTranscriptPath) {
  if (!/\.jsonl$/i.test(agentTranscriptPath)) return "";
  try {
    const meta = JSON.parse(
      fs.readFileSync(agentTranscriptPath.replace(/\.jsonl$/i, ".meta.json"), "utf8")
    );
    return trimmedString(meta?.description).slice(0, MAX_DESCRIPTION_CHARS);
  } catch {
    return "";
  }
}

async function buildSubagentRequest(payload) {
  // Claude Code's own internal agents (prompt suggestions, side questions)
  // also fire SubagentStop, with an empty agent type. They are not helpers.
  const agentType = trimmedString(payload.agent_type);
  const agentId = trimmedString(payload.agent_id);
  const sessionId = trimmedString(payload.session_id);
  if (!agentType || !agentId || !sessionId) return null;
  const agentTranscript = trimmedString(payload.agent_transcript_path);
  // The handback call precedes the closing text, but may not be on disk yet.
  const handback = agentTranscript ? await readSettled(agentTranscript, extractHandbackReport) : "";
  const text =
    handback ||
    trimmedString(payload.last_assistant_message) ||
    (agentTranscript ? await extractStableFinalAssistantText(agentTranscript) : "");
  if (!text) return null;
  return {
    route: "/v1/readback/claude-code-helper",
    body: {
      text: text.slice(0, MAX_HELPER_TEXT_CHARS),
      sessionId,
      agentId,
      agentType,
      description: agentTranscript ? readAgentDescription(agentTranscript) : "",
      project: trimmedString(payload.cwd),
    },
  };
}

async function buildStopRequest(payload) {
  const transcriptPath = trimmedString(payload.transcript_path);
  // Claude Code supplies the final text directly; the transcript on disk can
  // lag behind it, so it is only a fallback for versions without the field.
  const text =
    trimmedString(payload.last_assistant_message) ||
    (transcriptPath ? await extractStableFinalAssistantText(transcriptPath) : "");
  if (!text) return null;
  const sessionId =
    trimmedString(payload.session_id) ||
    (transcriptPath ? path.basename(transcriptPath, ".jsonl") : "");
  const sourceEventId = matchingFinalEventId(transcriptPath, text, sessionId);
  return {
    route: "/v1/readback/claude-code-response",
    body: {
      text,
      sessionId,
      ...(sourceEventId ? { sourceEventId } : {}),
      project: trimmedString(payload.cwd),
    },
  };
}

function buildReadbackRequest(payload) {
  if (!payload || typeof payload !== "object") return Promise.resolve(null);
  // Codex already has a completion watcher. Its turn_id extension also
  // identifies events whose optional transcript path is absent.
  if (trimmedString(payload.turn_id) || isCodexTranscript(trimmedString(payload.transcript_path)))
    return Promise.resolve(null);
  return payload.hook_event_name === "SubagentStop"
    ? buildSubagentRequest(payload)
    : buildStopRequest(payload);
}

function readBridgeConfig() {
  const bridgeFilePath = path.join(os.homedir(), ".openwhispr", "cli-bridge.json");
  try {
    const raw = fs.readFileSync(bridgeFilePath, "utf8");
    const config = JSON.parse(raw);
    if (!config?.port || !config?.token) return null;
    return config;
  } catch {
    return null;
  }
}

async function postReadback(config, route, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    await fetch(`http://127.0.0.1:${config.port}${route}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.token}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    // OpenWhispr not reachable right now — nothing to do.
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const stdin = await readStdin();
  let payload;
  try {
    payload = JSON.parse(stdin || "{}");
  } catch {
    payload = {};
  }

  const request = await buildReadbackRequest(payload);
  if (!request) return;

  const bridgeConfig = readBridgeConfig();
  if (!bridgeConfig) return;

  await postReadback(bridgeConfig, request.route, request.body);
}

if (require.main === module) {
  main()
    .catch(() => {})
    .finally(() => process.exit(0));
}

module.exports = {
  buildReadbackRequest,
  extractFinalAssistantText,
  extractHandbackReport,
  readAgentDescription,
};
