# What this OpenWhispr fork adds

## Orchestrator workspace

The Windows control panel hosts Agent Orchestrator runs, tasks, project memory,
reports and team settings in one view. The VS Code control-panel tab can display
the same workspace. Agent Orchestrator supplies the local service and keeps the
task records and Brain database. The optional voice gateway handles dictation
sent to the Orchestrator target.

The [workspace guide](docs/USER_MANUAL.md#orchestrator-workspace) covers setup
and [reviewed skill plans](docs/USER_MANUAL.md#choose-skills-for-one-task).
The dated entries below record what was checked at each milestone.

## Voice visualizer docked in VS Code, October 21, 2026

The liquid-code voice visualizer can be docked as a VS Code or Cursor editor tab
(or side-bar view) through a local extension in
[`tools/vscode-voice-visualizer`](tools/vscode-voice-visualizer/README.md). The app
gains an additive loopback link (`src/helpers/visualizerLink.js`, started from
`main.js`): bearer token, `127.0.0.1` only, refuses browser `Origin` and foreign
`Host` headers. The extension hosts the unchanged built page with a `postMessage`
bridge, and remaps packet sequences so the tab survives app restarts. A drift test
keeps the preload bridge, the link and the extension manifest in step. See the
[handoff](CLAUDE_HANDOFF.md) for validation and the remaining live checks.

## Voted feature implementation, October 9, 2026

The local source now includes these eight winners from the OpenWhispr,
Orchestrator and Brain feature panel, in the voted build order:

| Overall rank | Idea | Added behavior |
| --- | --- | --- |
| 2 | W02 | Keyset history pages of 50 rows, with navigation beyond a bounded 500-row display window. |
| 3 | W04 | Literal dictation-text search across saved history, combined with discard and date filters. |
| 5 | W10 | Current Orchestrator question text and exact request/question IDs before an answer; ambiguity remains blocked. |
| 11 | W06 | Local-calendar Today, Last 7 days and All dates history filters. |
| 14 | W01 | Remaining time and byte budgets on governed hands-free capture, using the existing safety limits. |
| 16 | W03 | Exact duration or memory trigger in the existing safety-pause recovery notice. |
| 17 | W13 | Copy the immediate confirmed admission ID, without resending or claiming task completion. |
| 19 | W09 | Home/Away microphone-name match checks, including absent, ambiguous and hidden-label outcomes. |

History uses authenticated control-panel IPC and parameterized SQLite queries;
stale responses cannot replace changed filters. Capture recovery, no-send guards,
question ambiguity and profile activation keep their existing roles. An answer
completion also preserves a newer question that arrived while the answer was
in flight. See the [manual](docs/USER_MANUAL.md) for controls and limits and the
[handoff](CLAUDE_HANDOFF.md) for validation. Automated fixtures do not establish
live microphone, phone, delivery or audible-readback acceptance. The running voice
app was left open; this is source implementation awaiting normal activation.

The isolated notification feature adds optional Away completion calls, an
availability greeting and persistent Busy/message-only delivery. See
[completion notifications](docs/COMPLETION_NOTIFICATIONS.md) for the exact
trigger, supported question sources, private delivery ledger and live-test limits.

Updated September 6, 2026. For operating instructions, start with the
[user manual](docs/USER_MANUAL.md). For the next development session, use the
[current handoff](CLAUDE_HANDOFF.md).

## Local audit additions, September 6, 2026

- **Contact-command reliability:** repeated/trailing contact selections open the
  final approved contact without a message; contact message bodies finish before
  capture commits. Incomplete control phrases cannot become contact sends.
- **Paste recovery guidance:** held question routes explain how to return to chat;
  paste failures report their actual reason instead of assuming a permissions
  problem. The question-heading matcher supports its surrounding heading element.
- **Codex question answers:** `Clanker answer question` selects one verified,
  visible Codex Question field; the next dictation fills it without Enter.
  Ambiguous/changed/expired fields refuse ordinary-chat fallback. Selection
  expires after two minutes. This Windows integration still needs a live check.
- **Meeting-save Retry:** failed raw transcripts remain in memory per note with
  a persistent, silent Retry button. Keep the window open until saving succeeds.
- **Readback retention:** soft pause and readback-off keep unread replies pending
  for manual Replay. Explicit Skip/physical interruption retain their behavior.
- **Meeting reliability:** final audio/transcript flush is retained, concurrent
  saves and speaker enrichment preserve new text, and plain-text fallback exports
  work with visible error reporting.
- **Hardening and maintenance:** scoped contacts/inbox IPC, restricted privileged
  navigation, Unicode-safe bounded local API requests, patched editor/XML/build
  dependencies, complete new locale keys, and isolated Windows test fixtures.

These extend the existing terminal recording filter, contact-ID masking, and
multi-window/maximized-editor targeting fixes already present locally. The
[audit report](docs/AUDIT_2026-09-06.md) records evidence and limits. None of these
local additions has been committed or published in this audit session.

## Comparison scope

This compares the local fork with the **cached** `upstream/main` reference
`f03e027e9104a5620039ff099336ec29e1b0897d`, not a fresh GitHub fetch. The fork's
comparison baseline is `b7b48179` on `main`, which matched `origin/main` when fetched
before publication. At that baseline the branches had 15 fork-only and 58
upstream-only commits. These counts are historical, not the current HEAD count or
a recommendation to merge either branch wholesale.

The dashboard and safety additions below are now committed in **`7597a0b9`**;
the manual and handoff accompany them in a documentation commit. “Implemented”
means code exists; live verification status is documented separately.

| Area                     | Existing upstream foundation at that reference                              | This fork adds                                                                                                                                      |
| ------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dictation                | Hotkey capture, transcription, paste, history, local/cloud models           | Always-listening re-arm; headset-mute/quiet completion; Windows Page Down/Back-button commit                                                        |
| Voice commands           | Standard dictation/input controls                                           | Deliberate `Clanker` parser, stripped trailing commands, selected targets, status, pause/resume, finish-now                                         |
| External agent targeting | Built-in app AI features are separate                                       | Codex/Claude Code composer selection across editor windows, captured-window preference, Cursor/Windsurf routing, optional legacy direct Hermes path |
| Discord contacts         | No equivalent private voice-contact workflow found in the cached comparison | Approved aliases/IDs, exact DM routing, direct alias-plus-message, pinned person for later utterances                                               |
| Spoken output            | Not this fork's external-target final-answer pipeline                       | Piper confirmations and final agent replies; spoken-text cleanup; physical interruption                                                             |
| Discord readback         | Not this selected-approved-DM watcher                                       | Independent off-by-default toggle; new messages from the selected approved author; outgoing-message filtering                                       |
| Home/Away                | General microphone/device controls                                          | Paired microphone/Piper presets and voice switching for the home headset or remote Discord audio route                                              |
| Hands Free dashboard     | No equivalent combined fork dashboard                                       | **7597a0b9:** exact configured target/contact, stages, transcription/cleanup/send timings                                                           |
| Readback inbox           | No equivalent external-reply inbox                                          | **7597a0b9:** pending/replay/skip/stop, agent-conversation selection, durable overflow                                                              |
| Contact editor           | No equivalent fork-registry editor                                          | **7597a0b9:** in-app aliases, platform identities, per-contact readback, validated backed-up saves                                                  |
| Long-session safety      | General application lifecycle                                               | **7597a0b9:** bounded transcript reads/inbox state, failed-start retries, no-send recording safety pause and recovery                               |
| Agent handoffs           | General upstream development documentation                                  | Shared Codex/Claude project skills, maintained lessons, fork manual and explicit validation handoff                                                 |

## Already committed capabilities

### Hands-free dictation and deliberate commands

Hands-free settings now live in **Settings > General > Hands free and Read back**,
not in Clipboard. **Press send after spoken target paste** remains a separate
Clipboard preference. Parsing a command does not unconditionally authorize Enter.

The workflow can select an app once and keep sending subsequent utterances to it.
Trailing target words are stripped rather than pasted as message text. Status
announces the configured destination; pause is a soft listening state, not a
hardware microphone release. Recognized finish commands can commit promptly, but
raw speech recognition and prefix-message boundaries still affect latency.

Page Down or the Windows mouse Back event commits active dictation. During Piper
playback it interrupts speech and re-arms input. It does not cancel the external
agent's work or guarantee word-accurate playback continuation.

### Approved-contact Discord workflow

The local registry maps unique spoken aliases to real Discord identities. A direct
name command can open/select a person without first switching to Discord. A body
can be included, and later dictation stays with the pinned person. Missing or
ambiguous identities fail closed. There is no mandatory extra spoken confirmation
step in the implemented Discord flow.

The selected contact's new inbound messages can be read independently of agent
readback. The watcher baselines old messages, deduplicates observed messages, and
filters to approved display-name/handle forms. It uses desktop UI capture, not a
bot or full unread-message API; unloaded messages and UI changes remain limits.

### Final-answer readback

September 10 local fix: preserve normal long answers through preparation and
speak them in sequential chunks. Codex session metadata filters helper-agent
finals by default, including copied parent history inside a helper's
rollout. The existing 12,000-character inbox limit now has an explicit spoken
notice; internal memory-citation trailers stay silent. The approved September 10
18:55 MDT restart loaded the changes; the watcher, authenticated local API, and
microphone startup were verified. Long-answer audio remains to be heard live.

Optional helper summaries now select one or two complete sentences from a
genuine Codex helper final and speak them in a separately configured Piper voice.
The helper nickname is announced; the total is bounded to 60 words/450 characters.
There is no summarization provider call. Parent conversation selection, inbox
labels, saved overflow, replay, and per-request voice snapshots preserve helper
identity. An app setting persists the opt-in and cancels only helper items when
disabled. October 21, 2026: Claude Code subagents (a `SubagentStop` hook through
the new `/v1/readback/claude-code-helper` bridge route) and Agent Orchestrator
workers dispatched under a Claude Code lead now arrive as helpers too, named by
task description or worker model. Claude Code's own replies use the locally
installed `en_US-ryan-high` voice (CC BY-NC-SA 4.0, never bundled); the main
process picks it from the inbox reply being read, so the renderer is unchanged.
The option was enabled locally at the September 10 19:15 MDT restart. One real
helper completion reached Piper playback and normal microphone re-arm. The
combined affected suite passed 209 tests; typecheck and renderer build passed.

Codex uses local transcript completion events; Claude Code uses a Stop hook;
Cursor has local transcript watching and an optional Stop hook. Legacy direct
Hermes replies have a separate path requiring an installed external runtime.
Piper handles speech; response preparation removes unsuitable formatting before
readout. Codex startup does not replay pre-session completions.

The user preference is final replies only, including typed agent turns while the
feature is enabled. Exact voice-turn correlation is not implemented. The new
conversation selector narrows the source without pretending it is turn correlation.

### Home/Away profiles

Home matches `Microphone (Arctis Nova Elite)`; Away matches `CABLE Output`. Both
request Piper playback through `Voicemeeter Input`. These preset names are
currently in `audioProfiles.js`, not an editable profile registry.

Profiles switch OpenWhispr's device choices, not Discord's settings or Voicemeeter
bus buttons. Away requires an already configured private voice call and separate
inbound/return audio paths. Its voice input is not authenticated by the approved
DM contact list. See the [Away setup](docs/USER_MANUAL.md#home-and-away-audio).

### Model and routing refinements

The fork includes local-model bridge/download compatibility work, cleanup handling,
and preservation of the auto-send target during model saves. Gemma is the user's
preferred cleanup choice; Nemotron, Parakeet, and Whisper are transcription choices.
Downloaded weights, current selections, and Piper voices are local setup, not
evidence that every underlying model engine originated in this fork.

## Dashboard and safety additions in `7597a0b9`

The [dashboard reference](docs/hands-free-dashboard.md) describes these features
in detail:

- Target/contact and stage display, with last-result processing durations.
- Main-owned inbox state and microphone-aware FIFO playback, including replay
  attempt identities and permission revocation while queued/playing.
- Independent selection of an agent conversation; old transcript history is not
  replayed merely because the app or selector restarts.
- Contact editing with alternate aliases and individual readback preferences;
  concurrent-edit detection, field preservation, and backup before replacement.
- Limits of 500 active and 100 completed inbox entries; overflow saved locally.
  Loading saved replies is review-only until explicit Replay, and does not remove
  the durable copy until read or skipped.
- Bounded incremental JSONL reads, pruned conversation metadata, and no large
  inbox copy for unchanged status polls.
- Bounded retries after failed microphone starts.
- A 30-minute/64-MiB continuous-dictation guard that pauses without sending,
  releases capture, and saves recovery audio. Failed saves block new capture;
  normal headset-mute-to-send remains unchanged. Meeting recordings are separate.
- Model tests isolated from real installed weight directories.

The pre-publication check passed 105 focused tests, typecheck, lint, renderer build,
and diff checks. It did not establish a green full suite, live Discord
capture, all-day memory stability, or a Windows blue-screen fix. The app still
needs a controlled restart/live check for the newest main/preload changes.

## What is not a new fork feature

The cached upstream already provides core dictation, transcription history,
local/cloud processing, meeting recording/transcription, notes, note actions,
speaker-related meeting features, and transcript export. Do not count those as
new custom work simply because the fork uses them.

The existing meeting **Enhanced > Generate Notes** flow already runs on a saved
transcript and asks for a recap, discussion points, decisions, action items, and
follow-ups. A required **Risks** section and a new automatic end-of-meeting trigger
are not implemented by the current fork changes. A custom note action can request
the desired format after Stop without duplicating the meeting system.

Teams parity, official Discord bot/OAuth integration, an editable Home/Away preset
builder, and voice-command interruption while playback has the microphone gated
are not completed features. Legacy proposals are retained in the
[decision notes](docs/grill-with-docs/openwhispr-voice-workflow-grill.md), not
presented as finished functionality.

## Keep this inventory accurate

Local addition, September 6, 2026: `npm.cmd run dev:record` wraps the normal paired
development launch with a conservative terminal filter. It displays recognized
event names and audio counters, hides other stdout/stderr details, and stops its
own process tree on Ctrl+C. Existing app logs, speech and UI remain unchanged.
See [recording instructions](docs/USER_MANUAL.md#record-the-development-terminal).
Automated output/launcher checks are separate from a live app recording.

The approved-contact editor masks Discord user ID and DM channel ID inputs with
password-style dots and individual eye buttons to reveal/hide them. Display names
and aliases remain visible. Values and extra aliases survive saving and reloading.
The Windows editor focus path also preserves maximized/snapped layouts, restoring
only minimized target windows; that main-process change requires an app restart.

Check the actual source and `git status` before changing status labels. Move an
item from local to committed only after recording the real commit; keep automated
and live verification separate. Refresh the upstream comparison explicitly before
answering whether a newer upstream feature duplicates or conflicts with this fork.


### September 8, 2026 panel recovery additions (local working tree)

- Saved overflow loads healthy entries around damaged files with bounded reads
  and explicit page continuation. Damaged bytes remain available for recovery.
- Missing audio-manager state leaves unread replies pending for manual Replay;
  it does not acknowledge or remove their saved copies.
- Failed meeting snapshots can be journaled locally and rediscovered silently.
  Explicit Retry uses the original note identity/revision in one transaction;
  changed, deleted or replaced notes are preserved. Read-only recovery review/copy
  and distinct memory-only/cleanup warnings retain the existing silent workflow.

These changes add no automatic note generation, recording, playback, or network
request. Restored notes follow the existing configured note-sync behavior.
