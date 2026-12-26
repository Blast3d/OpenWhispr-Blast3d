# Hands Free dashboard

Updated September 4, 2026. Open **Hands Free** in the Windows control panel. Keep using General for readback
toggles and model settings. See the [user manual](USER_MANUAL.md) for Home/Away
and Discord setup, and the [handoff](../CLAUDE_HANDOFF.md) for validation.

## Voice visualizer

The avatar opens at startup. **Voice visualizer** reopens or focuses it.
Use **Controls** for palette, animation and **Open dashboard**. Escape closes
controls. Bundled assets work offline.

A muted copy of Piper audio drives the spikes, nucleus, particles and two-line
subtitles. Letter timing approximates speech with a small lead. Reduced motion
removes flight. Closing the window leaves playback running. Reopen mid-clip to
resume visuals. SAPI lacks amplitude sync.

For VS Code or Cursor, install the [extension](../tools/vscode-voice-visualizer/README.md)
and run **OpenWhispr: Open Voice Visualizer**. The tab follows speech, captions,
agent activity and saved settings across app restarts through authenticated
loopback (`~/.openwhispr/visualizer-link.json`). Close the standalone window if unwanted.

## Status strip

Check configured app/contact and capture, processing or playback stage. Hover for
mode and executables. Verify the actual editor and delivery separately.
Post-capture timings cover transcription (including stream finalization), cleanup
and paste/send. A dash means unmeasured. **Last result** persists through re-arm.

## Readback inbox

- Replies wait in order for dictation, cleanup and sending. **Skip** cancels one,
  **Stop readback** the current queue. **Replay** rechecks permissions. Failed
  playback shows **error**.
- Select an agent conversation to cancel other queued agent speech without changing
  dictation. **All** leaves filtered entries silent. New finals add choices. Only
  selected or retained sessions persist. Codex/Cursor watchers and Claude/Cursor
  hooks can supply IDs. Unidentified hooks and Hermes one-shots lack IDs.
  Titles cannot identify sessions.
- Capacity is 500 active plus 100 completed, skipped or filtered. Overflow in local
  `readback-overflow` survives restart until read or skipped. **Load saved replies**
  shows up to 50 silently. Review before Replay. Ordinary history resets on exit.
  Investigate storage warnings.
- Codex/Cursor watchers baseline history and read appended bytes with bounded
  partial lines. Unchanged polls omit inbox contents. Discord reads new visible
  incoming messages from the selected approved contact only.

## Always-listening safeguards

Temporary microphone failures get bounded retries until disabled or shut down.
Continuous dictation pauses at **30 minutes or 64 MiB** of encoded audio, even
without metering. Quiet completion and meetings are separate.

A safety pause skips transcription, cleanup and sending. Keep ordered microphone
parts under local `recording-recovery` until manually removed. No automatic upload
or restart. Resume with **Retry** or your hotkey. **If saving fails, keep the app
open.** Audio remains in memory and recording stays blocked. Free space and retry.

## Approved contacts

Enter one-word alias, comma-separated alternatives, numeric Discord ID, display
name/handle, optional DM channel ID and readback preference. Save validates all,
preserves extra fields and metadata, and displays the original file's backup
location. Concurrent edits require Reload. Confirm before discarding drafts.

Global Discord off overrides contact permissions. Switching, removing or disabling
a contact cancels its queued and active speech.

## Verification and live check

`7597a0b9` passed 105 focused synthetic tests, typecheck, lint, renderer build and
diff checks. After an approved restart, test dictation, Skip during playback,
Replay and conversation filtering. Live Discord requires an approved contact
and global readback permission.
