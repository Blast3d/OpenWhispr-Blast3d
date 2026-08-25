# Custom Hands-Free Features

This fork adds a hands-free dictation workflow on top of OpenWhispr, mainly for sending speech into VS Code/Codex and Discord without touching the keyboard.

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
- `command switch to Discord`
- `command switch to Cursor`
- `command switch to Windsurf`
- `command clear target`

The command prefix is intentional. It reduces false positives when normal dictated text mentions words like send, switch, Discord, or VS Code.

## VS Code / Codex Behavior

When the target is VS Code/Codex, the Windows implementation tries to focus the Codex chat composer specifically, not a random editor tab or terminal pane. This is controlled by the target mode:

```env
OPENWHISPR_AUTO_SUBMIT_TARGET_MODE=vscode-codex-chat
```

The goal is to avoid pasting dictated text into source files or the regular VS Code terminal.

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

- Codex/VS Code: read only the final answer, not progress/tool/thinking messages
- Discord: read the latest visible reply from someone else

Do not change the default to read Codex progress messages. The user explicitly wants final-only readback unless a separate future setting is added.

## Platform Notes

The current focus/readback implementation is mostly Windows-specific:

- Windows TTS uses PowerShell/System.Speech/SAPI.
- VS Code/Codex focus and readback use Windows UI Automation.
- Discord readback also uses Windows UI Automation.

On macOS, these features should fail gracefully or be ported separately using macOS Accessibility/AppleScript/JXA. A safe first Mac patch is to add spoken feedback using `/usr/bin/say` while leaving Codex/Discord readback disabled until it can be implemented reliably.

## Files to Inspect

Start with these files when changing this workflow:

- `src/hooks/useAudioRecording.js`
- `src/helpers/ipcHandlers.js`
- `src/helpers/clipboard.js`
- `src/helpers/speechFeedback.js`
- `src/helpers/responseReadback.js`
- `src/components/SettingsPage.tsx`
- `src/stores/settingsStore.ts`
- `src/types/electron.ts`
- `src/locales/en/translation.json`

Keep edits narrow. This is a working personal workflow, so preserve existing Windows behavior while improving portability or reliability.