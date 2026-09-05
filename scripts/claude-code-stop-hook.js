#!/usr/bin/env node
// Claude Code "Stop" hook: fires once per finished assistant turn, after all
// tool calls for that turn are done. We read the turn's final text out of the
// session transcript and forward it to a running OpenWhispr desktop app so it
// can be read aloud hands-free — no VS Code UI Automation scraping involved,
// so it doesn't matter what the chat panel looks like or whether a given
// build renders a "done" marker anywhere.
//
// Setup: add to ~/.claude/settings.json (global, so it applies in every
// project) or a project's .claude/settings.json:
//
//   {
//     "hooks": {
//       "Stop": [
//         { "hooks": [ { "type": "command", "command": "node C:/Users/jacob/openwhispr/scripts/claude-code-stop-hook.js" } ] }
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
    // Stop hooks always receive stdin, but guard against a hung read anyway.
    setTimeout(() => resolve(data), 2000).unref?.();
  });
}

// Extracts the plain-text content of the last assistant message that
// actually has text, scanning from the end so trailing tool-call-only
// entries (no natural-language content) are skipped.
function extractFinalAssistantText(transcriptPath) {
  let raw;
  try {
    raw = fs.readFileSync(transcriptPath, "utf8");
  } catch {
    return "";
  }

  const lines = raw.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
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

// The Stop hook can fire a beat before Claude Code finishes flushing the
// final assistant entry to transcript_path on disk — reading it immediately
// once already caught a mid-turn message ("I'll update the config to Opus
// 5.") instead of the real final answer that followed a tool call. Poll
// until two consecutive reads agree, so a still-settling file gets one more
// chance instead of being trusted on the first read.
async function extractStableFinalAssistantText(transcriptPath) {
  let previous = extractFinalAssistantText(transcriptPath);
  for (let attempt = 0; attempt < TRANSCRIPT_STABILITY_MAX_ATTEMPTS; attempt++) {
    await sleep(TRANSCRIPT_STABILITY_INTERVAL_MS);
    const current = extractFinalAssistantText(transcriptPath);
    if (current === previous) return current;
    previous = current;
  }
  return previous;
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
    await fetch(`http://127.0.0.1:${config.port}/v1/readback/claude-code-response`, {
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

async function main() {
  const stdin = await readStdin();
  let payload;
  try {
    payload = JSON.parse(stdin || "{}");
  } catch {
    payload = {};
  }

  const transcriptPath = payload?.transcript_path;
  if (!transcriptPath) return;

  const text = await extractStableFinalAssistantText(transcriptPath);
  if (!text) return;

  const bridgeConfig = readBridgeConfig();
  if (!bridgeConfig) return;

  await postReadback(bridgeConfig, text, {
    sessionId: payload.session_id || path.basename(transcriptPath, ".jsonl"),
    project: payload.cwd || "",
  });
}

main()
  .catch(() => {})
  .finally(() => process.exit(0));
