# Hands Free dashboard

Approved September 4, 2026. Add a Hands Free sidebar page and a compact status
strip to the control panel, leaving the existing settings and voice controls intact.

Status update, September 4: committed in `7597a0b9`, with automated
checks reported in the [handoff](../../CLAUDE_HANDOFF.md); restart/live audio tests
remain pending. See the [user manual](../USER_MANUAL.md) and
[dashboard reference](../hands-free-dashboard.md) for current operation.

The user subsequently approved durable local inbox overflow and a no-send
runaway-recording safety pause with retained recovery audio. These extend the
original session-only design below: ordinary history remains session-only, while
saved overflow survives restart until read or explicitly skipped. The capture
guard pauses at 30 minutes or 64 MiB and requires explicit recovery/restart.

## Behavior and boundaries

- Show the configured send target/contact, actual processing stage, and measured
  STT, cleanup, and paste/send durations. A successful paste is not delivery proof.
- Keep a session-only inbox of incoming final responses, with replay, skip, and
  stop controls. Filter agent readback by stable conversation IDs, independently
  of the configured dictation target. Do not replay historical transcript files.
- Edit the existing private approved-contact registry with aliases and individual
  readback preferences. Validate IDs and alias collisions, preserve unknown data,
  detect concurrent edits, and back up the original before atomic replacement.
- Global readback settings always win, including on manual replay. Discord
  readback must still match the selected approved contact. Never open the mic
  during speech output; preserve physical barge-in and the renderer's FIFO gate.

## Implementation checklist

1. Test a main-process session state model and isolated contact-file persistence.
2. Bridge inbox controls, source identity, pipeline telemetry, and validated IPC.
3. Add the sidebar page, status strip, and contact form using existing UI styles.
4. Run regression tests, typecheck, lint, and the renderer build. Document live
   checks separately; do not restart the app, change real contacts, or send messages.

Main owns observable session state; the dictation renderer continues to own
microphone-aware playback. Attempt IDs reject stale completion acknowledgements.
Completed inbox history is bounded; pending messages are not silently evicted.
Conversation choices are discovered from current-session events, not a scan of
private historical messages. Saves and UI tests use synthetic fixtures only.
