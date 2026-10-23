# Hands Free dashboard

Updated September 4, 2026. For a complete walkthrough, including Home/Away and
Discord configuration, see the [user manual](USER_MANUAL.md). See the
[handoff](../CLAUDE_HANDOFF.md) for publication and live-test status.

Implementation commit: `7597a0b9`. Pre-publication validation passed 105 focused
tests, typecheck, lint, renderer build, and diff checks. Live checks below still
require a controlled restart; publishing does not run those tests.

Open **Hands Free** in the Windows control-panel sidebar. This page complements
the existing General settings; it does not replace the readback toggles or change
your speech/cleanup models.

## Voice visualizer

The liquid code avatar opens automatically when OpenWhispr starts. Use **Voice
visualizer** beside **Voice settings** to reopen or focus it. Its canvas fills
the window, with speech subtitles and a bottom **Controls** button. That button
contains the palette, animation settings, and **Open dashboard** shortcut;
Escape closes the controls.

Subtitle letters fly from different parts of the code into two-line passages as
Piper speaks. Future text stays hidden, and captions clear when speech stops.
Timing follows the waveform and its pauses with a small estimated lead; Piper
does not provide exact word timestamps. Reduced-motion mode reveals letters
without their flight animation.

The spikes, red nucleus, and orbiting red particles follow Piper readback audio.
The visualizer analyzes a muted copy while the normal playback retains its
selected output device. Closing it does not stop speech; reopening during a clip
resumes at the current position. SAPI fallback currently has no amplitude sync.
The live window uses bundled assets and needs no internet connection.

**Dock it in VS Code.** The same page can live in a VS Code or Cursor editor tab,
next to Claude Code or Codex chats. Install the extension in
[`tools/vscode-voice-visualizer`](../tools/vscode-voice-visualizer/README.md) and
run **OpenWhispr: Open Voice Visualizer**. The tab follows readback, subtitles,
Codex and Claude activity and saved controls through an authenticated loopback
link that the app starts on launch (`~/.openwhispr/visualizer-link.json`). It keeps
working across app restarts. The standalone window still opens at startup; close
it if you only want the docked tab.

## Status strip

The strip across the control panel shows the configured send app and Discord
contact, current capture/processing/playback stage, and measured transcription,
cleanup, and paste/send times. Hover over the target for the configured mode and
executables. These are configured destinations, not proof of remote delivery or
the identity of a foreground editor tab.

Times are processing durations after capture, not the length of your recording.
Streaming transcription time includes finalizing the stream. A dash means no
measurement is available. When always-listening rearms, the previous result's
times remain visible and are labeled **Last result**.

## Readback inbox

- New final replies appear with their source and session ID. Pending and queued
  entries wait for dictation/cleanup/send to finish before speech begins.
- **Skip** cancels one pending or active entry. **Stop readback** cancels the
  current inbox queue; it does not disable later incoming replies or dictation.
- **Replay** reads an entry again, subject to the same global and contact settings.
  Failed playback is shown as **error**, not **read**.
- The conversation selector controls agent readback only. Selecting a conversation
  cancels other queued agent replies without changing the dictation send target.
  Other replies remain visible as filtered entries; selecting All does not replay
  them automatically.

Conversation choices appear when a new final response arrives in this app session.
Codex and Cursor watchers supply transcript/session IDs; the bundled Claude Code
and Cursor hooks now forward session metadata too. Hooks without IDs appear as
unidentified and cannot distinguish multiple conversations. Hermes one-shot replies
also have no conversation ID. Window titles are never used as conversation IDs.

The live inbox holds at most 500 active replies and 100 completed/skipped/filtered
entries. Additional active replies are saved under `readback-overflow` in the
app's local user-data folder. **Load saved replies** loads up to 50 for review;
it never starts speech. Use **Replay** after checking the conversation/contact.
Saved replies survive restart and remain on disk until read or explicitly skipped.
Ordinary in-memory history still resets when the app closes. Old conversation
choices are pruned when their last retained entry goes away; the selected
conversation remains available. A storage failure displays a warning rather
than allowing the in-memory queue to grow without a limit.

Existing transcript files are not replayed on startup. Codex/Cursor watchers now
read appended byte ranges with bounded partial-line buffers, instead of reloading
entire conversations. The status poll returns no inbox data when unchanged.
Discord still depends on visible UI capture:
only newly captured messages from the selected approved contact are read, not
unloaded/hidden messages or your own outgoing messages.

## Always-listening safeguards

- Startup retries a temporary failed microphone start, including thrown failures,
  without requiring a hotkey. Retries are bounded and cancelled by shutdown or
  disabling always-listening; a safety pause is never automatically restarted.
- A continuous hands-free capture pauses at **30 minutes** or **64 MiB** of
  retained encoded audio, whichever is reached first. This is independent of
  speech/noise detection and also works when the input-level meter is unavailable.
  It does not change the existing quiet/headset-mute-to-send threshold.
- The safety pause bypasses transcription, cleanup, and target sending. Captured
  audio is saved in a new folder under `recording-recovery` in the app's user-data
  directory. If the microphone changed during capture there may be several audio
  parts, in order. The on-screen notice shows the recovery folder. These recovery
  files are local, are not automatically uploaded, and remain until you remove them.
- Press **Retry** or the normal dictation-start hotkey to resume after a safety
  pause. If disk saving fails, audio stays in memory and a new recording is blocked
  until saving succeeds. Do not close the app in that state; free disk space and
  retry. This limit is for the dictation hook, not meeting recordings.

## Approved contacts

Edit the existing private file from inside the app. Each contact has a primary
single-word alias, optional comma-separated aliases, Discord numeric user ID,
display name/handle, optional DM channel ID, and a readback preference.

Save applies all changes together. Invalid or conflicting aliases/IDs are rejected.
Existing extra contact fields and top-level metadata are preserved. A byte-for-byte
backup is saved beside an existing registry before replacement; its path appears
after saving. Reload can discard an unsaved draft, with confirmation. Concurrent
disk edits require a reload instead of overwriting someone else's changes.

Global Discord readback-off always overrides contact preferences. Removing or
disabling the current contact cancels its queued/active readback; it does not send
anything. Switching away from a contact also cancels its readback.

## Verification and live check

Automated tests use synthetic transcripts, contacts, speech results, and IPC senders.
They cover source filtering, skip/replay attempt IDs, permission revocation,
FIFO/microphone gating, timing retention, safe file saves, and dashboard rendering.

After restarting the app, verify a normal dictation, one Skip during readback,
one Replay, and a conversation selection. Test Discord only with a real approved
contact and global Discord readback enabled. No real contacts or model settings
were changed by implementation tests, and no live audio/send test is claimed.
