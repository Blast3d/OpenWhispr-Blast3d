# ADR 0001: Prefer Safe Local Control and Event-Driven Readback

Date: 2026-08-25

## Implementation update — September 4, 2026

This is an accepted historical direction, not a current setup guide. Use the
[user manual](../USER_MANUAL.md) and [current handoff](../../CLAUDE_HANDOFF.md)
for implemented behavior.

- Event-driven final agent readback remains the direction; Piper replaced the old
  SAPI-centered workflow.
- Discord currently uses approved local aliases/IDs and guarded desktop control,
  with a separate selected-contact readback toggle. No official bot/OAuth send
  integration has been implemented. Local UI control is not a blanket assurance
  of Discord policy compliance or freedom from account risk.
- The user later deferred an extra Discord draft-confirmation step. Direct approved
  name commands and optional automatic Enter are implemented; `command confirm send`
  is not. The confirmation language below records the earlier proposal.
- The new inbox selects an agent conversation; it does not correlate replies to
  a particular voice turn. In-app contact editing and per-contact readback are
  committed in `7597a0b9`, with live checks still pending.

## Historical decision

## Status

Accepted

## Context

This fork uses OpenWhispr as a hands-free dictation and command layer for coding assistants and Discord. The user wants to send prompts to Codex/Claude Code, hear final answers aloud, and possibly message Discord contacts hands-free.

Two problems dominate the design:

- Agent readback must speak only final answers, not progress or tool messages.
- Discord automation must avoid account risk and accidental messages.

The repo currently has:

- pushed Claude Code readback through `scripts/claude-code-stop-hook.js`
- pushed Codex readback through `src/helpers/codexReadbackWatcher.js`
- Discord readback through Windows UI Automation
- Discord DM sending guarded by `OPENWHISPR_DISCORD_ALLOWED_CONTACTS` and exact visible DM matching

## Decision

Use event-driven readback whenever the target exposes a reliable local completion signal. Use UI Automation only when no better local event exists.

For Discord, do not use a user token or unofficial self-bot API automation. Keep Discord desktop control local and heavily gated, or use an official bot/OAuth route only where Discord's platform model supports it.

Before expanding Discord messaging, add an explicit confirmation step for human recipients.

User answer, 2026-08-25: safety is preferred over functionality, and the project should stay inside Discord's terms of service. Discord integration should move toward an official bot/OAuth/API design rather than risky user-account automation.

## Consequences

Positive:

- Codex/Claude readback can avoid fragile "is the button still busy?" UI guesses.
- The user is less likely to hear progress chatter.
- The app avoids Discord account-ban risk from user-token automation.
- A confirmation step makes mistaken sends much less likely.

Negative:

- Event-driven readback may currently speak non-voice-triggered Codex/Claude turns unless correlation is added.
- Discord UI Automation can break when Discord changes its accessibility tree.
- A confirmation step adds friction to the fastest hands-free messaging workflow.
- A bot/OAuth route may not support true personal DMs in the same way a human Discord client does, so the product may need to distinguish "control my Discord client" from "send through an official Discord integration."

## Follow-Up Decisions

- Decide whether all human-message sends require `command confirm send`.
- Decide whether Codex/Claude readback should require voice-turn correlation.
- Decide which TTS provider abstraction should replace direct Windows SAPI calls.
- Decide whether `command message <name>` should use aliases rather than visible display names.
