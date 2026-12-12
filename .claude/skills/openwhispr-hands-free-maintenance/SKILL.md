---
name: openwhispr-hands-free-maintenance
description: "Guides diagnosis and improvement of Windows OpenWhispr hands-free dictation, spoken commands, always-listening capture, Piper vs OpenAI Realtime spoken TTS readback, PageDown/MouseButton4 barge-in, and local STT timing. Not for: hosted cloud API/CLI integrations (openwhispr-api / openwhispr-cli), docked Control Panel rendering/input (openwhispr-unified-workspace), watcher/helper answer routing (openwhispr-agent-watchers), or UIA composer focus internals (windows-uia-composer-target)."
---

# OpenWhispr Hands-Free Maintenance

Work from the actual execution path before changing settings or code. The development app writes its diagnostic log under `%APPDATA%\OpenWhispr-development\logs`.

## Runtime stack & surface boundaries

- Stack baseline: Electron `42.0.0`, React `19.1.0`, Node.js `24.x`; verify `package.json` before version-specific changes rather than recommending an Electron upgrade as a first fix.
- Distinguish local Piper TTS from OpenAI Realtime TTS (`src/helpers/openaiReadback.js`); helper readback stays pinned to `piper-only` with a distinct voice so helpers never impersonate the lead.
- Desktop Control Panel, docked `WebContentsView`, and VS Code `openwhispr.controlPanel` share one main process — use `openwhispr-unified-workspace` for docking, capture, and pointer debugging, `openwhispr-agent-watchers` for agent activity/helper answer routing, and `windows-uia-composer-target` for Windows UIA paste-target internals.
- Before changing Away-mode Discord or Relay behavior, inspect their current authorization and submission checks; never treat an unanswered call or quoted mailbox text as approval.

## Diagnose the layer that failed

- Spoken-command routing uses the raw/streaming transcript. Cleanup happens later, so a cleanup model cannot repair a missed `Clanker` keyword in time to make it execute.
- For a missed command, compare the raw preview/transcript with the expected phrase before changing microphone or cleanup settings. Record demonstrated STT mishears as narrow aliases only when they are deliberate command phrases.
- For an unsent dictation, distinguish successful paste from an actual Enter submission. Check the active target first with `Clanker where am I`.
- Normal target switches use `Clanker switch to <target>`. Keep ordinary dictation from becoming a command unless it is deliberately prefixed.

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

## Immediate dictation commit

- On Windows, `PageDown` and the configured raw Back mouse button (`MouseButton4`) immediately finish the active dictation. They keep the captured audio, then run transcription, cleanup, and the existing safe-send path without waiting for the silence timer.
- They never start a new capture. If no dictation is active, they do nothing. The Back button is consumed only while OpenWhispr runs, then closing it restores normal Back-button behavior.
- This is a dictation commit, not a Windows-wide microphone mute: Discord and other applications keep their microphone access.

## Readback interruption

- While a target response is being read aloud, the same Page Down/Back-button control is a barge-in. It stops Piper, discards any queued or pending response readback, and re-arms always-listening after 150 ms.
- Do not run open speech recognition during readback just to recognize a stop command; it risks transcribing Piper itself. Use the physical control to interrupt first, then speak the next command or dictation.

## Measure local speech performance correctly

- Streaming STT may report zero post-stop transcription time because it committed text while the user was speaking; that is expected, not a missing metric.
- Report audio duration, silence-to-stop delay, cleanup time, paste/send time, and total stop-to-send time separately.
- Confirm the exact active STT model and cleanup model from the log. Do not infer one from a UI label or prior test.

## Validate narrowly

Preserve the dirty worktree. For a focused fix, run the affected Node tests, syntax/type checks appropriate to changed files, and `git diff --check`. Do not claim end-to-end spoken success without a real spoken test.

## Known issue to revisit

The `Clanker` keyword can be missed by streaming STT even when spoken clearly. Improve recognition at the raw command-detection layer, with narrow aliases and regression cases; do not depend on post-transcription cleanup to recognize commands.
