# Claude Handoff: OpenWhispr Hands-Free Send + Readback

Date: 2026-08-24
Repo: `C:\Users\jacob\openwhispr`
Current runner: OpenWhispr dev app is running from `node scripts\run-electron.js --dev`.
Current log files:
- `C:\Users\jacob\openwhispr\.tmp-logs\openwhispr-dev.out.log`
- `C:\Users\jacob\openwhispr\.tmp-logs\openwhispr-dev.err.log`

## User Goal

The user is using OpenWhispr as a hands-free dictation layer for VS Code/Codex and Discord.

Desired VS Code/Codex flow:
1. Always-listening mode records while headset mic is unmuted.
2. User says a dictation body and ends with a spoken target command, usually `command send to VS Code`.
3. OpenWhispr strips the command words, pastes only the body into the Codex chat composer in VS Code, presses Enter, and says `Sent.`.
4. It should wait for Codex's final answer only, not live progress/tool/thinking/status messages.
5. It should read that final answer aloud using Windows TTS.
6. It should re-arm always-listening after readback, without capturing its own TTS.

Desired Discord flow:
1. User can switch target with commands such as `command switch to Discord`.
2. Dictation should send to Discord and optionally read the latest visible reply from someone else.

## Very Important Behavior Constraint

Do not read Codex progress messages. The user explicitly does not want to hear:
- Codex interim progress updates
- tool/debug/log commentary
- messages like "I'm checking logs..."
- anything while Codex is still actively working

They only want the final answer after coding/work is complete. A future setting could allow "read progress too", but default should be final-only.

## Current State

This worktree is dirty and contains user/session changes. Preserve existing edits. Do not reset or overwrite unrelated changes.

`git status --short` currently showed:
- Modified: `package-lock.json`
- Modified: `preload.js`
- Modified: `src/components/SettingsPage.tsx`
- Modified: `src/helpers/audioManager.js`
- Modified: `src/helpers/clipboard.js`
- Modified: `src/helpers/ipcHandlers.js`
- Modified: `src/helpers/windowManager.js`
- Modified: `src/hooks/useAudioRecording.js`
- Modified: `src/hooks/useSettings.ts`
- Modified: `src/locales/en/translation.json`
- Modified: `src/stores/settingsStore.ts`
- Modified: `src/types/electron.ts`
- Untracked: `src/helpers/responseReadback.js`
- Untracked: `src/helpers/speechFeedback.js`
- Untracked: `windows-key-listener.obj`

Validation already run and passing after the latest edits:
- `node --check src\helpers\responseReadback.js`
- `node --check src\helpers\speechFeedback.js`
- `node --check src\helpers\ipcHandlers.js`
- `node --check src\hooks\useAudioRecording.js`
- `npm.cmd run typecheck`

## Current App Settings / Env

OpenWhispr dev `.env` is at:
`C:\Users\jacob\AppData\Roaming\OpenWhispr-development\.env`

Important current values:
```env
LOCAL_TRANSCRIPTION_PROVIDER=nvidia
PARAKEET_MODEL=parakeet-tdt-0.6b-v3
CLEANUP_PROVIDER=local
LOCAL_CLEANUP_MODEL=qwen3.5-9b-q4_k_m
LLAMA_VULKAN_ENABLED=true
DICTATION_KEY=Control+Super
ACTIVATION_MODE=tap
OPENWHISPR_AUTO_SUBMIT_VSCODE=true
OPENWHISPR_AUTO_SUBMIT_TARGET_EXES=code.exe,code - insiders.exe,codium.exe
OPENWHISPR_PRESS_ENTER_AFTER_TARGET_PASTE=true
OPENWHISPR_AUTO_SUBMIT_TARGET_MODE=vscode-codex-chat
```

Expected local-cloud errors are normal in this setup:
`OpenWhispr API URL not configured`

## Implemented Features So Far

### Spoken Target Commands

Implemented in/around `src/helpers/ipcHandlers.js`, `src/hooks/useAudioRecording.js`, and `src/helpers/clipboard.js`.

Supported targets include:
- Codex / VS Code / Visual Studio Code / Code
- Cursor
- Windsurf
- Discord
- Notepad
- Chrome / Edge / Browser

The user prefers command-prefixed commands, such as:
- `command send to VS Code`
- `command switch to Discord`

### VS Code/Codex Focus

For VS Code targets, the app should focus the Codex chat composer, not the editor or terminal. This is controlled by:
`OPENWHISPR_AUTO_SUBMIT_TARGET_MODE=vscode-codex-chat`

The previous issue was that text landed in random VS Code panes. The current target focus logic improved that.

### Settings Added

Added UI settings in the Clipboard section:
- `Press send after spoken target paste`
- `Hands-free spoken commands`
- `Always listening`
- `Spoken feedback`
- `Read target responses`
- `Require command before trailing commands`

Settings store fields added:
- `pressEnterAfterTargetPaste`
- `handsFreeSpokenCommands`
- `alwaysListeningDictation`
- `spokenFeedbackEnabled`
- `responseReadbackEnabled`
- `spokenCommandPrefixRequired`

### Speech Feedback

New helper: `src/helpers/speechFeedback.js`

Current behavior:
- Uses PowerShell `System.Speech.Synthesis.SpeechSynthesizer` first.
- Falls back to COM `SAPI.SpVoice`.
- `MAX_SPEECH_CHARS = 2500`.
- Timeout scales with text length.

### Response Readback

New helper: `src/helpers/responseReadback.js`

Current design:
- Captures a baseline before paste/send.
- Polls Windows UI Automation for the target app after send.
- Codex path looks inside the VS Code Codex webview/document.
- Discord path inspects visible Discord message groups.

Codex readback signals currently used:
- Looks for text marker `Response complete`.
- Tracks whether Codex is busy by detecting an enabled `Stop` button.
- Should only return text when `busy === false` and the captured text is stable.
- Timeout currently is `CODEX_TIMEOUT_MS = 300000`.

Discord readback currently:
- Finds visible message `Group` controls whose class includes `message__`.
- Tries to infer own username from lower-left profile area.
- Skips messages by own name.
- Reads latest visible non-own message as `Author says: message`.
- Timeout currently is `DISCORD_TIMEOUT_MS = 30000`.

## Bug History and Latest Behavior

Initial readback implementation waited synchronously inside `onTranscriptionComplete`. That made always-listening feel stuck if readback did not complete.

Then a `busyFallbackMs = 20000` was added. Bad result: it read Codex progress messages while Codex was still active. The user heard a live progress update like "I'm going to dig into the live OpenWhispr logs...". This was explicitly unwanted.

The latest patch removed that busy fallback and added `responseReadbackWaitingRef` in `src/hooks/useAudioRecording.js`:
- Readback now starts a background watcher with a generation id.
- Always-listening restart is held while `responseReadbackWaitingRef.current` is true.
- If readback succeeds, it speaks the response and then schedules always-listening restart.
- If readback times out/skips, it clears waiting and schedules restart.
- It does not cancel active dictation.

Latest user test before handoff:
- User said: "All right, let's do the test."
- Codex final replied: "Readback test reply. Final only."
- User reported Listen re-opened and did not hear readback.
- Logs showed previous version re-armed immediately after starting the watcher:
  - `Response readback watcher started { kind: 'codex' }`
  - `Always-listening re-arming dictation { reason: 'output-complete' }`
- After that, I patched waiting behavior so Listen should wait while readback is pending.
- This latest patch has passed checks and the app was restarted, but the user has not voice-tested it yet.

## Current Process State

At handoff time OpenWhispr was restarted with logs redirected.
Runner command:
```powershell
$env:NODE_ENV = 'development'
node scripts\run-electron.js --dev
```

Current dev runner PID at last check: `46024`
Electron main child PID at last check: `23836`
Key listener PID at last check: `36044`

To stop the current dev app safely:
```powershell
Get-CimInstance Win32_Process |
  Where-Object {
    $_.ExecutablePath -eq 'C:\Users\jacob\openwhispr\node_modules\electron\dist\electron.exe' -or
    $_.ExecutablePath -eq 'C:\Users\jacob\openwhispr\resources\bin\windows-key-listener.exe' -or
    ($_.Name -eq 'node.exe' -and $_.CommandLine -match 'scripts\\run-electron\.js --dev|scripts\run-electron\.js --dev')
  } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
```

To restart with logs:
```powershell
$env:NODE_ENV = 'development'
$logDir = 'C:\Users\jacob\openwhispr\.tmp-logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$out = Join-Path $logDir 'openwhispr-dev.out.log'
$err = Join-Path $logDir 'openwhispr-dev.err.log'
Remove-Item -LiteralPath $out,$err -Force -ErrorAction SilentlyContinue
Start-Process -FilePath 'node' `
  -ArgumentList @('scripts\run-electron.js','--dev') `
  -WorkingDirectory 'C:\Users\jacob\openwhispr' `
  -WindowStyle Hidden `
  -RedirectStandardOutput $out `
  -RedirectStandardError $err
```

## Pause Mic Requirement

New user note after testing: closing the OpenWhispr app window did not stop the recording process, but killing the Electron/dev-runner/key-listener processes did release the mic. The app needs an explicit pause/suspend control for when the user wants to use the microphone for something else, such as a call.

Desired behavior:
- Provide an easy pause listening command and/or UI toggle, separate from closing/minimizing the app.
- Pause should stop active recording, prevent always-listening from re-arming, and release the microphone.
- Resume should re-enable always-listening only when the user asks for it.
- Closing the app should cleanly stop Electron child processes, the Windows key listener, and any active recording/listening state.
- This is especially important before calls or any other app that needs exclusive or clean microphone access.

## Suggested Next Debugging Steps

1. Have the user do one short voice test with the latest code.
2. Tail the log:
   ```powershell
   Get-Content 'C:\Users\jacob\openwhispr\.tmp-logs\openwhispr-dev.out.log' -Tail 240
   ```
3. Look for this sequence:
   - `Response readback watcher started { kind: 'codex' }`
   - no immediate `Always-listening re-arming dictation { reason: 'output-complete' }` until readback finishes
   - either a successful TTS call or `Response readback skipped`
4. If readback still does not speak, instrument `responseReadback.js` to log capture status for Codex:
   - `status`
   - `busy`
   - `completionCount`
   - first 100 chars of `text`
   Do not log full responses by default if privacy matters.
5. If Codex never reaches `busy=false`, inspect the VS Code UIA tree for current final-answer markers. The enabled `Stop` button may linger or the button name/state may differ in this VS Code/Codex build.
6. Consider lowering `CODEX_TIMEOUT_MS` from 300000 to something like 60000 or adding a separate setting. The current 5-minute final-only wait is conservative but can feel like Listen is stuck if UIA fails to detect completion.
7. Long-term better approach: if Codex exposes a CLI/event/API for final assistant messages, use that instead of UI Automation scraping.

## Files Most Likely to Need Attention

Start with:
- `src/hooks/useAudioRecording.js`
- `src/helpers/responseReadback.js`
- `src/helpers/speechFeedback.js`
- `src/helpers/clipboard.js`
- `src/helpers/ipcHandlers.js`
- `preload.js`
- `src/types/electron.ts`
- `src/stores/settingsStore.ts`
- `src/components/SettingsPage.tsx`
- `src/locales/en/translation.json`

## Prompt to Paste into Claude

You are taking over a local OpenWhispr fork at `C:\Users\jacob\openwhispr`. The user wants hands-free spoken dictation to send messages to VS Code/Codex or Discord, then read back only the final response aloud. Do not read Codex progress/tool/thinking messages. Preserve dirty worktree changes and do not reset anything.

Read `CLAUDE_HANDOFF.md`, inspect `src/hooks/useAudioRecording.js` and `src/helpers/responseReadback.js`, then run syntax/type checks. The latest untested patch makes response readback hold always-listening while pending so it has a chance to speak. Validate that one short test sends to Codex, waits for final `Response complete` while Codex is not busy, speaks the final answer, and then re-arms listening. If it fails, instrument readback capture status and fix the UIA final-answer detection without adding a busy/progress fallback.