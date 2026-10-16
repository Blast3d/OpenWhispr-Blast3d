#!/usr/bin/env node
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

async function main(args = process.argv.slice(2)) {
  const [command, value, contactAlias] = args;
  if (
    !["status", "mode", "notify", "retry-call"].includes(command) ||
    (command === "mode" && !["call", "message", "off"].includes(value))
  ) {
    throw new Error(
      "Usage: node scripts/completion-notifications.cjs status | mode call|message|off [approved-alias] [turn|project] | notify <stable-id> <text-file> [result|question] | retry-call <same-stable-id>"
    );
  }
  const bridgeFile =
    process.env.OPENWHISPR_CLI_BRIDGE_FILE ||
    path.join(os.homedir(), ".openwhispr", "cli-bridge.json");
  const bridge = JSON.parse(fs.readFileSync(bridgeFile, "utf8"));
  if (
    !Number.isInteger(bridge.port) ||
    bridge.port < 8200 ||
    bridge.port > 8219 ||
    !/^[a-f0-9]{64}$/.test(bridge.token)
  )
    throw new Error("Invalid local OpenWhispr bridge file");
  const body =
    command === "mode"
      ? {
          mode: value,
          ...(contactAlias ? { contactAlias } : {}),
          ...(args[3] ? { trigger: args[3] } : {}),
        }
      : command === "notify"
        ? { id: value, text: fs.readFileSync(contactAlias, "utf8"), type: args[3] || "result" }
        : command === "retry-call"
          ? { id: value }
          : null;
  const endpoint =
    command === "mode"
      ? "/v1/completion-notifications/settings"
      : command === "retry-call"
        ? "/v1/completion-notifications/retry-call"
        : "/v1/completion-notifications";
  const result = await fetch(`http://127.0.0.1:${bridge.port}${endpoint}`, {
    method: command === "status" ? "GET" : command === "mode" ? "PUT" : "POST",
    headers: { Authorization: `Bearer ${bridge.token}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  const payload = await result.json();
  if (!result.ok)
    throw new Error(payload.error?.message || "OpenWhispr notification request failed");
  console.log(JSON.stringify(payload.data, null, 2));
  if (["notify", "retry-call"].includes(command) && payload.data?.accepted !== true)
    process.exitCode = 2;
}

if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = { main };
