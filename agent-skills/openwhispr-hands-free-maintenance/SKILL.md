---
name: openwhispr-hands-free-maintenance
description: Diagnose or improve the Windows OpenWhispr hands-free workflow, including spoken commands, always-listening dictation, safe target send, Piper readback, and local speech-model timing. Use for reports that a command was missed, text did not send, readback failed, or speech performance changed.
---

# OpenWhispr Hands-Free Maintenance

Work from the actual execution path before changing settings or code. The development app writes its diagnostic log under `%APPDATA%\OpenWhispr-development\logs`.

## Diagnose the layer that failed

- Spoken-command routing uses the raw/streaming transcript. Cleanup happens later, so a cleanup model cannot repair a missed `command` keyword in time to make it execute.
- For a missed command, compare the raw preview/transcript with the expected phrase before changing microphone or cleanup settings. Record demonstrated STT mishears as narrow aliases only when they are deliberate command phrases.
- For an unsent dictation, distinguish successful paste from an actual Enter submission. Check the active target first with `command where am I`.
- Normal target switches use `command switch to <target>`. Keep ordinary dictation from becoming a command unless it is deliberately prefixed.

## Preserve safe routing

The target and Enter behavior live in user environment state. A generic environment rewrite must retain:

- `OPENWHISPR_AUTO_SUBMIT_VSCODE`
- `OPENWHISPR_AUTO_SUBMIT_TARGET_EXES`
- `OPENWHISPR_AUTO_SUBMIT_TARGET_MODE`
- `OPENWHISPR_AUTO_SUBMIT_TARGET_LAUNCH`
- `OPENWHISPR_DISCORD_CONTACT_ALIAS`
- `OPENWHISPR_DISCORD_CONTACT_NAME`
- `OPENWHISPR_PRESS_ENTER_AFTER_TARGET_PASTE`

Do not speed up a target send by removing composer targeting or foreground checks globally. The VS Code path intentionally protects against pasting into a terminal or source editor. Measure focus, paste, and Enter separately; use a fast path only when it has a safe fallback.

## Measure local speech performance correctly

- Streaming STT may report zero post-stop transcription time because it committed text while the user was speaking; that is expected, not a missing metric.
- Report audio duration, silence-to-stop delay, cleanup time, paste/send time, and total stop-to-send time separately.
- Confirm the exact active STT model and cleanup model from the log. Do not infer one from a UI label or prior test.

## Validate narrowly

Preserve the dirty worktree. For a focused fix, run the affected Node tests, syntax/type checks appropriate to changed files, and `git diff --check`. Do not claim end-to-end spoken success without a real spoken test.

## Known issue to revisit

The command keyword can be missed by streaming STT even when spoken clearly. Improve recognition at the raw command-detection layer, with narrow aliases and regression cases; do not depend on post-transcription cleanup to recognize commands.
