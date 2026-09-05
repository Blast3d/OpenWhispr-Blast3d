# OpenWhispr fork handoff

For Codex, Claude Code, and human collaborators. Updated September 4, 2026.
The filename is retained for existing links; this is not a Claude-only document.

## Start here

- [User manual](docs/USER_MANUAL.md): daily operation, Home/Away wiring, Discord
  contacts/readback, meeting export, shutdown, and recovery.
- [Collaborator features](COLLABORATOR_FEATURES.md): original-versus-fork scope.
- [Hands Free dashboard](docs/hands-free-dashboard.md): current state, inbox,
  contacts, and safety behavior.
- [Agent lessons](docs/agent-lessons.md), [AGENTS.md](AGENTS.md), and the relevant
  project skill: maintained debugging guidance and shared-agent conventions.
- [Technical reference](CLAUDE.md) and [collaboration workflow](docs/AI_ORCHESTRATION.md):
  architecture and safe implementation/review practices.

## Publication baseline and change set

Verified before this publication:

- Checkout: `C:\Users\jacob\openwhispr`, branch `main`.
- Starting HEAD and fetched `origin/main`: `b7b48179`,
  `feat(hands-free): add contact-scoped Discord readback`.
- Personal origin: `https://github.com/Blast3d/OpenWhispr-Blast3d.git`.
- Upstream: `https://github.com/OpenWhispr/openwhispr.git`.
- Cached upstream reference: `f03e027e9104a5620039ff099336ec29e1b0897d`.
  The local comparison reports 58 upstream-only and 15 fork-only commits.
- `origin/main` was fetched before committing; it had no newer work to reconcile.
  Upstream was not refreshed. Do not describe its cached reference as the latest
  available release or current GitHub state.

The implementation is now committed as **`7597a0b9`**,
`feat(hands-free): add dashboard and long-session safety guards`. This handoff,
the manual, and shared guidance are in its companion documentation commit.
Use `git log -2 --oneline` for the final IDs rather than treating the starting
baseline above as the current HEAD.

Inspect `git status --short` and the diff before future edits; do not reset, stash,
restore, or overwrite any new local work automatically. Publish only when the user
asks, to the verified personal remote/branch, never upstream by assumption.

## Preserve these user decisions

- Keep the working headset-mute/quiet-to-send behavior and its existing timing.
  Page Down/mouse Back commits active dictation and interrupts Piper during speech;
  it is not a global microphone mute or a general start hotkey.
- Keep deliberate `command ...` parsing. Missed keywords in raw STT are an open
  recognition issue, not proof that cleanup or output volume is broken.
- Gemma is the user's chosen primary cleanup LLM. Transcription and Piper are
  separate model roles. Read the current selection instead of silently changing it.
- Speak final agent answers only, not progress/tool/thinking output. Do not read
  old completions when OpenWhispr starts. Preserve physical readback interruption.
- Discord has a separate off-by-default readback toggle. Read only newly captured
  messages from the selected approved DM contact, never the user's outgoing text.
- A direct approved alias selects/pins Discord; subsequent dictation stays with
  that person until switched. Contact-name-only means open/select, not send.
  There is no extra implemented `command confirm send` step.
- Keep Home/Away presets. Both request `Voicemeeter Input` for Piper; the input
  changes from the Arctis microphone to `CABLE Output`. Never loop Piper into the
  incoming cable. Profiles do not configure Discord/Voicemeeter themselves.
- Meeting transcripts must remain distinct from generated notes and target
  readback. Existing post-meeting Generate Notes is not a new fork-only feature.
- Save inbox overflow locally. At a runaway-recording limit, pause safely, retain
  recovery audio, and send nothing. Do not automatically resume that safety pause.

## Implementation in `7597a0b9`

### Dashboard and inbox

`HandsFreeDashboard.tsx`, `useHandsFreeState.ts`, `handsFreeSession.js`, and
`handsFreeIpc.js` add a Windows sidebar page, configured target/contact status,
processing stages, and transcription/cleanup/paste-send timings. Last-result
timings survive re-arming. Target display is not remote delivery confirmation.

Main owns observable inbox state; the dictation renderer owns microphone-aware
FIFO playback. Replay/skip use attempt identities to reject stale acknowledgments.
Agent conversation selection is independent of sending. Global/contact permission
changes cancel disallowed queued/active readback. Failed speech is not marked read.

### Contacts and bounded storage

`approvedContactEditor.js` validates aliases and Discord identities, checks file
revisions, preserves extra fields, and backs up before replacement. It edits the
existing private registry; no real contacts were changed by implementation tests.

The inbox holds up to 500 active and 100 completed entries. `readbackArchive.js`
saves overflow under the app's user-data directory. Loading up to 50 saved replies
does not speak or acknowledge them. They remain durable until read or explicitly
skipped. Storage failures warn instead of permitting unbounded queue growth.
Unused conversation metadata is pruned except for the selected conversation.

`incrementalJsonlReader.js` bounds Codex/Cursor transcript reads and partial-line
buffers. Startup baselines, split UTF-8/JSON lines, truncation, file-state limits,
and current-session-only readback have synthetic regression coverage. Unchanged
state polls no longer copy the entire inbox.

### Startup and runaway capture

Always-listening re-arm handles both false and rejected starts with bounded,
cancellable retries. The original transient microphone/policy condition from the
user's failed startup remains unconfirmed; the missing retry was reproduced.

`captureSafety.ts`, `audioManager.js`, and `recordingRecovery.js` stop continuous
dictation at 30 minutes or 64 MiB of retained encoded audio. The guard replaces
normal finalization so it cannot trigger transcription/cleanup/send. It retains
the final chunk, stops capture/streaming, and saves ordered recovery parts locally.
A save failure keeps audio in memory and blocks new capture. Retry/start is
explicit; this limit does not cover meeting recordings.

### Test isolation

Three existing model-test files now stub the actual cache-root boundary. Do not
elevate tests that try to write installed model weights; fix their fixture paths.
See [agent lessons](docs/agent-lessons.md) for cause and prevention.

## Validation and limits

Before publishing, **105 focused tests passed** across the dashboard, contacts,
readback/streaming lifecycle, storage/recovery, startup, command/profile, and
model-cache fixtures. Typecheck, lint, renderer build, and diff checks passed too.
The checked change set contained no private-data paths or credential-pattern
candidates; the Codex/Claude skill copies matched. This is not a comprehensive
secret audit or an all-suite/live-audio success claim.

The preceding implementation pass reported **98 focused tests passing**, plus
typecheck, lint, renderer build, and `git diff --check`. That is scoped automated
evidence, not an all-suite-green or end-to-end audio claim. Consult the linked
tests and rerun them for subsequent code changes. The full suite was not rerun
for that safety-fix pass; older broad-suite failures are not silently cleared.

For the September 4 documentation pass, both focused command/profile test files
passed again: **27 tests**, no failures or skips. The manual's **19 command
examples** were also checked against the parser, including stripping the trailing
target words. Formatting checks passed across **16 maintained Markdown files**,
and all **80 local links/heading targets** checked successfully. `git diff --check`
passed. No full build or live send/audio test was needed for these prose edits.

This publication does not restart the app, send messages, change models,
edit real contacts, or establish new live-audio results. Main/preload/native-helper
changes require a controlled restart before testing the committed behavior.

Still needs live verification after restart:

1. Cold start without the Windows key; then normal headset-mute-to-send.
2. Home and Away input plus Piper output, checking that there is no feedback loop.
3. Page Down/mouse Back interruption, new dictation, Replay, and Skip.
4. A real approved contact sends a new Discord DM; outgoing text is not read.
   Switch contact and disable its permission while another reply is pending.
5. Select one of two agent conversations without changing the send destination.
6. A controlled long-session observation and recovery test using safe test fixtures,
   not a real message or deliberately exhausting the user's disk/RAM.

Windows blue screens/native model crashes remain a separate investigation. These
app safeguards are not evidence of a hardware/driver fix or a leak-free native
runtime. Do not infer their cause from high RAM usage alone.

## Safe next session

Read this handoff and the current diff, choose a narrow task, and state what will
be verified. For live testing, coordinate a restart because the user communicates
through the running app. Use a harmless local draft before any real recipient.

Closing the control-panel X hides to the tray. Use tray **Quit** for service
shutdown; stop a remaining dev runner in its own terminal if necessary. Never
terminate all Node/Electron processes indiscriminately.

Standalone Hermes is optional legacy integration code, not a required coordinator
or a dependency to install as part of ordinary OpenWhispr work. Historical grill
notes retain older proposals; their dated updates and this handoff describe the
current implemented boundaries.
