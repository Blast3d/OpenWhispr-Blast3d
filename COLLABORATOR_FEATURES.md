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
- `command switch to <alias>` after Discord is the current target — e.g. `command switch to Discord`, then `command switch to Manny`. Opens that approved person's Discord conversation. Does not send.
- `command message <alias>` — same open-only path, and it may switch the target to Discord first. A following body is discarded until draft-review-confirm exists. Single-word aliases only.

  **Safety gates.** A real message was once sent to a stranger named "Dax" because Discord's Ctrl+K search matches every server member, not just people you DM. The current path never uses Ctrl+K or a user token:

  1. **Approved contacts file** — `<alias>` must exist in Git-ignored `contacts.local.json` (see `docs/grill-with-docs/contacts.example.json`). Each Discord entry needs a real snowflake `userId`. Optional `channelId` opens the DM directly.
  2. **Protocol open by ID** — OpenWhispr asks the official Discord desktop app to open `discord://-/channels/@me/<channelId>` or `discord://-/users/<userId>` (the same as clicking a discord:// link). Display-name guessing is not used.
  3. **Open only** — nothing is pasted or sent. The app speaks `Discord: <alias> open. Nothing was sent.`

  Placeholder IDs such as `REPLACE_WITH_MANNY_DISCORD_USER_ID` are refused. Enable Discord Developer Mode, right-click the person → Copy User ID, and optionally right-click the DM → Copy Channel ID, then put those values in `contacts.local.json`.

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

For how this loop survives idle periods and transient un-startable states, see "Always-Listening Reliability" below.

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

- Codex/VS Code: read only the final answer, not progress/tool/thinking messages. **No longer UI-Automation polled** — see "Codex Readback (Session-Transcript Watcher)" below. The old polling path is still in `responseReadback.js` but `getConfiguredTargetKind()` now returns `null` for both VS Code target modes, so it never runs for them: it never reliably detected either target's "done" state, and its 5-minute timeout held always-listening open on every miss, which felt like dictation randomly hanging until the hotkey was pressed again.
- Claude Code/VS Code: paste/send is supported. Readback does **not** use UI Automation (Claude's chat UI doesn't expose a reliable "done" marker to scrape). Instead, a Claude Code `Stop` hook pushes the turn's final answer straight to a running OpenWhispr instance over the existing CLI bridge — see "Claude Code Readback (Hook-Based)" below. This is more reliable than scraping and is the reason Claude Code readback used to be disabled.
- Discord: read the latest visible reply from someone else

Do not change the default to read Codex progress messages. The user explicitly wants final-only readback unless a separate future setting is added.

### Codex Readback (Session-Transcript Watcher)

Codex CLI — the engine behind VS Code's "Codex" chat panel — writes every session to a JSONL rollout file under `~/.codex/sessions/**`, and appends a `task_complete` event containing the turn's exact final answer (`last_agent_message`) the moment the turn finishes. That is an authoritative "done" signal from the agent's own event stream, so there is nothing to guess at.

`src/helpers/codexReadbackWatcher.js` watches that directory (recursive `fs.watch`, 150 ms debounce because a write burst fires many events), tracks a byte offset per file so it only reads what was appended, and broadcasts `codex-response-ready` with the answer text. `useAudioRecording.js`'s `onCodexResponseReady` listener speaks it under the same setting gates as the Claude Code path.

Two deliberate behaviors worth knowing:

- **On first sight of a file it records the current length and reads nothing.** Otherwise restarting OpenWhispr would replay every old session aloud.
- **It reads every Codex turn that finishes**, from any project — not just ones OpenWhispr dispatched. Same tradeoff as the Claude Code hook, and the same open question (see "Known Issues").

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

## Speech Cleanup Before Readback

Agent answers are written to be *read*, not *heard*. Windows SAPI reads their punctuation literally, so an unfiltered readback said things like "asterisk asterisk", "grave", "s r c slash helpers slash clipboard dot j s", and — the one that prompted this work — "grave r grave n", from literal `` `r`n `` PowerShell escapes that leak into text (there are still some visible in `docs/grill-with-docs/idea-backlog.md`). Heard through a headset this is unusable noise.

`src/helpers/speechTextSanitizer.js` is a pure module that turns written text into spoken text. It exports two functions:

**`toSpokenText(text)`** — applied to everything before it reaches TTS:

| Removed / rewritten | Result |
| --- | --- |
| Literal `` `r`n `` and `\r\n` escapes | a sentence break |
| Backticks, `**bold**`, `_italic_`, `##` headings, blockquotes | the words alone |
| `src/helpers/clipboard.js` | `clipboard.js` (last segment only) |
| Fenced code blocks | one short "Code block." marker, deduplicated |
| `Risk:` / `Severity:` / `Confidence:` / `Status:` lines | dropped entirely |
| `---`, `***`, `...`, table pipes, emoji | dropped |
| `[the docs](https://…)`, bare URLs | "the docs" / "link" |
| ` - `, em dash, en dash | a comma pause |
| ANSI escape sequences | dropped |
| `snake_case` | `snake case` (separated, not deleted) |
| Leading `--` / `-` on CLI flags | dropped (`--force` → "force") |

**`humanizeHandle(handle)`** — applied only to the Discord *author* field, where punctuation density is worst: strips a leading `@`, drops the `#1234` discriminator, and turns `._-` into spaces. `@big_rig-manny#1234` becomes "big rig manny". It is deliberately not applied to message bodies, where `@` and `#` may carry meaning.

**Deliberately preserved**, because the punctuation carries meaning: `50/50`, `60/40`, `24/7`, `and/or`, `v1.8.3`, `10:30`, and hyphenated words like `push-to-talk`. Only path-shaped slashes collapse. Short confirmations like `Docked.`, `Sent.`, and `Paused.` pass through untouched — per the grill doc those are how the user knows the answer registered.

Wired in at two choke points, so every readback path is covered:

- `speechFeedback.js`'s `normalizeSpeechText()` — the single funnel for every `speak-text` IPC call. It runs *before* the whitespace collapse, because the sanitizer needs line structure to tell a heading from a bullet from a code fence.
- `responseReadback.js`'s `truncateForSpeech()` — so the 2500-character speech budget is spent on words rather than on markup that is about to be discarded. `codexReadbackWatcher.js` also calls this; the function is idempotent, so double-sanitizing is harmless (there is a test pinning that).

Tests: `test/helpers/speechTextSanitizer.test.js` (27 cases, `node --test`).

**One bug worth remembering** if these rules get extended: the first implementation matched a lone `` `n `` as a leaked escape, which also matched the opening backtick of inline code — `` `npm test` `` was read aloud as "pm test". Only *paired* escape forms are now matched unconditionally; single-character forms expand only in text with no real line breaks. Two regression tests cover it.

## Always-Listening Reliability

Always-listening used to go deaf after sitting idle and need a manual restart. Two compounding bugs in `useAudioRecording.js`:

1. **The re-arm timer gave up silently.** When it fired and the AudioManager snapshot was momentarily un-startable (a stop still settling, a transcription in flight, a capture stuck at `isRecording`), it returned with no retry and no timer pending. One bad sample ended always-listening for the rest of the session.
2. **A capture that never hears speech was never stopped.** The hands-free auto-stop only begins evaluating silence *after* speech has started, so an unattended session held a single `MediaRecorder` open indefinitely, accumulating silence. If the OS killed the mic track underneath it, nothing noticed — and bug 1 then made the failure permanent.

`src/utils/alwaysListeningWatchdog.ts` (pure, tested in `test/utils/alwaysListeningWatchdog.test.js`) holds both policies:

- **`resolveRearmAction(state, attempt)`** — returns `start` / `retry` / `give-up`. An un-startable state now retries every 1.5 s for up to ~2 minutes, which outlasts any legitimate transcription or stop, before abandoning with a logged warning. A missing snapshot (renderer reload) is treated as retryable, not fatal.
- **`shouldRecycleIdleCapture({ recordingAgeMs, speechDetected })`** — cancels a capture that has run 2 minutes without ever crossing the speech threshold, which bounds memory and re-acquires a fresh mic track. It never touches a capture that has heard speech, since that audio is a real utterance.

Note the device-level failure mode (mic unplugged, device rotated, track muted) was already handled separately by `ActiveMicRecoveryController` in `src/helpers/activeMicRecovery.js`. The watchdog covers the *state-machine* failures that controller cannot see.

## Platform Notes

The current focus/readback implementation is mostly Windows-specific:

- Windows TTS uses PowerShell/System.Speech/SAPI.
- VS Code/Codex focus/readback and VS Code/Claude Code focus use Windows UI Automation.
- Discord readback also uses Windows UI Automation.

On macOS, these features should fail gracefully or be ported separately using macOS Accessibility/AppleScript/JXA. A safe first Mac patch is to add spoken feedback using `/usr/bin/say` while leaving Codex/Discord readback disabled until it can be implemented reliably.

## Known Issues and Open Questions

Current state of the rough edges. `docs/grill-with-docs/idea-backlog.md` is the running checklist and the source for several of these; the numbers below refer to its items.

### Verified working

- **Claude Code readback** — confirmed clean at the headset after the speech-cleanup work above. The literal-punctuation noise is gone.

### Unverified / needs a real test

- **Codex readback after speech cleanup.** The Claude Code path is confirmed; the Codex watcher path has not been heard end-to-end since the sanitizer landed. Both funnel into the same `speakText`, so it should behave, but it is untested at the headset.
- **The always-listening idle fix.** Needs a genuine multi-minute idle to confirm. The recycle only triggers after 2 minutes of unbroken silence, so it cannot be observed quickly.
- **Discord DM open by ID.** Protocol open is implemented; it still needs a headset test after real snowflake IDs are in `contacts.local.json`. If only `userId` is set, Discord opens the profile and OpenWhispr tries to click Message.

### Known tradeoffs (working as designed, but worth revisiting)

- **The idle recycle leaves a sub-second mic gap** roughly every 2 minutes of silence. Speech starting exactly at that moment could clip a first syllable. `IDLE_CAPTURE_RECYCLE_MS` is the single constant to tune.
- **Readback reads every finished agent turn**, not only voice-triggered ones (backlog 6). Neither the Claude Code hook nor the Codex watcher knows which turns came from OpenWhispr. The grill doc's decision is to keep it this way for now; the eventual fix is voice-turn correlation — assign a `voiceTurnId` before dispatch, record target/timestamp/prompt hash, and accept pushed readback only inside a correlation window.
- **`humanizeHandle` turns dots into spaces**, so `manny.dev` is spoken "manny dev". Open question whether the literal handle is better for identifying who is talking.
- **Bare single-dash flags lose the dash** — `-v` is spoken "v". Fine for `--force`, possibly confusing for a lone short flag.

### Open bugs and gaps

- **Soft pause reliability (backlog 2).** Unresolved: whether soft pause hangs after sitting too long, or after switching between Claude Code, Codex, Cursor, and Discord. The always-listening watchdog may or may not have addressed the underlying cause — it was found by code inspection, not by reproducing the reported hang.
- **No hard mic suspend (backlog 1).** `command pause` is soft: it keeps the mic open so `command unpause` can be heard. There is no mode that releases the microphone for a call. Headset mute is the current workaround.
- **Discord send is still disabled (backlog 4, 16, 17, 18).** The first slice only opens an approved DM. Draft-review-confirm — read the recipient and body, then require `send it` / `command confirm send` — comes next. Teams should require this every time.
- **Contacts live in `contacts.local.json` (backlog 5).** Spoken aliases map to Discord snowflake IDs. Placeholder IDs are refused. Channel ID is optional but opens the DM more reliably than the user-profile URL.
- **SAPI is robotic (backlog 8).** The wanted direction is a swappable TTS backend using free/local voices (Piper, Kokoro, or Windows neural voices) — explicitly not a paid cloud voice API. `speakText()` is the natural seam.
- **No voice workflow diagnostics (backlog 10).** There is no single view showing current target, mic state, pause state, readback state, and last command decision. Debugging currently means reading `clipboard`-channel debug logs.
- **Windows-only.** Everything in this document — TTS, target focus, readback, DM matching — is Windows-specific. macOS would need Accessibility/AppleScript equivalents; `/usr/bin/say` is the cheap first step for spoken feedback.

## Files to Inspect

Start with these files when changing this workflow:

- `src/hooks/useAudioRecording.js` — recording lifecycle, spoken commands, always-listening, both readback listeners
- `src/helpers/ipcHandlers.js`
- `src/helpers/clipboard.js` — target focus, paste/send, Discord protocol open
- `src/helpers/approvedContacts.js` — `contacts.local.json` alias → ID resolution
- `src/helpers/discordDesktop.js` — Discord launch path and `discord://` URLs
- `src/helpers/spokenCommands.js` — trailing/prefix spoken command parser
- `src/helpers/speechFeedback.js` — the single TTS funnel
- `src/helpers/speechTextSanitizer.js` — written text to spoken text
- `src/helpers/responseReadback.js` — Discord UIA polling, `truncateForSpeech`
- `src/helpers/codexReadbackWatcher.js` — Codex session-transcript watcher
- `src/utils/alwaysListeningWatchdog.ts` — re-arm retry and idle-capture recycle policy
- `src/helpers/activeMicRecovery.js` — device-level mic recovery (separate from the watchdog)
- `src/helpers/cliBridge.js` — loopback HTTP bridge the Claude Code hook posts to
- `scripts/claude-code-stop-hook.js`
- `src/components/SettingsPage.tsx`
- `src/stores/settingsStore.ts`
- `src/types/electron.ts`
- `src/locales/en/translation.json`

Keep edits narrow. This is a working personal workflow, so preserve existing Windows behavior while improving portability or reliability.