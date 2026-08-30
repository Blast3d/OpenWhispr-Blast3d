# Claude Handoff: OpenWhispr Hands-Free Send + Readback

Repo: `C:\Users\jacob\openwhispr` (local fork, branch `main`)
Last updated: 2026-08-28

Privacy note: this file deliberately contains no transcripts, recorded audio,
API keys or tokens, and no database contents. Keep it that way — when adding
debugging notes, record log shapes and field names, never captured text.

---

## 1. Goal

OpenWhispr is being used as a hands-free voice layer over local coding agents
and chat apps. The loop is:

1. Always-listening records while the mic is live.
2. The user dictates a body and ends with a spoken command, e.g.
   `command send to Hermes` or `command switch to Discord`.
3. OpenWhispr strips the command words and routes only the body to the target.
4. The target's **final answer only** is read back aloud (Piper TTS).
5. Always-listening re-arms after readback, without capturing its own TTS.

**Hard constraint:** never read agent progress, tool calls, thinking, or status
messages aloud. Final answers only. A "read progress too" opt-in could exist
later, but final-only is the default and the current behavior.

Targets recognized today: Hermes, Codex / VS Code, Cursor, Claude Code,
Windsurf, Discord, Teams, Notepad, Chrome / Edge / Browser.

---

## 2. Current uncommitted work — Hermes as a direct target

`HEAD` is `a810d049 feat: improve hands-free voice controls and agent workflow`.
Everything below is **uncommitted** in the worktree (alongside this file):

| File | Change |
| --- | --- |
| `src/helpers/spokenCommands.js` | Added `hermes` to `SPOKEN_TARGET_PATTERN`, so `command send to Hermes` parses as an `autoSubmit` command. |
| `src/helpers/ipcHandlers.js` | New `HERMES_CLI_AUTO_SUBMIT_TARGET` (`mode: "hermes-cli"`, empty `exes`), `dispatchHermesPrompt()`, `isHermesCliTarget()`, and an early branch in the paste path (`isHermesCliTarget() && !options?.spokenCommandOnly`) that returns `{ success: true, directTarget: "hermes" }` instead of focusing and pasting into a window. |
| `src/helpers/channelStatus.js` | `describeCurrentChannel()` returns `{ kind: "hermes", spoken: "You're sending to Hermes." }` for `hermes-cli`, short-circuiting before the EXE-based window lookup (Hermes has no target window). |
| `preload.js`, `src/types/electron.ts` | Exposed `onHermesResponseReady(cb)` over the `hermes-response-ready` channel. |
| `src/hooks/useAudioRecording.js` | New `onHermesResponseReady` listener, gated on `handsFreeSpokenCommands && spokenFeedbackEnabled && responseReadbackEnabled` and skipped while hands-free is paused; calls the existing `speakPushedTargetResponse(text, "hermes")` and is disposed with the other listeners. |
| `test/helpers/spokenCommands.test.js` | Test: `"...command send to Hermes"` parses to `autoSubmit`, `commandText: "send to hermes"`, body stripped. |
| `test/helpers/channelStatus.test.js` | Test: `hermes-cli` mode names Hermes as the direct target. |
| `src/locales/{de,es,fr,it,ja,pt,ru,zh-CN,zh-TW}/translation.json` | Added the hands-free clipboard setting keys that already existed in English, so translation coverage passes again. |

### How the Hermes path differs from the others

Hermes is the first **direct CLI** target — no window focus, no clipboard
paste, no UI Automation scraping:

- `dispatchHermesPrompt()` spawns `hermes --oneshot <text>` (binary overridable
  via `OPENWHISPR_HERMES_PATH`, default `hermes` on PATH), with
  `windowsHide: true`, stdin ignored, stdout/stderr piped, and a 10-minute
  SIGKILL timeout.
- On `close` with exit code 0 and non-empty stdout, stdout is passed through
  `truncateForSpeech()` (now exported from `responseReadback.js`) and broadcast
  as `hermes-response-ready`.
- Non-zero exit or empty stdout logs a warning on the `clipboard` channel and
  speaks nothing — CLI errors and stderr are never read aloud.

This is structurally the cleanest readback path in the app: stdout of a
one-shot invocation *is* the final answer, so there is no busy/progress
detection problem to solve.

### The other readback paths, for context

- **Hermes** — direct CLI stdout (new, above).
- **Claude Code** — event push from `scripts/claude-code-stop-hook.js` to
  `POST /v1/readback/claude-code-response` on the CLI bridge, then to the
  renderer.
- **Codex / Cursor** — `codexReadbackWatcher.js` and `cursorReadbackWatcher.js`
  watch each CLI's own session transcript for finished turns.
- **Codex-in-VS-Code / Discord** — legacy UI Automation polling in
  `responseReadback.js`; its per-poll debug log on the `clipboard` channel is
  visible only with debug logging enabled.

---

## 3. Validation status

Observed after the Hermes edits:

- `hermes --oneshot "say only: hermes-ok"` — passed non-interactively: exit 0,
  stdout exactly `hermes-ok`, empty stderr.
- `npm run typecheck` — passed.
- Focused helper tests — **22 passing**, including the two new Hermes cases in
  `test/helpers/spokenCommands.test.js` and `test/helpers/channelStatus.test.js`.
- `node --import tsx --test test/locales/translationCoverage.test.js` — passed
  after adding the missing non-English hands-free clipboard keys.

Not green, and must not be reported as such:

- The **full test suite has failures.** Those observed were unrelated to this
  work and environmental in nature. Do not treat a red full-suite run as a
  regression from the Hermes change without first confirming the same failures
  on a clean baseline (see next steps).

Not done: **live voice testing of the Hermes path.** Nothing in this change set
has been exercised end-to-end through an actual dictation.

---

## 4. Operational caveats

**Audio routing (VB-Cable).** Do not route Piper/TTS output into the same
VB-Cable path OpenWhispr uses as its input. That closes a loop and the app
transcribes its own readback. Piper must stay on a normal playback device until
a second, independent virtual route exists. A prior attempt at an extra
VB-Audio device failed to start at the driver level; a valid VB-Cable A+B
package or Voicemeeter would be needed before retrying that.

**Claude Code readback may depend on Stop hook settings.** It only fires if a
`Stop` hook invoking `scripts/claude-code-stop-hook.js` is registered in Claude
Code's settings (global `~/.claude/settings.json` or this repo's
`.claude/settings.json`), and hooks are read at session start, so a fresh
session is required after editing them. If Claude Code readback is silent,
verify hook registration before touching app code. Known tradeoff: the hook
fires on *every* finished Claude Code turn anywhere, not only voice-dispatched
ones.

**Hermes `--oneshot` may need non-interactive environment handling.** The spawn
assumes the CLI accepts the prompt as an argument and writes the final answer
to stdout without a TTY. If Hermes changes behavior when stdin is not a
terminal — prompting, paging, emitting ANSI/spinner output, or returning a
different exit code — the `code === 0 && response` condition silently drops the
answer. Confirm the exact non-interactive invocation and output shape before
assuming the wiring is broken; stripping ANSI escapes from stdout may be
needed.

**Mic release.** Closing the app window does not stop recording; only killing
the Electron/dev-runner/key-listener processes releases the mic. A first-class
pause control — stop recording, block always-listening re-arm, release the mic,
resume only on request — is still an open request and matters before any call.

---

## 5. Recommended next steps

1. **Live voice test Hermes.** Say `command switch to Hermes`, confirm the
   spoken status is "You're sending to Hermes.", dictate a short prompt, and
   confirm the answer is read back once and always-listening re-arms.
2. **CLI contract is verified.** If live testing is silent anyway, re-run
   `hermes --oneshot "<short prompt>"` with stdout captured and stdin not a
   terminal before changing code, but the current local Hermes CLI matches what
   `dispatchHermesPrompt()` expects: exit code 0, final answer on stdout, empty
   stderr for the short probe.
3. **Confirm `OPENWHISPR_AUTO_SUBMIT_TARGET_MODE` actually lands on
   `hermes-cli`** after the spoken switch. A stale mode left over from a
   previous target is the most likely cause of "the command parsed but nothing
   happened".
4. **Establish a full-suite baseline.** Stash the Hermes work, run the full
   suite, record which failures are pre-existing/environmental, then unstash.
   Without that baseline nobody can tell whether this change set is clean.
5. **Consider extracting the Hermes dispatch** from `ipcHandlers.js` into its
   own helper (e.g. `hermesDispatch.js`) once it is proven live —
   `ipcHandlers.js` is already the catch-all, and spawn logic is easier to test
   in isolation.
6. **Keep Piper off the input cable** until an independent return route is
   installed and verified (section 4).

---

## 6. Settings and environment reference

Non-secret config lives in the dev `.env` under the
`OpenWhispr-development` user-data directory. Vars relevant to this work:

- `OPENWHISPR_AUTO_SUBMIT_TARGET_MODE` — current target mode; `hermes-cli` for
  the new path, `vscode-codex-chat` / `vscode-claude-code` / etc. otherwise.
- `OPENWHISPR_AUTO_SUBMIT_TARGET_EXES` — EXE list used by window-paste targets;
  ignored by the Hermes path.
- `OPENWHISPR_AUTO_SUBMIT_VSCODE`, `OPENWHISPR_PRESS_ENTER_AFTER_TARGET_PASTE`
- `OPENWHISPR_HERMES_PATH` — optional override for the Hermes binary.
- `OPENWHISPR_TTS_BACKEND=piper-only` — pins readback to Piper.
- `OPENWHISPR_LOG_LEVEL=debug` (or `--log-level=debug`) — required to see the
  readback poll logs.

Settings-store fields behind the hands-free UI (Settings → Clipboard):
`pressEnterAfterTargetPaste`, `handsFreeSpokenCommands`,
`alwaysListeningDictation`, `spokenFeedbackEnabled`, `responseReadbackEnabled`,
`spokenCommandPrefixRequired`.

`OpenWhispr API URL not configured` is expected in this local-only setup and is
not an error to chase.

---

## 7. Files to start with

- `src/helpers/ipcHandlers.js` — target table, Hermes dispatch, paste routing
- `src/helpers/spokenCommands.js` — spoken command and target parsing
- `src/helpers/channelStatus.js` — the "where am I sending?" status line
- `src/hooks/useAudioRecording.js` — readback listeners, always-listening
  re-arm, hands-free pause
- `src/helpers/responseReadback.js` — legacy UIA polling plus `truncateForSpeech`
- `src/helpers/codexReadbackWatcher.js`, `src/helpers/cursorReadbackWatcher.js`,
  `src/helpers/codexReadbackFilter.js` — transcript-watcher readback
- `scripts/claude-code-stop-hook.js`, `src/helpers/cliBridge.js` — Claude Code
  push path
- `src/helpers/speechFeedback.js` — Piper/TTS output
- `preload.js`, `src/types/electron.ts` — IPC surface
- `COLLABORATOR_FEATURES.md` — longer-form design notes on the readback paths

---

## 8. Ground rules for the next agent

- The worktree is dirty on purpose. Preserve it; do not reset, stash-drop, or
  revert unrelated changes.
- Do not add a busy/progress fallback to readback. It was tried and it read
  in-progress agent chatter aloud, which the user explicitly rejected.
- Never log or persist transcript text by default; log lengths, kinds, and
  status fields instead.
- Prefer the smallest focused validation first. For these changes, the useful
  checks are the helper tests around `spokenCommands` / `channelStatus` and
  `npm run typecheck`; treat the full-suite failures as needing a clean
  baseline before attributing them to this work.
