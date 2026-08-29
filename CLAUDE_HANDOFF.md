# Claude Handoff: OpenWhispr Hands-Free Send + Readback

## Current Update for Claw - 2026-08-27/28

This section supersedes older process IDs, runner commands, and "untested"
notes below. Preserve the existing history.

### Verified Live

- The dev app is running through `npm.cmd run dev` from `C:\Users\jacob\openwhispr`.
- Piper is active through `OPENWHISPR_TTS_BACKEND=piper-only` with the Cori voice.
- A direct `speechFeedback.js` Piper call returned `{ "success": true, "backend": "piper" }`.
- The user confirmed Piper readback is audible when it is routed away from the virtual cable.
- OpenWhispr is pinned to `CABLE Output (VB-Audio Virtual Cable)`; its live log transcribed `Can you hear me now?`.
- Intended inbound route: `iPhone/AirPods -> Discord call -> CABLE Input -> CABLE Output -> OpenWhispr`.
- RustDesk unattended access is working: the `RustDesk` Windows service is `Running` and `Automatic`, and the user successfully reconnected from iPhone without a local click.

### Audio Decisions and Remaining Work

- Do not route Piper to the same VB-Cable pair used for Discord input; it creates a feedback loop and self-transcription.
- Current readback route is normal PC playback forwarded to iPad/iPhone through foreground RustDesk. iOS can suspend RustDesk in the background, but the unattended service permits reconnecting.
- Piper inside a Discord call requires a second independent virtual route. The extra VB-Audio device, `ROOT\MEDIA\0002`, is failing with `CM_PROB_FAILED_START`; install a valid VB-Cable A+B package or use Voicemeeter before attempting it.
- Repeated beeps are optional OpenWhispr dictation cues. Disable `Settings -> General -> Sound Effects -> Dictation sounds` before tuning the hard-coded local speech gate.

### Current Repository State

`git status --short` currently reports these uncommitted files:

- `preload.js`, `src/helpers/ipcHandlers.js`, `src/helpers/speechFeedback.js`, `src/helpers/spokenCommands.js`
- `src/hooks/useAudioRecording.js`, `src/types/electron.ts`
- `test/helpers/speechFeedback.test.js`, `test/helpers/spokenCommands.test.js`

Preserve all of them. They are the active Piper/readback and hands-free-command work.

Latest local commits:

- `d2a0ab20` Add voice readback, Discord messaging, and hands-free commands
- `2151c179` Piper, Discord switching, and approved-contact messaging work

### Claw's Next Starting Point

1. Preserve the dirty worktree and read this update before making changes.
2. Keep Piper on a non-cable output until an independent return route is installed and verified.
3. Disable dictation cues before attempting speech-gate threshold changes.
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

## Update — 2026-08-24, later session: Claude Code hook-based readback

Key finding: at the time of this update, the *live* `.env` had
`OPENWHISPR_AUTO_SUBMIT_TARGET_MODE=vscode-claude-code`, not
`vscode-codex-chat` as documented above — the user had been actively testing
the new "Claude Code" target (see the in-progress uncommitted diff to
`ipcHandlers.js`/`clipboard.js`/`useAudioRecording.js` adding Claude Code as a
spoken target alongside Codex). `responseReadback.js`'s
`getConfiguredTargetKind()` explicitly returns `null` for
`vscode-claude-code`, and `COLLABORATOR_FEATURES.md` already documented this
as intentional ("response readback is intentionally disabled until Claude's
final-answer UI can be captured reliably"). That is almost certainly why
readback felt "spotty": it silently did nothing on every turn where the
active target was Claude Code, and only had a chance to work when the target
was Codex.

Rather than reverse-engineer Claude Code's VS Code chat panel accessibility
tree (blocked this session — the sandbox's auto-mode classifier refuses
programmatic UI Automation probing of other running windows, and refuses
reading/writing the user's global `~/.claude/settings.json`), this session
replaced UI-scraping entirely for the Claude Code target with an event-driven
push from Claude Code itself:

- **`scripts/claude-code-stop-hook.js`** (new): a Claude Code `Stop` hook
  script. Claude Code invokes it once per finished turn (after all tool
  calls), passing hook JSON on stdin that includes `transcript_path`. The
  script reads that JSONL transcript, finds the last assistant message that
  has real text content, and POSTs `{ text }` to
  `http://127.0.0.1:<port>/v1/readback/claude-code-response` using the
  port/token from `~/.openwhispr/cli-bridge.json`. Fails silently (exits 0)
  if OpenWhispr isn't running or the transcript/bridge file is missing — it
  must never block or error out a real Claude Code session.
- **`src/helpers/cliBridge.js`**: added the `POST /v1/readback/claude-code-response`
  route (loopback + bearer token, same auth as every other bridge route). On
  a valid `{ text }` body it broadcasts `claude-code-response-ready` to all
  renderer windows and returns 202 immediately (does not wait for TTS).
- **`src/helpers/responseReadback.js`**: exported `truncateForSpeech` for
  reuse by the bridge route, and added a per-poll debug log
  (`"Response readback poll"`, channel `clipboard`) with
  `status`/`busy`/`completionCount`/`textLength`/an 80-char preview — this is
  the instrumentation the earlier handoff asked for, to diagnose the
  still-somewhat-fragile Codex UIA path if it also misbehaves.
- **`preload.js` / `src/types/electron.ts`**: exposed
  `onClaudeCodeResponseReady(callback)`.
- **`src/hooks/useAudioRecording.js`**: refactored the "wait for mic idle,
  then speak, then re-arm always-listening" logic out of
  `readBackLatestTargetResponse` into a shared `speakTargetResponseText`
  helper, added a new `speakPushedTargetResponse(text, kind)` entry point
  that reuses it, and wired an `onClaudeCodeResponseReady` listener (gated on
  `handsFreeSpokenCommands` + `spokenFeedbackEnabled` +
  `responseReadbackEnabled`, skipped while hands-free-paused) that calls it
  with `kind: "claude-code"`. Behavior for the existing Codex/Discord polling
  path is unchanged — verified via `node --check`, `npx eslint`, and
  `npm run typecheck`, all clean.

**Important — one manual step the user has to do, not something this session
could do itself:** the sandbox blocked writing to `~/.claude/settings.json`
(global Claude Code config, outside this repo), so the `Stop` hook is not
registered yet. The user needs to add this to `~/.claude/settings.json`
(applies to every project) or this repo's own `.claude/settings.json`:

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          { "type": "command", "command": "node C:/Users/jacob/openwhispr/scripts/claude-code-stop-hook.js" }
        ]
      }
    ]
  }
}
```

Also see the "Claude Code Readback (Hook-Based)" section added to
`COLLABORATOR_FEATURES.md` for the full design and its one known tradeoff:
since the hook fires on every finished Claude Code turn everywhere (not just
ones dispatched via an OpenWhispr voice command), enabling it means *every*
Claude Code answer gets read aloud whenever hands-free readback is turned on
— including turns from typing normally in some other project.

### Next steps for whoever picks this up

1. Have the user add the `Stop` hook above to `~/.claude/settings.json`,
   then start a fresh Claude Code session (hooks are read at session start).
2. Restart OpenWhispr dev (commands below) so the CLI bridge is listening,
   then do one voice test: `command switch to Claude Code`, dictate a short
   question, let Claude Code answer, and confirm it's read aloud once the
   turn finishes and always-listening re-arms afterward.
3. Tail `.tmp-logs\openwhispr-dev.out.log` for `"Response readback pushed"`
   and `"cli-bridge"` entries to confirm the POST arrived; if it never
   arrives, check `~/.openwhispr/cli-bridge.json` exists and that the hook
   actually ran (Claude Code hook errors usually surface in its own
   transcript/output, not OpenWhispr's log).
4. The Codex/VS Code path is unchanged and still uses UI Automation polling
   — the new per-poll debug log in `responseReadback.js` only shows up with
   debug logging enabled (`OPENWHISPR_LOG_LEVEL=debug` or `--log-level=debug`);
   use it if Codex readback is still unreliable once target-switching between
   Codex and Claude Code is no longer the confounding factor.