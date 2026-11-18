#!/usr/bin/env node
// Cursor "stop" hook backup for readback. The desktop app also watches
// agent-transcript JSONL for `turn_ended` (see cursorReadbackWatcher.js),
// which does not depend on Cursor loading this file.
//
// Safe by construction: if OpenWhispr isn't running, this exits 0 with no
// stdout so it never blocks or follow-up-loops a Cursor session.

const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  extractFinalAssistantText,
  extractFinalAssistantTextFromContent,
  extractFinalAssistantReply,
  cursorEventId,
} = require("../src/helpers/cursorTranscript");

const REQUEST_TIMEOUT_MS = 4000;
const TRANSCRIPT_STABILITY_INTERVAL_MS = 300;
const TRANSCRIPT_STABILITY_MAX_ATTEMPTS = 6;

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
    setTimeout(() => resolve(data), 2000).unref?.();
  });
}

async function extractStableFinalAssistantReply(transcriptPath, sessionId) {
  let previous = extractFinalAssistantReply(transcriptPath, sessionId);
  for (let attempt = 0; attempt < TRANSCRIPT_STABILITY_MAX_ATTEMPTS; attempt++) {
    await sleep(TRANSCRIPT_STABILITY_INTERVAL_MS);
    const current = extractFinalAssistantReply(transcriptPath, sessionId);
    if (current.text === previous.text && current.sourceEventId === previous.sourceEventId)
      return current;
    previous = current;
  }
  return previous;
}

function findTranscriptByConversationId(conversationId) {
  const id = String(conversationId || "").trim();
  if (!id) return "";
  const projectsDir = path.join(os.homedir(), ".cursor", "projects");
  if (!fs.existsSync(projectsDir)) return "";

  const stack = [projectsDir];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (entry.isFile() && entry.name === `${id}.jsonl`) return full;
    }
  }
  return "";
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

async function postReadback(config, text, metadata = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    await fetch(`http://127.0.0.1:${config.port}/v1/readback/cursor-response`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.token}`,
      },
      body: JSON.stringify({ text, ...metadata }),
      signal: controller.signal,
    });
  } catch {
    // OpenWhispr not reachable right now — nothing to do.
  } finally {
    clearTimeout(timer);
  }
}

async function buildReadbackRequest(
  payload,
  { findTranscript = findTranscriptByConversationId } = {}
) {
  const status = String(payload?.status || "").toLowerCase();
  if (status && status !== "completed") return null;

  const fromPayload = typeof payload?.text === "string" ? payload.text.trim() : "";
  const transcriptPath = payload?.transcript_path || findTranscript(payload?.conversation_id);
  const sessionId =
    payload?.conversation_id || (transcriptPath ? path.basename(transcriptPath, ".jsonl") : "");
  const fromTranscript = transcriptPath
    ? await extractStableFinalAssistantReply(transcriptPath, sessionId)
    : { text: "", sourceEventId: "" };
  const text = fromTranscript.text || fromPayload;
  if (!text) return null;
  // A transcript-backed hook must share the watcher's identity. When a legacy
  // transcript has no message/generation ID, retain their common legacy fallback.
  const sourceEventId =
    fromTranscript.sourceEventId ||
    (!transcriptPath ? cursorEventId(sessionId, "generation", payload?.generation_id) : "");
  return {
    text,
    sessionId,
    project: payload?.workspace_roots?.[0] || "",
    ...(sourceEventId ? { sourceEventId } : {}),
  };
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

  const { text, ...metadata } = request;
  await postReadback(bridgeConfig, text, metadata);
}

if (require.main === module) {
  main()
    .catch(() => {})
    .finally(() => process.exit(0));
}

module.exports = {
  buildReadbackRequest,
  extractFinalAssistantText,
  extractFinalAssistantTextFromContent,
};
