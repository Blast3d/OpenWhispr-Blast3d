# Custom Hands-Free Features

This fork adds a hands-free dictation workflow on top of OpenWhispr, mainly for sending speech into VS Code/Codex, VS Code/Claude Code, and Discord without touching the keyboard.

## User Workflow

1. Enable `Hands-free spoken commands` in Settings > General > Clipboard.
2. Optionally enable `Always listening` so the app keeps re-arming dictation after each send.
3. Dictate the message body normally.
4. End the dictation with a spoken command, usually `command send to VS Code`.
5. OpenWhispr strips the command words, pastes only the message body into the selected target, and can press Enter/send automatically.

Example:

```text
Can you check this function and keep the answer short command send to VS Code
```

Expected result: only `Can you check this function and keep the answer short` is pasted into the Codex chat input, then sent.

## Spoken Target Commands

Supported target phrases include:

- `command send to VS Code`
- `command switch to VS Code`
- `command switch to Claude Code`
- `command switch to Claud Code` or `command switch to c clock code` as fallbacks when dictation mishears Claude Code
- `command switch to Discord`
- `command switch to Cursor`
- `command switch to Windsurf`
- `command clear target`

The command prefix is intentional. It reduces false positives when normal dictated text mentions words like send, switch, Discord, or VS Code.

## VS Code Agent Behavior

When the target is VS Code/Codex, the Windows implementation tries to focus the Codex chat composer specifically, not a random editor tab or terminal pane. This is controlled by the target mode:

```env
OPENWHISPR_AUTO_SUBMIT_TARGET_MODE=vscode-codex-chat
```

Claude Code is a separate VS Code target mode:

```env
OPENWHISPR_AUTO_SUBMIT_TARGET_MODE=vscode-claude-code
```

Use `command switch to Claude Code` to select the Claude Code editor tab and focus its `Message input`. Use `command switch to VS Code` or `command switch to Codex` to switch back to the Codex composer.

The goal is to avoid pasting dictated text into source files, Copilot Chat, or the regular VS Code terminal.

## Auto Send

The setting `Press send after spoken target paste` controls whether OpenWhispr presses Enter after routing a spoken target command.

When enabled, a trailing command like `command send to VS Code` should paste the cleaned body and submit it. When disabled, it should paste without pressing Enter.

## Always Listening

With `Always listening` enabled, OpenWhispr re-arms dictation after output finishes. The current working style is:

- unmute headset/mic to talk
- mute headset/mic or go quiet to let the app auto-stop and send
- app re-arms for the next command

Background noise can keep the mic active, so the headset mute switch is part of the practical workflow right now.

## Command Pause / Unpause

This fork adds a soft hands-free pause:

```text
command pause
command unpause
command resume
```

When paused:

- normal speech is discarded
- no paste/send/readback should happen
- partial transcript display is suppressed
- pending response readback is cancelled
- always-listening continues so `command unpause` can still be heard

Important: this is not a hard microphone release. It still keeps the mic available so it can listen for `command unpause`. A future hard pause/suspend control should stop recording and release the mic for calls.

## Spoken Feedback and Readback

Optional spoken feedback can say short confirmations such as `Sent.`, `Paused.`, or `Listening resumed.`

Optional response readback attempts to read the latest target response aloud after sending. Current intent:

- Codex/VS Code: read only the final answer, not progress/tool/thinking messages. Implemented by polling the VS Code accessibility tree for a "Response complete" marker (`src/helpers/responseReadback.js`) — inherently a bit fragile since it depends on that marker text and an enabled "Stop" button showing up exactly as expected in the current VS Code/Codex build.
- Claude Code/VS Code: paste/send is supported. Readback does **not** use UI Automation (Claude's chat UI doesn't expose a reliable "done" marker to scrape). Instead, a Claude Code `Stop` hook pushes the turn's final answer straight to a running OpenWhispr instance over the existing CLI bridge — see "Claude Code Readback (Hook-Based)" below. This is more reliable than scraping and is the reason Claude Code readback used to be disabled.
- Discord: read the latest visible reply from someone else

Do not change the default to read Codex progress messages. The user explicitly wants final-only readback unless a separate future setting is added.

### Claude Code Readback (Hook-Based)

Because Claude Code's own VS Code chat panel doesn't reliably expose a "response finished" signal to UI Automation, Claude Code readback is event-driven instead of polled:

1. Claude Code fires its `Stop` hook once a turn's final answer (all tool calls done) is ready.
2. `scripts/claude-code-stop-hook.js` reads that turn's text straight out of the session transcript (`transcript_path` from the hook's stdin JSON), taking the last assistant message that has real text content (skipping tool-call-only entries).
3. It POSTs `{ text }` to `http://127.0.0.1:<port>/v1/readback/claude-code-response` on OpenWhispr's CLI bridge (`src/helpers/cliBridge.js`), using the port/token from `~/.openwhispr/cli-bridge.json`. If OpenWhispr isn't running, this silently no-ops — it never blocks or fails the Claude Code session.
4. The main process broadcasts a `claude-code-response-ready` event; `useAudioRecording.js`'s `onClaudeCodeResponseReady` listener speaks the text (gated by the usual `handsFreeSpokenCommands` / `spokenFeedbackEnabled` / `responseReadbackEnabled` settings, and skipped while hands-free is paused), holding always-listening exactly like the polled Codex/Discord path.

To enable it, add the hook to `~/.claude/settings.json` (global, so it applies in every project/repo) or a project's `.claude/settings.json`:

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node C:/Users/jacob/openwhispr/scripts/claude-code-stop-hook.js"
          }
        ]
      }
    ]
  }
}
```

Note this reads back **every** Claude Code turn that finishes while the hook is installed and OpenWhispr's readback setting is on — not just ones dispatched via an OpenWhispr voice command — since the hook has no way to know which turns were voice-triggered. That matches the hands-free workflow this fork is built for, but is worth knowing if Claude Code is also being used by typing normally.

## Platform Notes

The current focus/readback implementation is mostly Windows-specific:

- Windows TTS uses PowerShell/System.Speech/SAPI.
- VS Code/Codex focus/readback and VS Code/Claude Code focus use Windows UI Automation.
- Discord readback also uses Windows UI Automation.

On macOS, these features should fail gracefully or be ported separately using macOS Accessibility/AppleScript/JXA. A safe first Mac patch is to add spoken feedback using `/usr/bin/say` while leaving Codex/Discord readback disabled until it can be implemented reliably.

## Files to Inspect

Start with these files when changing this workflow:

- `src/hooks/useAudioRecording.js`
- `src/helpers/ipcHandlers.js`
- `src/helpers/clipboard.js`
- `src/helpers/speechFeedback.js`
- `src/helpers/responseReadback.js`
- `src/helpers/cliBridge.js`
- `scripts/claude-code-stop-hook.js`
- `src/components/SettingsPage.tsx`
- `src/stores/settingsStore.ts`
- `src/types/electron.ts`
- `src/locales/en/translation.json`

Keep edits narrow. This is a working personal workflow, so preserve existing Windows behavior while improving portability or reliability.