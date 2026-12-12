---
name: windows-uia-composer-target
description: "Guides diagnosis and repair of OpenWhispr Windows UI Automation (UIA) composer targeting, focus, safe paste, and Enter submission into VS Code Codex, Claude Code, Antigravity, Notepad, or Discord composers. Use when dictated text lands in a terminal, editor, or wrong window. Not for: microphone/STT/Whisper timing (openwhispr-hands-free-maintenance), bypassing paste refusal, or control-panel CDP input (openwhispr-unified-workspace)."
---

# Windows UIA Composer Target

Trace the affected targeting path through the actual implementation files:
- `src/helpers/clipboard.js`
- `scripts/windows-target-focus.ps1`
- `scripts/windows-relay-desktop.ps1`
- `src/helpers/ipcHandlers.js`

## Establish Target Before Changing Anything
- Use `Clanker where am I` as the non-destructive diagnostic check.
- Record the intended application and composer alongside the observed foreground/UIA target.
- Never treat a matching top-level window alone as proof that focus sits inside the chat composer.

## Preserve Safety Boundaries
- Retain all `OPENWHISPR_AUTO_SUBMIT_*` environment-variable behavior.
- Preserve VS Code terminal and code-editor paste refusal; never weaken refusal guards just to make a failing case pass.
- Keep read-only UIA inspection separate from actions that paste or press Enter.

## Inspect UIA & Measure Stages Separately
- Compare UIA **raw view** versus **control view** on the same window; report which view supplied the matched element instead of assuming a control is absent from one view alone.
- Measure **focus**, **paste**, and **Enter submission** as three independent stages; identify the first failing stage before editing later ones.
- Keep unmeasured timings explicitly unknown and validate narrowly with the affected clipboard/target tests before claiming a live spoken fix.
