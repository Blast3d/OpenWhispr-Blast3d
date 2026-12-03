---
name: openwhispr-agent-watchers
description: "Guides diagnosis and updates to OpenWhispr Multi-Agent Activity Watchers (Antigravity SQLite/protobuf, Orchestrator task progress, Codex, Claude Code, Grok) and helper/lead answer routing through cliBridge.js. Use when activity cards stall, the wrong model/run appears, or worker answers fail to route into OpenWhispr. Not for: orchestration policy (multi-model-orchestrator), spoken TTS/barge-in tuning (openwhispr-hands-free-maintenance), or control-panel docking (openwhispr-unified-workspace)."
---

# OpenWhispr Agent Watchers

Separate activity observation from speech delivery.

## Antigravity Watcher (`src/helpers/antigravityActivityWatcher.js`)
- Read `~/.gemini/antigravity/conversations/*.db` strictly through readonly `better-sqlite3`; never mutate observed databases.
- Accept Desktop roots (`source === 1`) and VS Code roots (`source === 22`) only when `parent_references === 0`.
- Cache unchanged non-root/ignored database stamps (`{ identity, stamp, hashes, spokenSteps, ignored: true }`) so subagents are not reopened on every 750 ms poll.
- Catch per-entry `statSync` errors (`EACCES`/`EBUSY`) without aborting candidate enumeration.
- Emit `antigravity-response-ready` once per newly completed final reply (`status === 3`, public field `1`, no `tool_calls` field `7`).

## Orchestrator Watcher (`src/helpers/orchestratorActivityWatcher.js`)
- Observe `Agent-Orchestrator/runs/tasks/<id>/record.json`, `execution-progress.json`, and `partial-response.txt` silently; never attach speech APIs here.
- Preserve `startedAt` / `updatedAt` execution ordering so stale historical tasks remain filtered by `RECENT_WORKER_MS` on baseline restore.

## Helper & Hook Readback Routing (`src/helpers/cliBridge.js`)
- Preserve `/v1/readback/claude-code-response`, `/v1/readback/cursor-response`, `/v1/readback/claude-code-helper`, and `/v1/readback/orchestrator-worker`.
- Keep helper speech on its distinct local Piper voice (`piper-only` in `src/helpers/speechFeedback.js`); never route helper speech through OpenAI Realtime (`src/helpers/openaiReadback.js`).
- Preserve idempotent worker event identity (`orchestrator-worker:${agentId}`) and fail closed on OpenAI Realtime transcript mismatch.

## Focused Verification
- Antigravity & Grok watchers: `test/helpers/agentActivityWatchers.test.js`.
- Orchestrator worker ordering: `test/helpers/orchestratorActivity.test.js`.
- Helper routing & deduplication: `test/helpers/cliBridgeHelperReadback.test.js`.

Report observed detection, event emission, and speech delivery separately; never invent token or cost counts.
