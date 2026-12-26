# Domain Glossary

September 4, 2026 snapshot. See [manual](../USER_MANUAL.md) and
[handoff](../../CLAUDE_HANDOFF.md) for current status.

## Core Terms

- **Always-listening dictation** re-arms after transcription/send. Headset
  mute can finish speech.
- **Soft pause** (`Clanker pause`) discards dictation and cancels readback while
  listening for `Clanker unpause`.
- **Hard suspend** (proposed) releases the mic, preventing spoken resume.
- **Capture safety pause** stops dictation at 30 minutes or 64 MiB, saving
  audio locally without transcription/send. Fix save failures before Retry
  or hotkey. Meetings and mute timing stay unchanged.
- **Home/Away profiles** choose Arctis or Discord cable input and Voicemeeter
  Piper output. Calls, buses and recipients remain unchanged.
- **Spoken target command** changes destination, e.g. `Clanker switch to Discord`.
- **Trailing command** strips `Clanker send to VS Code` before routing preceding text.
- **Prefix-anchored command** starts with parameters, e.g. `Clanker message <name> <body>`.
- **Auto-submit target** receives paste (Codex, Claude Code, Discord, Cursor,
  Windsurf, Notepad or browser).
- **Auto-send** presses Enter after paste, risking accidental messages.
- **Readback** speaks supported replies and selected approved DMs regardless
  of sending. Channels toggle separately.
- **Readback inbox** offers Replay, Skip, Stop and conversation filtering.
  Session history resets. Loading durable overflow neither speaks nor acknowledges.
- **Final-only readback** excludes progress, reasoning and tools.
- **Pushed readback** prefers Codex transcript events or Claude Code `Stop`.
- **Polled readback** checks visible Discord UI, sensitive to interface changes.
- **Contact allow list** permits explicit Discord aliases only.
- **Exact DM sidebar match** requires one case-insensitive visible match.
- **Voice turn** spans capture through send and optional readback.
- **Voice turn correlation** (proposed) excludes unrelated typed turns.

## Bounded Contexts

- **Capture** manages microphone, activity and pause.
- **Recognition** transcribes streams and cleans text.
- **Command Routing** parses phrases, policies and targets.
- **Target Control** focuses composers/DMs, pastes and submits.
- **Readback** selects voices, limits speech and prevents self-capture.
- **Policy and Safety** governs permissions, confirmations and private logging.
