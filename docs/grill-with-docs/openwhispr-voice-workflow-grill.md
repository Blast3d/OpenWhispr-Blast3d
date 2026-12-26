# OpenWhispr Voice Workflow Grill

August 25, 2026

## Current handoff — September 4, 2026

Check the [user manual](../USER_MANUAL.md), [handoff](../../CLAUDE_HANDOFF.md)
and [backlog](idea-backlog.md#status-update--september-4-2026) for later changes.
The fork gained direct Discord aliases, pinned recipients, separate DM readback,
Piper interruption and Home/Away. `7597a0b9` added dashboard, inbox, conversation
selection, contact editing, durable overflow, startup retries and no-send recovery.
Gemma was preferred for cleanup. Piper supplied speech. Voice-turn correlation,
official bot/OAuth and extra confirmation remained separate proposals.

## Historical discussion

The commands and model choices below reflect August.

## Current Shape

Headset mute ended always-listening utterances. Target examples included
`command send to VS Code`, `command switch to Claude Code`,
`command switch to Discord` and guarded `command message <name> <body>`.
Optional auto-send followed paste. Spoken feedback included `Sent.`,
`Paused.` and `Listening resumed.`

Codex watched local transcript events. Claude Code used `Stop`.
Both avoided inferring completion from editor controls. Discord relied on
visible messages.

## Framing Decision

The user prioritized hands-free coding and AI interaction. Dictation supports both.

## Grill Questions

1. Dictation, remote control or broader voice layer?
2. Can human messages bypass confirmation?
3. On Discord, refuse, open only or send on exact match?
4. Single-word names or configured aliases?
5. Desktop control or authorized bot?
6. Is “final” a message, completion event or voice response?
7. Read every final or only voice-triggered ones?
8. Prevent self-capture by mute or software gate?
9. Pause by voice, tray, headset or hotkey?
10. Prioritize latency, accuracy, privacy or resource use?
11. Stream Parakeet partials or wait for completion?
12. Which sends, terminal actions, code edits or closures need confirmation?
13. Target `Discord` or intents like `message Manny`, `ask Codex` and `reply here`?
14. What can logs retain safely?
15. Where should permissions live and be reviewed?

## Readback Policy Decision

While enabled, read all Codex/Claude finals including typed turns. Later consider
finer controls. Omit repetitive risk labels, punctuation noise and “gamma”
only when a misread dash.

## Promising Feature Tracks

### Track 1: Safe Discord Control

Avoid user tokens and self-bots. Consider guarded desktop automation,
invited bots or permitted OAuth operations. Original DM proposal matched
approved aliases to exact visible names, spoke recipient and draft and waited
for `command confirm send`. Later deferred.

### Track 2: Agent Readback Correlation

Proposed `voiceTurnId` before send, target, timestamp and prompt prefix/hash.
Limit incoming matches by time. Optionally offer `read all agent replies`.

### Track 3: Hard Mic Suspend

Soft pause listens for `command unpause`. Hard suspend would stop capture,
preview and re-arm, release tracks and sidecars and require UI, hotkey or
headset resume.

### Track 4: More Natural Speech

Consider swappable `speakText()`, installed neural voices, local Piper/Kokoro,
or Edge/Azure only if cloud acceptable.

## TTS Direction Decision

Prefer natural free local, open or self-hosted voices. Avoid paid APIs,
lock-in and unexpected charges.

### Track 5: Parakeet Smoothness

Existing sherpa-onnx sidecar pre-warmed. Proposals included cold/warming/ready/
transcribing status, per-provider latency, warm streaming during Hands Free,
chunk/padding tuning for `command send to Codex` and command confidence
before cleanup.

## Local ASR Tuning Decision

Balance speed and accuracy before minimizing load. Protect warm starts,
command tails and streaming responsiveness from cleanup errors.

## Pause Priority Decision

Headset mute and soft pause were sufficient pending investigation. Defer hard suspend.

## Discord Slice Decision

Approved `contacts.local.json` entries and opening exact DMs by ID met the
immediate goal. Defer richer drafting, confirmation and send choices.

## Near-Term Priority

Investigate hanging `command pause` after long idle or switching Claude Code,
Codex, Cursor and Discord. Neither cause was established.
