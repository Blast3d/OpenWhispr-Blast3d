# OpenWhispr Fork Features Compared with Upstream

This document describes what this personal fork adds to OpenWhispr. It is a
feature comparison, not a release note or a replacement for upstream's
documentation.

## Comparison status

| Item | Value |
| --- | --- |
| Comparison date | 2026-09-03 |
| Current upstream reference | `OpenWhispr/openwhispr` `main` at `f03e027e` |
| This fork's committed `main` | `064ffc33` |
| Fork-only commits | 14, from 2026-08-24 through 2026-09-02 |
| Upstream commits not merged into this fork | 58 |

The branch point is `fa11ddc`. Upstream has continued to add and improve
features since then, especially around meetings, transcription providers, and
general app reliability. A feature appears below only when the fork's source
adds behavior that current upstream does not contain.

The Windows Back-button/Page Down controls described below are present in the
working tree but are not committed yet.

## In plain language

Upstream OpenWhispr is a transcription and AI-assistant desktop app. This fork
adds a deliberate hands-free workflow around it: speak a command, route the
cleaned text to a selected app or approved Discord contact, receive a spoken
final reply, and interrupt that reply without touching the keyboard.

The fork is designed for a Windows desktop using local speech models, Piper
readback, VS Code agents, Discord, and optional always-listening dictation.

## Fork-only feature matrix

| Area | What upstream does not provide | What this fork adds now |
| --- | --- | --- |
| Hands-free control | No command-prefixed voice-routing workflow | Spoken commands, trailing target commands, and an optional always-listening loop |
| Safe target sending | No persistent voice-selected target routing for this workflow | Deliberate target switch, safe focus/paste/send behavior, and target-status readback |
| Discord contacts | No local approved-contact voice workflow | Approved aliases, Discord ID/channel deep links, pinned conversation routing, direct message commands, and optional selected-contact readback |
| Agent readback | No final-answer event pipeline for local Codex/Claude/Cursor workflow | Piper readback of final responses from Codex, Claude Code, Cursor, and the legacy Hermes path |
| Readback interruption | No Windows hands-free barge-in for this flow | Back mouse button or Page Down stops Piper and quickly re-arms input |
| Audio profiles | No named Home/Away microphone and Piper-output profiles | Spoken Home/Away profile switch with selected microphone and Voicemeeter/Piper output |
| Speech presentation | No fork-specific spoken-text cleanup funnel | Markdown, code, paths, URLs, and literal escape cleanup before TTS |
| Reliability | No fork-specific always-listening watchdog | Retry/re-arm policy, idle-capture recycle, command-aware stop behavior, and response-readback coordination |
| Agent collaboration docs | No shared project instructions for this custom workflow | Codex/Claude-readable project skills, handoff notes, decisions, and maintenance guidance |

## 1. Hands-free dictation and command language

The fork adds settings and a parser for hands-free spoken control:

- **Hands-free spoken commands** enables command parsing.
- **Always listening** re-arms normal dictation after output completes.
- **Spoken feedback** reads short confirmations.
- **Read agent responses** enables final-response readback for Codex and other supported agents.
- **Read Discord messages** is a separate, off-by-default option that reads new
  messages only from the currently selected approved Discord contact.
- **Require `command` before trailing commands** is on by default, so ordinary
  dictation is not accidentally treated as an instruction.

The common form is to say a message, followed by a trailing command:

```text
Please review this function and keep the answer brief. Command send to VS Code.
```

The command words are removed. The remaining message goes through the normal
transcription cleanup and target-send path.

### Current spoken controls

| Spoken control | Result |
| --- | --- |
| `command send to VS Code` | Selects the configured Codex/VS Code target and sends the preceding body when auto-send is enabled |
| `command switch to Claude Code` | Selects the VS Code Claude Code composer |
| `command switch to Codex` or `command switch to VS Code` | Selects the VS Code Codex composer |
| `command switch to Cursor`, `Windsurf`, `Discord`, `Teams`, `Notepad`, or a browser | Selects that safe configured target |
| `command clear target` or `command stop auto send` | Disables the selected target |
| `command where am I` | Speaks the current target/channel, including the pinned Discord contact when applicable |
| `command pause` | Soft-pauses normal dictation and cancels pending readback |
| `command unpause` or `command resume` | Restores normal dictation |
| `command home audio` / `command away audio` | Switches the saved audio profile |
| `command stop readback` / `command start readback` | Turns response readback off or on |
| `command finish` / `command send now` | Finishes the active hands-free command flow immediately |

The parser includes narrow aliases for demonstrated speech-to-text errors,
such as common Claude Code and Cursor mishearings. It does not turn ordinary
speech into a command without the required prefix.

## 2. Target routing and safe sending

The fork keeps a selected auto-send target in OpenWhispr's user environment
state. It can route to VS Code Codex, VS Code Claude Code, Cursor, Windsurf,
Discord, Teams, Notepad, or a configured browser target.

Important safeguards:

- It captures the intended paste target when dictation starts.
- The VS Code path focuses the configured agent composer rather than a source
  editor or terminal whenever the target mode requires it.
- A setting controls whether paste is followed by Enter. Turning it off leaves
  a reviewable draft instead of submitting it.
- A duplicate-submission guard prevents the same request from sending twice.
- Switching models preserves the chosen target and Enter preference instead of
  silently clearing them.

The target system is intentionally separate from ordinary transcription. It
does not make every dictated sentence an auto-send command.

## 3. Approved Discord contacts and continuous conversation

This fork adds a private, Git-ignored `contacts.local.json` registry. A person
must be listed there with a real Discord user ID and display name before voice
routing can select them. An optional Discord channel ID opens the direct
message more reliably.

Examples:

```text
command preacher
command preacher Are you free to talk later?
command message preacher Are you free to talk later?
```

Behavior:

1. The contact name is resolved only from the approved local list.
2. Discord opens the matching DM by its Discord ID or channel deep link; the
   fork does not use broad Discord search or display-name guessing.
3. That contact becomes the pinned conversation.
4. Later ordinary dictated messages are routed back to that approved DM until
   the target changes.
5. When **Read Discord messages** is enabled, the app baselines the current DM
   and then reads every newly detected message from that same approved person.
   It does not read old history, the local user's messages, or other Discord
   conversations.

This is the feature that supports saying a person's approved name once, then
continuing to talk to them without repeating a target command every time.

## 4. Piper feedback and final-response readback

The fork uses local Piper readback by default, not a cloud TTS service. It can
give brief confirmations and read final target responses.

### Final-response sources

| Source | Fork behavior |
| --- | --- |
| Codex | Watches appended Codex session JSONL data and reads only newly finished final answers; it baselines existing sessions at startup so old answers are never replayed |
| Claude Code | A local Claude `Stop` hook extracts the final assistant text and posts it to OpenWhispr's authenticated loopback CLI bridge |
| Cursor | A Cursor stop hook pushes final text to the same readback path |
| Discord | An optional dedicated watcher baselines the selected approved DM, then pushes every newly detected message from that person only |
| Hermes | The code supports direct local CLI response readback, but the standalone Hermes installation was removed from this PC, so this path is currently inactive |

Readback is final-answer-only for agent targets. It does not deliberately read
progress, reasoning, tool narration, or earlier answers from before the
current OpenWhispr session.

### Speech cleanup and queueing

Before TTS, the fork converts written output into speech-friendly text. It
removes or simplifies Markdown, fenced code, URLs, file paths, ANSI escapes,
literal PowerShell line-break escapes, and other punctuation that is useful on
screen but distracting in a headset. Numeric values, versions, time-like
values, and meaningful hyphenated words are preserved.

Agent readbacks queue in order. Stopping speech clears both the active Piper
process and queued responses so a cancelled answer cannot resume later.

## 5. Home/Away audio profiles

The fork adds local audio profiles for moving between setups without manually
changing device settings:

- **Home** selects the saved home microphone and Piper output device.
- **Away** selects the saved remote/virtual microphone and Piper output device.
- The profile can be changed from settings or by a spoken Home/Away command.

On this machine, Piper is sent through the configured Voicemeeter output while
the profile selects the appropriate microphone. Device names remain local
configuration rather than shared repository data.

## 6. Always-listening reliability

The fork adds protections that keep always-listening from quietly dying:

- It retries a temporary un-startable recording state instead of abandoning
  the loop after one bad timing sample.
- It recycles an idle capture that has never detected speech, avoiding an
  indefinitely open recorder and refreshing the microphone track.
- It treats processing, response readback, and speech output as explicit
  states before re-arming.
- It stops immediately for complete spoken commands that do not need a silence
  timeout.
- Soft pause suppresses ordinary dictation and pending readback while leaving
  the mic available to hear `command unpause`.

## 7. Windows physical controls — current uncommitted work

These changes are already built into the local development runtime but have
not yet been committed:

- Windows raw **Mouse Button 4 / Back** input is handled by the native listener.
- **Page Down** and the Back button finish an active dictation immediately.
  They keep the captured audio, then run transcription, cleanup, and the normal
  configured send path instead of waiting for background noise to become quiet.
- During Piper response readback, the same button is a **barge-in**: it stops
  speech, invalidates pending readback, and re-arms always-listening after
  roughly 150 ms so the next command can be spoken.
- When neither dictation nor readback is active, the control does nothing.
- The Back button is consumed only while OpenWhispr runs; closing the app
  restores normal Back-button behavior.

Upstream supports mouse-button hotkeys on macOS. This fork specifically adds
the Windows raw-button listener and the commit/barge-in behavior.

## 8. Shared collaboration instructions

The repository now carries the custom workflow instructions alongside the
code:

- `.agents/skills/` is the canonical project-skill location for Codex.
- `.claude/skills/` mirrors the same skills for Claude Code.
- `AGENTS.md` explains that both locations must remain synchronized.
- The skills cover hands-free maintenance, local OpenWhispr API/CLI use, and
  concise skill authoring.

These are developer-facing features, not user-interface features. They make
future work more consistent without requiring an agent to be manually told to
load the workflow rules.

## What is *not* a fork-only feature

The following are important to the current app, but this comparison does not
credit them to the fork:

- **Meeting recording and transcription.** Upstream already has meeting
  detection, recording, notes, calendar integration, and its own current
  meeting improvements. This fork's 14 unique commits do not add a separate
  after-meeting-summary engine relative to current upstream.
- **Local STT and cleanup model choices.** The active Nemotron/Parakeet/Turbo
  transcription choice and Gemma cleanup model are local configuration and
  downloaded models, not a separately committed fork feature.
- **Normal OpenWhispr dictation, notes, meetings, AI assistant, cloud/local
  transcription providers, and standard hotkeys.** Those originate upstream.
- **Upstream changes after the branch point.** This fork has not yet merged 58
  current upstream commits. They are not removed deliberately; they simply
  need a reviewed merge or rebase before they become part of this branch.

## Relevant implementation files

| Area | Main files |
| --- | --- |
| Command parsing | `src/helpers/spokenCommands.js` |
| Recording, always-listening, readback, barge-in | `src/hooks/useAudioRecording.js` |
| Target changes and safe paste/send | `src/helpers/ipcHandlers.js`, `src/helpers/clipboard.js` |
| Approved contacts | `src/helpers/approvedContacts.js`, `docs/grill-with-docs/contacts.example.json` |
| Current channel status | `src/helpers/channelStatus.js` |
| Piper and speech cleanup | `src/helpers/speechFeedback.js`, `src/helpers/speechTextSanitizer.js` |
| Codex/Claude/Cursor readback | `src/helpers/codexReadbackWatcher.js`, `scripts/claude-code-stop-hook.js`, `scripts/cursor-stop-hook.js` |
| Discord contact readback | `src/helpers/discordReadbackWatcher.js`, `src/helpers/responseReadback.js` |
| Audio profiles | `src/helpers/audioProfiles.js` |
| Windows Back-button input | `resources/windows-key-listener.c`, `src/helpers/windowsKeyManager.js` |
| Shared agent guidance | `AGENTS.md`, `.agents/skills/`, `.claude/skills/` |

## Fork commit inventory

The committed feature history, oldest first:

1. `abf5b355` — hands-free target send and initial readback.
2. `bdbb2177` — pause-listening documentation.
3. `ab596d43` — soft pause and collaborator notes.
4. `fa3b2d6a` — Claude Code final-response readback and Enter fix.
5. `d926efac` — Codex final-response readback and dictation recovery.
6. `2151c179` — Piper, Discord target switching, and approved contacts.
7. `d2a0ab20` — expanded voice readback, Discord messaging, and commands.
8. `a810d049` — refined hands-free controls and agent workflow.
9. `d2ecf6fd` — Hermes response readback.
10. `162ed472` — Home/Away audio profiles and final-readback routing.
11. `1be6645a` — removed inactive standalone Hermes documentation.
12. `28eb01b1` — safer routing and hands-free refinements.
13. `16c0d382` — preserved auto-send target settings through model saves.
14. `064ffc33` — project skill documentation.

The Windows commit/barge-in control, the dual Codex/Claude skill layout, and
this document update are newer working-tree changes and should be included in
the next intentional fork commit.
