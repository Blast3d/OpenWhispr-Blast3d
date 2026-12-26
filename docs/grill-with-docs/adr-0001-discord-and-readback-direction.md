# ADR 0001: Prefer Safe Local Control and Event-Driven Readback

August 25, 2026

## Implementation update — September 4, 2026

See [manual](../USER_MANUAL.md) and [handoff](../../CLAUDE_HANDOFF.md)
for subsequent behavior. Piper replaced SAPI. `7597a0b9` added contact editing
and individual readback permissions. Live checks remained pending.

Approved aliases/IDs allow selection and optional automatic Enter.
The user deferred `command confirm send`. Selected-contact readback has
its own toggle. Official bot/OAuth sending remained unimplemented. Desktop
automation carries account and compatibility risks.

## Historical decision

## Status

Accepted.

## Context

Hands-free prompts needed safe Discord messaging and final answers without
progress/tool speech. These were the original sources.

- Claude Code `scripts/claude-code-stop-hook.js`
- Codex `src/helpers/codexReadbackWatcher.js`
- Discord Windows UI Automation, `OPENWHISPR_DISCORD_ALLOWED_CONTACTS` and
  exact visible DM matching.

## Decision

Prefer reliable local completion events. Use UI Automation only absent better
signals. Never use Discord user tokens or unofficial self-bot APIs. The user
prioritized safety and terms compliance over functionality. Keep desktop control
local and guarded. Prefer supported official bot/OAuth routes where feasible.
Originally proposed explicit confirmation before expanding human messaging.

## Consequences

Completion events avoid guessing from busy indicators but can include typed
turns. Accessibility changes can break Discord control. Confirmation reduces
mistaken sends at the cost of another step. Official routes may lack equivalent
personal DMs.

## Follow-Up Decisions

Conversation filtering leaves voice-turn correlation open. Piper and aliases
for `command message <name>` were adopted. Confirmation stayed deferred.
