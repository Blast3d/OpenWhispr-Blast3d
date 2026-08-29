# OpenWhispr — Hermes orchestration contract

`CLAUDE.md` is the detailed technical reference for this repository. Read it before
planning or changing code. This file defines how Hermes coordinates coding agents.

## Mission and operating rules

- OpenWhispr is a privacy-sensitive Electron desktop dictation application. Treat
  microphone audio, transcripts, API keys, OAuth credentials, local databases, and
  `~/.openwhispr/cli-bridge.json` as sensitive. Do not print their contents into
  task output, commit them, or send them to external tools.
- The repository may contain user work in progress. Before delegating, inspect
  `git status --short` and `CLAUDE_HANDOFF.md`; preserve all unrelated changes.
- Do not use destructive git commands (`reset --hard`, `checkout --`, cleaning,
  force pushes) and never edit `.env` files without explicit user approval.
- Give every code-writing worker an isolated git worktree and one bounded task.
  No two workers may edit the same worktree or overlapping files.
- Do not commit, push, create a PR, install system software, alter user-level agent
  credentials, or touch external services unless the user explicitly asks.

## Agent roles

| Agent | Primary responsibility | Required output |
| --- | --- | --- |
| Hermes | Scope work, select an owner, track handoffs, reconcile findings | Plan, acceptance criteria, final merge recommendation |
| Codex | Implement a bounded feature/fix; run focused checks | Diff summary, commands run/results, risks, files changed |
| Claude Code | Architecture, privacy/accessibility review, independent diff review | Findings ordered by severity, test gaps, merge verdict |

Use one implementer per task. Prefer Codex for focused implementation and tests;
use Claude Code for independent review or a separate, non-overlapping research/UI
task. Hermes should not ask a reviewer to change the implementer's worktree.

## Definition of done

For each completed task, report:

1. User-visible behavior and files changed.
2. Exact validation performed and its result.
3. Untested platforms or risk areas.
4. A clear `ready for review`, `needs follow-up`, or `do not merge` verdict.

At a minimum, run the smallest relevant tests. For cross-process, IPC, settings, or
renderer changes, also run `npm run typecheck`; use `npm test -- <target>` when a
focused Node test exists. Do not run packaging builds unless requested: they can
compile native helpers and download large artifacts.

## OpenWhispr-specific review gates

- IPC changes must keep context isolation intact and update `preload.js` plus
  `src/types/electron.ts` when the renderer bridge changes.
- User-facing strings require all supported locale updates as described in
  `CLAUDE.md`.
- Audio, recording, or always-listening changes must protect microphone release,
  avoid TTS feedback/self-transcription, and preserve the user’s selected device.
- Do not log raw transcript/audio content by default; use minimal, redacted
  diagnostics.
- For the current hands-free readback work, never reintroduce spoken Codex
  progress/tool/thinking messages. Final responses only.

## Standard orchestration prompt

When the user asks for a feature, Hermes should:

1. Read `HERMES.md`, `CLAUDE.md`, and `CLAUDE_HANDOFF.md`.
2. Inspect the dirty worktree and identify safe, independent work slices.
3. Create one isolated worktree per implementation slice.
4. Give the worker explicit acceptance criteria, allowed files, test commands, and
   the rules above.
5. Send the resulting diff to the other coding agent for review.
6. Present the human with the review summary and merge recommendation; do not merge
   automatically.
