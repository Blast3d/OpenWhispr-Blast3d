# What this OpenWhispr fork adds

## Orchestrator workspace

The Windows control panel and its VS Code tab host runs, tasks, project memory,
reports and team settings. Agent Orchestrator owns the local service, records
and Brain database. Its optional voice gateway receives targeted dictation.
See [workspace setup](docs/USER_MANUAL.md#orchestrator-workspace) and
[reviewed skill plans](docs/USER_MANUAL.md#choose-skills-for-one-task).

## Voice visualizer docked in VS Code, October 21, 2026

The [VS Code/Cursor extension](tools/vscode-voice-visualizer/README.md)
hosts the built page in a tab or sidebar. `main.js` starts
`src/helpers/visualizerLink.js` on `127.0.0.1` with bearer authentication,
rejecting browser `Origin` and foreign `Host`. A `postMessage` bridge remaps
packet sequences across restarts. Drift tests compare preload, link and manifest.
See the [handoff](CLAUDE_HANDOFF.md) for live checks.

## Voted feature implementation, October 9, 2026

| Rank | Idea | Source implementation |
|---|---|---|
| 2 | W02 | 50-row keyset history pages beyond a 500-row display window |
| 3 | W04 | Literal search across saved dictations with discard/date filters |
| 5 | W10 | Question preview with exact request/question IDs and ambiguity guard |
| 11 | W06 | Local Today, Last 7 days and All dates filters |
| 14 | W01 | Remaining time and byte budgets for continuous capture |
| 16 | W03 | Precise safety-pause trigger in recovery notice |
| 17 | W13 | Copy confirmed admission ID without resending or implying completion |
| 19 | W09 | Home/Away microphone name checks including missing, ambiguous or hidden labels |

History uses authenticated panel IPC and parameterized SQLite. Filter changes
invalidate stale responses. Answer completion preserves newer questions. Profile
activation and recovery no-send rules remain separate. These automated checks
left the running app open. Microphone, phone, delivery and listening still need
live verification.

[Completion notifications](docs/COMPLETION_NOTIFICATIONS.md) add optional Away
calls, a spoken availability check and persistent Busy/DM delivery.

## Local audit additions, September 6, 2026

- Repeated or trailing selections open the final approved contact. Message bodies
  finish before commit. Incomplete controls cannot trigger contact sends.
- Paste errors identify the cause and how to exit held question routing. On
  Windows `Clanker answer question` finds one visible Codex Question field,
  including wrapped headings. One dictation within two minutes fills without
  Enter. Invalid, ambiguous, changed or expired questions block chat fallback.
  This manual route needed a live check.
- Failed meeting saves keep per-note transcripts in memory for silent Retry.
  Final flush, concurrent saves and speaker updates protect newer text.
  Plain-text export has visible errors.
- Soft pause and readback-off keep unread entries for Replay.
- Scoped contacts/inbox IPC, restricted privileged navigation, bounded Unicode-safe
  local requests, patched dependencies, locale keys and isolated Windows fixtures.

The [audit](docs/AUDIT_2026-09-06.md) recorded local work only, alongside earlier
terminal filtering, ID masking and editor targeting fixes.

## Comparison scope

Historical cached `upstream/main` `f03e027e9104a5620039ff099336ec29e1b0897d`
versus fork `main` `b7b48179`, then matching `origin/main`, showed 15 fork-only
and 58 upstream-only commits. Refresh before judging current overlap.
Dashboard work landed in `7597a0b9`. Fork-specific documentation includes shared
Codex/Claude skills, lessons, the [manual](docs/USER_MANUAL.md) and validation
handoff. Source availability alone cannot establish live behavior.

## Already committed capabilities

### Hands-free dictation and deliberate commands

**Settings > General > Hands free and Read back** controls always-listening,
re-arm and spoken commands. **Clipboard > Press send after spoken target paste**
separately controls Enter. `Clanker` commands pin targets, strip trailing routing
words, report status, soft-pause/resume or finish early subject to recognition.

Windows favors the captured editor when finding Codex/Claude composers across
windows. Cursor and Windsurf also have routes. Quiet or headset mute finishes
dictation. Page Down/mouse Back commits recording or interrupts Piper and
re-arms listening. Interrupting leaves external work running.

### Approved-contact Discord workflow

The private registry maps unique aliases to Discord identities. Select a name
alone or include a message. Future utterances stay pinned without a second
spoken confirmation. Missing or ambiguous recipients block sending.
Independent readback defaults off. The watcher baselines old content, deduplicates
visible incoming messages and matches approved author labels. Hidden messages
and interface changes limit capture.

### Final-answer readback

Codex uses local transcript events, Claude Code a Stop hook, Cursor a watcher
and optional Stop hook. Legacy Hermes needs an external runtime. Piper reads
prepared text. Session filtering includes typed turns and cannot correlate exact
voice turns. Startup baselines existing history.

September 10 local changes chunked long replies, announced the 12,000-character
limit and suppressed memory trailers, helper finals and copied parent history
by default. The 18:55 MDT restart confirmed watcher, authenticated API and
microphone startup. Long-answer listening remained open.

Optional helper summaries extract one or two sentences locally, up to 60 words
or 450 characters. Parent filters, labels, saved replies and alternate voice
snapshots preserve identity. Disabling cancels helpers alone. After the 19:15
restart a real completion reached Piper and microphone re-arm.

October 21 extended summaries to Claude Code `SubagentStop` via
`/v1/readback/claude-code-helper` and dispatched workers under Claude, identified
by task or model. Main selects local `en_US-ryan-high` for Claude's own replies
(CC BY-NC-SA 4.0, never bundled). Affected checks passed 209 tests, typecheck
and renderer build.

### Home/Away profiles

`audioProfiles.js` pairs Home `Microphone (Arctis Nova Elite)` or Away
`CABLE Output` with `Voicemeeter Input`. [Away setup](docs/USER_MANUAL.md#home-and-away-audio)
needs private Discord audio with separate inbound/return paths. Presets leave
Discord and mixer settings unchanged. The DM list cannot authenticate callers.

### Model and routing refinements

Bridge, download and cleanup fixes preserve targets during model saves.
Gemma is preferred for cleanup. Whisper, Parakeet and Nemotron transcribe.
Installed models and voices depend on local setup.

## Dashboard and safety additions in `7597a0b9`

The [dashboard](docs/hands-free-dashboard.md) adds destination, stage, timings,
microphone-aware FIFO, replay attempt IDs, revocable permissions, conversation
selection and validated contact edits with backups and conflict detection.
Limits are 500 active and 100 completed inbox entries. Overflow stays local
until read or skipped. Loading is silent.

Incremental JSONL reads, pruned session metadata, unchanged-poll suppression
and bounded microphone retries limit work. At 30 minutes or 64 MiB, continuous
dictation pauses without sending. Failed recovery saves block capture. Meetings
are separate. Model fixtures isolate real weights.

105 focused tests, typecheck, lint, renderer build and diff checks passed.
Full-suite status, live Discord, all-day stability and Windows crashes remained
unverified.

## What is not a new fork feature

Upstream supplied core dictation, history, processing, meetings, speaker features,
exports and notes. **Enhanced > Generate Notes** already requests recap,
discussion, decisions, actions and follow-ups. Request Risks manually via a
custom action after Stop. Automatic generation, Teams parity, official Discord
bot/OAuth, a preset editor and spoken interruption during gated playback remain
outside this implementation. See [decision notes](docs/grill-with-docs/openwhispr-voice-workflow-grill.md).

## Keep this inventory accurate

September 6 local [recording mode](docs/USER_MANUAL.md#record-the-development-terminal)
`npm.cmd run dev:record` shows selected events/counters and stops its own tree
on Ctrl+C. Logs, speech and UI stay unchanged. Contact IDs have independent
reveal buttons. Names and aliases remain visible. Editor targeting preserves
maximized/snapped layouts and restores minimized windows after update restart.

Check source and `git status`. Record commit IDs and distinguish automated checks
from live validation.

### September 8, 2026 panel recovery additions (local working tree)

Bounded overflow paging skips damaged entries without deleting them. Missing
audio leaves replies pending. Local meeting journals reopen silently. Retry
checks note identity/revision transactionally and preserves changed or removed
notes. Review/copy and memory-only/cleanup warnings require manual action.
Recovery starts no recording, generation, playback or network activity.
Restored notes follow sync settings.
