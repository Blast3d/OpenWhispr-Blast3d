# OpenWhispr fork user manual

This guide covers the Windows hands-free workflow in `Blast3d/OpenWhispr-Blast3d`.
The [fork inventory](../COLLABORATOR_FEATURES.md) identifies additions that
upstream installers may lack. For optional Away calls and Busy delivery, see
[completion notifications](COMPLETION_NOTIFICATIONS.md).

## Mission Control

Start OpenWhispr. In VS Code run **OpenWhispr: Open Control Panel** and open
**Mission Control**. To keep it on a second monitor, select only the Control Panel tab,
click **Float Control Panel in New Window** in its title bar and drag the
window to the other display. Snap or maximize it there. Use **Dock Control
Panel in Main Window** to return it. Keep the desktop panel minimized or in
the tray and use **Fill pane** so Mission Control adapts to the floating window.
Both windows use the same running session. [More about the extension](../tools/vscode-voice-visualizer/README.md#keep-mission-control-on-a-second-monitor).

Choose a run at the top. **Latest run** follows new activity. Opening Workshop
pins the current run to keep a new run from replacing a proposal in progress.
You can switch back to **Latest run** after leaving Workshop. The active
project, run lead, detected foreground app and voice target are separate.
Check the target before dictating if the panel warns about a mismatch.

- **Overview** shows workers, pending questions, project status, allowance
  and Brain records. Select a worker to inspect it. Use **Edit layout** to
  rearrange, resize, dock or hide panels and save a named layout. Click a
  dashboard shortcut for details. Use the search button or Ctrl+K inside the
  panel to find tasks, memories, notes, transcripts, settings and pages.
- **Workshop** lets you add proposals, score effort and risk, vote, and
  arrange a simple mockup. Review the displayed prompt and Chat destination
  before requesting an AI idea. It includes the topic, project and existing
  idea titles. To compare another provider, change Chat settings and reopen
  Workshop. Choose a winner, edit the brief and acceptance criteria, confirm
  your review and select **Create task draft**. Drafts stay local to the
  project. Copy a brief into a worker request when ready to assign work.
- **Routines** saves a named sequence of up to eight available steps. For
  example, choose a run, apply a saved layout, check allowance and read
  blockers. The last navigation step determines which page opens. Try the
  routine with its play button before calling it by voice.
- **Briefing** shows recent changes and unresolved issues. **Mark caught up**
  sets a separate starting point for each run. **Read aloud** uses local
  speech when spoken feedback is available.
- **Memory** plays back a timeline. A newer source timestamp suggests a
  review. It cannot establish whether the advice has changed. **Compare
  locally** looks for recurring topics across approved OpenWhispr and
  Orchestrator records. It does not save new links. Compare results for
  tasks with and without supplied memories as observations, not proof that
  memory caused a difference.
- **Team** shows project scorecards and a what-if forecast. Enter proposed
  work weights to see the projected distribution. Saved team targets stay
  unchanged. Missing cost or correction data stays unknown.
- **Map** shows recorded task dependencies. Add local annotations to explain
  missing relationships. These annotations leave the scheduler unchanged.

### Voice commands for Mission Control

Keep the control panel open and Hands Free listening. Use the full command.

| Say | Result |
| --- | --- |
| `Clanker open mission control` or `Clanker open workshop` | Open the corresponding Mission Control tab. |
| `Clanker search workspace routing` | Search for “routing”. |
| `Clanker run routine coding session` | Run your saved “Coding session” sequence. |
| `Clanker what did I miss` | Open and read the briefing for the selected run. |
| `Clanker give me the short version` | Read the opening two sentences, up to 60 words. |
| `Clanker go back two sentences` | Rewind from the estimated speech position. |
| `Clanker skip the code` | Replay the response without recognized Markdown code. |
| `Clanker continue where you stopped` | Resume near the last estimated sentence. |

The last four commands require an eligible agent response and enabled
readback and spoken feedback. The position is estimated from playback timing.

## Orchestrator workspace

Open **Workspace** in the control-panel sidebar. If the app is already open,
use that window to keep the same profile and dictation session.
In narrow panels, select the current page name to switch pages. Escape closes
the menu. To find a memory, open **Memory**, choose the project and search
from **Overview**. Choose **Relationships** (**Map** in compact mode) to see
approved connections. Open **Review suggestions** to inspect proposed links.
When background scans are enabled, eligible pairs from that project can be
sent to JEV for a paid review. You can disable scans in the same panel.

The Windows checkout also includes [Open Workspace.cmd](<../Open Workspace.cmd>).
This launcher defaults to the staging profile and uses the built renderer.
Run `npm.cmd run build:renderer` from the prepared checkout if
`src/dist/index.html` is missing or out of date.

The first visit starts or reuses the local Agent Orchestrator service.
If the page fails to open, check that Agent Orchestrator is installed under
`%USERPROFILE%\Documents\Agent-Orchestrator` or that
`OPENWHISPR_RELAY_ORCHESTRATOR_ROOT` points to its folder. Choose **Retry**.

- **Orchestrator** shows active runs. Expand **Run settings** to change the lead
  or automatic startup. **Lead for new runs** selects ASTRA, Sol,
  Claude, Neon or Carbon. **Automatic orchestration** controls whether substantial
  work can start a run automatically. Switching it off leaves existing runs
  and manual starts available.
- **Tasks** opens the review inbox. **Memory** opens Brain search and review
  for a project. **Usage** shows provider activity and allowance.
- **More** opens Contributions, Experiments, System map, Skill packs, Jev and
  Team mix. **Team mix** sets the target shares of accepted work and the
  worker model tiers. Choosing a Google worker tier leaves the lead unchanged.

The optional voice target uses a separate gateway. From the Agent Orchestrator
folder, run `python orchestrator.py voice serve --worker codex`, substituting
`neon` or `carbon` for a specific Gemini worker. Then say **Clanker switch to
orchestrator**. In Antigravity, the workspace MCP connection can also check
the desktop app, read a note you identify or save a note you request.

### Choose skills for one task

1. Open **Workspace → More → Skill packs**, select the `openwhispr` project
   and enter the task. The catalog lists skills allowed for that project.
   A selection here leaves your editors' installed skills alone.
2. Choose **Start manual plan** to work locally or **Ask JEV for a suggestion**.
   JEV can make up to two billed requests, first to choose a pack and then to
   suggest a skill. You decide what to include.
3. Choose one to three skills. Use **Preview selection** to read the full
   instructions. They must fit within 24 KiB including headings. Enter your
   reviewer name and a note explaining why they fit (at least four words and
   20–1,000 characters). Choose **Review and load**.
4. Use **Copy loaded context** to give the instructions to a coding agent, or
   choose a worker and press **Send once** to start a separate run with that
   provider. Project recall may incur JEV charges. A worker on this page can
   propose edits but has no tools to apply them. After reading the answer,
   you can accept it and separately record whether the skills helped.

To use the voice gateway, start it and select the Orchestrator target as
described above. Choose **Copy OpenWhispr request**. When the
[recipient status](#voice-recipient-and-capture-safety-status) shows
**New request → Orchestrator**, expand **Use a reviewed skill plan** above the
workspace, paste the whole request and choose **Send reviewed plan**. The
gateway uses its configured worker. The admission ID confirms receipt. A
repeat submission of the same plan uses the same request ID. **Send once**
on the Skill packs page uses a separate route, so choose only one.
If the task or catalog changed, create and review a fresh plan. See
`docs/skill-packs.md` in Agent Orchestrator for the command-line workflow.

## Find what you need

- [Orchestrator workspace](#orchestrator-workspace)
- [Choose skills for one task](#choose-skills-for-one-task)
- [Browse older dictations](#browse-older-dictations)
- [Voice recipient and capture safety status](#voice-recipient-and-capture-safety-status)
- [Start and use dictation](#start-and-use-dictation)
- [Record the development terminal](#record-the-development-terminal)
- [Choose speech, cleanup, and readback models](#choose-speech-cleanup-and-readback-models)
- [Spoken commands](#spoken-commands)
- [Home and Away audio](#home-and-away-audio)
- [Set up Discord contacts and messaging](#set-up-discord-contacts-and-messaging)
- [Read agent replies and Discord messages](#read-agent-replies-and-discord-messages)
- [Open dashboards from the Voice Visualizer](#open-dashboards-from-the-voice-visualizer)
- [Use the separate VR prototype](#use-the-separate-vr-prototype)
- [Record meetings and save a text document](#record-meetings-and-save-a-text-document)
- [Stop the app completely](#stop-the-app-completely)
- [Recovery and troubleshooting](#recovery-and-troubleshooting)
- [Private data and safe updates](#private-data-and-safe-updates)

## Browse older dictations

The October 9, 2026 source update adds **Search dictation text**, **Date range**,
**Load older results**, and **Newest results** to History. Search matches literal
text, including `%` and `_`; it searches saved dictations beyond the visible page.
The existing discarded-recording toggle combines with these filters. Deleted
dictations remain excluded.

Each page contains at most 50 results, ordered by timestamp and ID. Continue
loading older pages past 500 results: the screen keeps a window of at most 500
rows and shows a notice when newer rows leave that window. **Newest results**
returns to the first page with your current filters. Changing a filter starts
again at the newest matching page. A page that finishes after a filter change
cannot replace the newer results.

**Today** uses the computer's local calendar day. **Last 7 days** includes today
and the preceding six local calendar days. **All dates** removes the date filter.
These filters affect browsing; they do not change retention or saved audio.

## Voice recipient and capture safety status

When Orchestrator is the send target, the status strip shows whether the next
voice submission starts a new OpenWhispr request or answers the one pending
question. An answer preview includes the question text, request ID and question
ID. More than one question blocks voice submission; review the pending requests
until one question remains. The recipient is checked again when submitting, so
a preview is current information rather than a reservation of that question.

After a matching successful gateway admission, **Copy admission ID** copies only
that request ID. Admission means the gateway accepted the request; final replies
arrive separately. Failed or uncertain admission responses expose no new copyable
receipt. The receipt stays in this app session and does not resend a task.

Governed hands-free captures show their remaining safety time and memory in the
status strip. The existing limits remain 30 minutes and 64 MiB. The countdown is
separate from quiet-interval completion and does not trigger sending. At a safety
pause, the recovery notice now identifies **Duration limit (30 minutes)** or
**Memory limit (64 MiB)**. Read the recovery location or save-failure instructions,
then use Retry or the dictation hotkey as directed. Captured audio is preserved
through the existing recovery path and is not transcribed or sent by this pause.

In **Settings > General > Audio profile**, **Check Home microphone** and **Check
Away microphone** inspect the currently available input names. A check reports
zero, one or multiple prefix matches, hidden names, or unavailable device access.
Use the existing permission controls if names are hidden, and the microphone
selector if matches are ambiguous. Use the Home/Away buttons to activate a
profile. A name match does not verify audibility or an active Discord call.

These additions are validated with automated database, state, capture and renderer
fixtures. The normal voice app was not restarted for this update. Load the source
through your usual development launch when you are ready; real microphone,
spoken-command and audible-readback confirmation remain separate checks.

## Start and use dictation

1. Start your existing fork build. To run this checkout with logs visible in a
   VS Code PowerShell terminal, use:

   ```powershell
   Set-Location C:\Users\jacob\openwhispr
   npm.cmd run dev
   ```

   Leave that terminal open. Startup scripts can build native helpers and download
   required assets. Do not launch a second copy while another session is running.

   The Windows Control Panel shows the project and the chat or app in focus at
   startup. When the panel takes focus, it shows the focus detected before
   OpenWhispr opened. With **Hands-free spoken commands** and **Spoken feedback**
   enabled, the greeting reads both fields once per launch and uses the
   selected readback voice. With **Automatic orchestration** on, OpenWhispr
   also checks recent public technology feeds and asks Agent Orchestrator for
   one coding idea, one app idea and one news topic. This uses one small Grok
   request from the existing allowance. The request includes public titles,
   publisher names and excerpts. It excludes your chats, focus details and
   dictation. The ideas wait for a free audio turn. You can interrupt them
   with the usual readback key.

   OpenWhispr saves the suggestions, source links and playback status in
   `startup-ideas.json` in your local profile. For development, look in
   `%APPDATA%\OpenWhispr-development`. If research is unavailable or a set
   repeats an earlier idea, you still get the greeting and no recycled list.

2. Open **Settings > General**. Choose the correct **Audio profile** and check
   **Microphone**. Finish onboarding and microphone permissions if prompted.
3. In **Hands free and Read back**, enable **Hands-free spoken commands** and
   **Always listening**. Enable **Spoken feedback** for short confirmations.
   Keep **Require Clanker before trailing commands** enabled.
4. Start with **Press send after spoken target paste** turned off in the
   **Clipboard** settings. This lets you inspect a draft before enabling Enter/send.
5. On Windows, say `Clanker switch to notepad`. OpenWhispr brings the existing
   Notepad window forward or launches Notepad if it is closed. Wait for
   “Notepad is ready,” then dictate a short test.
6. Mute your headset, or allow the normal quiet interval, to finish the utterance.
   OpenWhispr transcribes, cleans up, and pastes it. With automatic send enabled,
   it also presses Enter. Unmute to keep dictating.

`Clanker where am I` reports the configured auto-send channel. An enabled
auto-send channel can direct dictation to a different window from the one named
in the greeting.

Always-listening retries temporary failed starts. If it stays inactive, check the
microphone, onboarding, and any safety-pause notice before using the normal
dictation hotkey shown in your settings. Do not assume that key is always Windows;
it is configurable.

### Record the development terminal

For a screen recording with filtered logs, quit the current app from its tray and
stop its development runner before starting this command in the project terminal:

```powershell
npm.cmd run dev:record
```

This runs the usual `dev` command with a display filter on both stdout and stderr.
It shows recognized event names, log levels and audio byte/chunk counters. Other
details and unrecognized output become placeholders. Addresses, ports, usernames,
paths, credentials, clipboard previews and transcript text are not passed through.
Free-form errors are hidden too; use the normal command or private logs to diagnose
them. Ctrl+C stops this launcher's development process tree. Vite's interactive
terminal shortcuts are unavailable in this mode.

Before recording, use VS Code's **Terminal: Clear** command to remove old output and
the initial shell prompt. The filter does not change existing scrollback, the shell
prompt that returns after exit, VS Code titles/sidebar, app screens, spoken readback,
or saved diagnostic logs. Frame the terminal area and use demonstration content in
the app. A whole-window capture can still show your Windows username elsewhere.

`npm.cmd run dev` starts Vite plus Electron with the development interface and live
reload. `npm.cmd start` launches Electron against `src/dist`, which needs an existing
renderer build. Both commands currently run native-helper and asset preparation.
Starting through an agent does not itself filter any output.

### Mouse button and headset mute

The fork's Windows **Page Down / mouse Back button** behavior is context-dependent:

- While recording: finish the active utterance through the normal cleanup/send
  path. This is not a system-wide microphone mute.
- While Piper is speaking: interrupt readback and re-arm dictation.
- When idle: do not rely on it as a replacement for the normal dictation-start key.

Your headset's hardware mute still supplies the usual quiet-to-send boundary.
The new recording safety limit does not shorten or replace that quiet interval.
A mouse remapped to a keyboard key by its vendor software may not emit the native
Back-button event; test the actual button, not just the keyboard Page Down key.

## Choose speech, cleanup, and readback models

These are three separate jobs. Changing one does not automatically change the others.

| Job            | What it does                                                            | Examples in this fork                      |
| -------------- | ----------------------------------------------------------------------- | ------------------------------------------ |
| Speech-to-text | Recognizes your microphone audio, including command words               | Whisper Large v3 Turbo, Parakeet, Nemotron |
| Cleanup        | Edits recognized text for grammar, fillers, repetition, and readability | Gemma or Qwen through the local LLM server |
| Readback       | Speaks confirmations and supported incoming replies                     | Piper or OpenAI for replies and alerts         |

Gemma is the user's preferred cleanup model. Select the installed Gemma entry in
the AI-model settings and separately confirm your speech-to-text selection.
“Turbo” in the Whisper model list means a transcription model, not the cleanup LLM.
Downloaded models do not become selected merely because the download finishes.

GPU acceleration can help the supported transcription backend, but does not prove
that every stage uses the GPU. First use or reloading an idle model can take longer
than a warm run. Compare the same spoken passage and the status-strip timings.
These local models do not automatically fine-tune themselves on your speech.

Cleanup happens after recognition. It cannot reliably rescue a command keyword
that the speech engine never recognized, because command handling starts from the
recognized transcript. Check the raw preview when a command fails.

### Choose a voice for replies and announcements on Windows

Save your OpenAI API key, then open **Hands Free → Readback inbox → Voice for
replies and announcements**. Choose **OpenAI (AI-generated)**. Say “Clanker
where am I” to hear your target. This setting also covers the launch greeting,
built-in command confirmations and main agent replies.

OpenAI receives the spoken text, including the app named in the greeting.
Usage comes out of your API balance. Marin reads Codex and general announcements.
Verified ASTRA turns request a British English accent. Claude Code uses Cedar
and Antigravity uses Coral. The Home or Away profile controls the output.

Names in Discord contact announcements, helper replies and call audio stay
on the local voice path. Piper also takes over when synthesis fails or the
transcript differs from the requested words. Choose **Piper (local)** to keep
all readback local.

### Piper on another computer

Piper runtime and voice weights are external assets, not guaranteed by cloning
this repository. The current helper accepts `OPENWHISPR_PIPER_PATH` (executable)
and `OPENWHISPR_PIPER_VOICE` (voice `.onnx`, with its matching configuration).
Without overrides, it checks `resources/tts/piper/piper/piper.exe` and
`resources/tts/piper/voices/en_US-lessac-high.onnx`.

An advanced custom route can use `OPENWHISPR_PIPER_OUTPUT_DEVICE`; named Home/Away
profiles pass their own output selection. Keep configuration local and restart
after environment changes. See [speechFeedback.js](../src/helpers/speechFeedback.js)
for the maintained configuration contract. A moving playback meter alone does not
prove the correct headset or remote endpoint can hear it.

## Spoken commands

With Hands Free listening, say **“Clanker, show commands”** to open a searchable
list in the desktop and VS Code visualizers. You can also click **Commands**.
Say **“Clanker, hide commands”** to close the list in both, or click **×**
in the one you’re using. Escape may be reserved for canceling dictation.

Start each command with **Clanker**. You can skip the pause after the name.

| Say                                                                | Result                                                                                                      |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `Clanker switch to codex`                                          | Select the VS Code/Codex destination.                                                                       |
| `Clanker switch to claude code`                                    | Select the VS Code/Claude Code destination.                                                                 |
| `Clanker switch to cursor`                                         | Select Cursor's supported composer.                                                                         |
| `Clanker switch to antigravity` or `Clanker focus antigravity`     | Focus the current Antigravity chat in VS Code and select it for dictation. `Clanker open antigravity` also works. |
| `Clanker switch to antigravity desktop`                            | Open or focus the standalone Antigravity app and select it for dictation. |
| `Clanker switch to orchestrator`                                   | Select the opt-in local Agent-Orchestrator gateway; start its service first.                                |
| `Clanker Cogo` or `Clanker switch to Cogo`                         | Bind the open Cogo chat in ChatGPT desktop for the next utterances (see below).                             |
| `Clanker switch to discord`                                        | Select Discord; this alone does not select a person.                                                        |
| `Clanker switch to buddy` or `Clanker buddy`                       | Open the approved Discord conversation for `buddy` and select it for the next dictation. This sends nothing. |
| `Clanker message buddy Are you available?`                         | Select that approved contact and process the supplied message body.                                         |
| `Here is my message. Clanker send to VS Code`                      | Strip the command words and route the preceding message to VS Code.                                         |
| `Clanker send now` or `Clanker finish`                             | Finish the current utterance without waiting for the ordinary quiet timeout once recognized.                |
| `Clanker where am I`                                               | Speak the configured target/contact.                                                                        |
| `Clanker clear target` or `Clanker stop auto send`                 | Clear targeted auto-submit; this is not microphone mute or app shutdown.                                    |
| `Clanker pause`                                                    | Soft-pause normal dictation while retaining command listening.                                              |
| `Clanker resume` or `Clanker unpause`                              | Resume from soft pause.                                                                                     |
| `Clanker home audio`                                               | Select the Home audio preset.                                                                               |
| `Clanker away audio`                                               | Select the Away audio preset.                                                                               |
| `Clanker stop readback`                                            | Disable agent-response readback and stop current speech. The separate Discord toggle is unchanged.          |
| `Clanker start readback`                                           | Enable agent-response readback; it does not enable Discord readback.                                        |
| `Clanker start agent readback` / `Clanker stop agent readback`     | Enable or disable agent readback, leaving Discord unchanged.                                                |
| `Clanker start discord readback` / `Clanker stop discord readback` | Enable or disable Discord readback, leaving agents unchanged. Approved-contact permission still applies.    |
| `Clanker start all readback` / `Clanker stop all readback`         | Change both readback settings. Spoken feedback and hands-free controls must already be enabled.             |

If speech recognition renders `Clanker switch to claude code` as
`Clanker switch tod code`, the command parser selects Claude Code and focuses its
VS Code composer. This exact correction requires the spoken `Clanker` prefix.
The raw command determines the target even if text cleanup changes its wording.
`Clanker switch to code` continues to select Codex chat in VS Code.

The explicit readback commands also accept `enable`, `disable`, `turn on`, and
`turn off`, and the existing `cue`/`queue` readback prefix. Generic `Clanker stop
readback` remains agent-only. If speech is playing, interrupt it with Page Down
or the Back mouse button before speaking; the microphone does not listen for a
stop command during readback. Turning a channel off keeps its unread replies
pending for later Replay.

When the command prefix is optional, use `send to buddy` or
`Clanker message buddy ...` for an approved contact. Bare phrases such as "send
it" and "I've already sent it" remain dictated text. A message that starts with
`Clanker buddy ...` keeps that recipient even when its body ends with "send it".
Ordinary references to a command, such as "Rerun the npm command again" or "Is
that command done?", also remain text.

### Cogo target

On Windows, open your Cogo chat in the ChatGPT desktop app, then say
`Clanker Cogo` or `Clanker switch to Cogo`. OpenWhispr binds the visible chat
and its Message composer. Keep that chat in the foreground while dictating.
Select Cogo again after either app restarts or the composer changes. The old
Relay command and chat title still work.

With **Press send after spoken target paste** enabled, ordinary dictation enters
the empty Cogo composer and invokes its Send button. With it disabled, text
stays as an unsent draft. OpenWhispr refuses an ambiguous or changed view, an
existing draft, or a focus change. It does not navigate to another chat, replace
your draft, or fall back to another window or the passive mailbox.

A verified UI submission means text appeared in the chat and the composer
cleared; it does not confirm cloud receipt. Cogo's actual answer confirms the
live connection. If submission is uncertain, inspect the composer/chat before
trying again: the same dictation ID is not automatically resent. `Clanker where
am I` reports desktop binding status. Saying either name without `Clanker`
remains ordinary dictation. Answer Cogo by dictating directly into this chat.

Earlier passive mailbox requests are retained and never replayed into chat.
Their existing correlated replies retain the prior readback/Replay workflow.
This desktop route needs no API key or background service and cannot wake a
closed Cogo chat.

If a held push-to-talk key reaches its safety limit or its hotkey settings are
reset mid-hold, OpenWhispr keeps the resulting transcript for recovery instead
of running a command, replacing selected text, or auto-sending while keys may
still be pressed. Release the keys and use the transcript recovery action. The
app reports whether the clipboard copy succeeded; history persistence follows
your existing retention setting and is attempted independently of delivery.

For chat auto-send, Enter now checks the same composer selected before paste.
If focus changed or the helper cannot confirm completion, inspect the composer
before sending again: text may already be pasted or sent. The app does not
automatically retry an uncertain submission.

`buddy` is an example alias, not a bundled contact. You can also use
`Clanker buddy <message>` or `Clanker switch to buddy` after adding the contact.
Subsequent ordinary utterances keep going to the pinned person until you switch
contact/app or clear the target. There is no implemented `Clanker confirm send`
approval step: automatic Enter is controlled by the paste/send setting.

Other recognized app targets include Windsurf, Teams, Notepad, Chrome, Edge, and
Browser. Recognition does not guarantee that an app is installed, its composer can
be found, or it supports incoming readback. Teams does not have the equivalent
completed approved-contact Discord workflow. Legacy Hermes support requires a
separately installed/configured runtime and is not required for this setup.
Terminal targets can execute pasted text when Enter is enabled; do not use them
for a routine messaging test.

With Codex or Claude Code selected, Windows routing prefers the editor window
you were using when dictation started. Additional VS Code windows, including
the separate Agents window, can stay open. If the first window has no matching
extension composer, OpenWhispr checks other editor windows for the selected
provider. Keep the intended editor active at capture start when several projects
are open. Terminal, source-editor, and generic Agents inputs are excluded from
Codex/Claude composer matching. If no matching composer can be focused, nothing
is pasted or submitted; the dictated text remains on the clipboard.

Voice targeting preserves an open editor's maximized or snapped layout. It only
restores the window when it is actually minimized. This main-process fix requires
an app restart after updating the checkout.

Immediate commands still depend on the speech engine producing a recognized
phrase. A contact-name-only prefix waits for the utterance boundary so it can
distinguish opening a DM from a message with a body. For a long first message,
select the person first, then dictate normally; inspect any one-utterance
contact-plus-message test before enabling automatic send.

### Answer a pending Codex question

On Windows, select Codex and keep the editor containing one open **Question**
card active. Say **`Clanker answer question`**. OpenWhispr verifies and focuses
that question's answer field. Your next dictation fills it **without pressing
Enter**; review and submit the answer yourself.

The selection is for one dictation and expires after two minutes. Repeat the
command to add another dictated part. If the question is missing, ambiguous,
changed, or expired, your dictated text stays on the clipboard. Repeat the
command after opening the intended question, or say **`Clanker switch to Codex`**
to resume ordinary chat dictation. A failed question attempt never falls back to
the chat composer.

If a paste error says question routing needs to be selected again, use that same
switch command to leave answer mode. This is a held question route, not a reason
to change Windows accessibility permissions. The observed transcription
`Clanker answered question` is also recognized as `Clanker answer question`.

This currently supports the installed Codex extension's visible async Question
card. Hidden/collapsed cards and other approval or question layouts are refused.
The main-process helper requires an app restart after updating; automated
verification does not yet establish live voice/UI success.

## Home and Away audio

Home/Away changes the microphone OpenWhispr listens to and the Piper output it
requests. It does **not** change your send target, select a Discord contact, join a
call, configure Discord, or click Voicemeeter routing buttons.

The current presets are tailored to this computer in
[audioProfiles.js](../src/helpers/audioProfiles.js):

| Profile | OpenWhispr microphone label starts with | Piper output        |
| ------- | --------------------------------------- | ------------------- |
| Home    | `Microphone (Arctis Nova Elite)`        | `Voicemeeter Input` |
| Away    | `CABLE Output`                          | `Voicemeeter Input` |

Choose the buttons under **Settings > General > Audio profile**, or use the spoken
commands above. The microphone is matched by its device-label prefix, not a
permanent device ID. If it is unavailable, the profile returns to **Custom** and
reports the missing microphone. These are fixed presets, not a profile editor;
different hardware may require a custom microphone selection or a reviewed preset
change. Do not rename devices blindly to make a preset appear to work.

### Home setup

1. Connect the Arctis headset and select **Home**.
2. In Voicemeeter, choose your actual headset playback device as hardware output
   **A1**. Enable the hardware bus on the virtual input receiving Piper.
3. Say `Clanker where am I` and confirm the spoken answer reaches your headset.
4. Dictate a short Notepad test and mute the headset to finish it.

### Away setup: phone voice through a Discord call

Away is a remote voice route, separate from sending or reading Discord text DMs.
The PC must stay awake with OpenWhispr, Discord, and Voicemeeter running. Arrange a
private call with distinct PC and phone participants that can stay connected;
OpenWhispr does not create accounts or maintain the call for you.

Install/configure [VB-CABLE](https://vb-audio.com/Cable/) and Voicemeeter on the PC
if they are not already present. VB-CABLE sends audio played into **CABLE Input**
to the recording device **CABLE Output**; the names refer to opposite ends of the
same virtual cable, not two separate cables.

Use two separate signal paths:

```text
Your phone microphone
  -> private Discord call -> PC Discord output: CABLE Input
  -> CABLE Output -> OpenWhispr Away microphone

OpenWhispr Piper readback
  -> Voicemeeter Input -> hardware A1 -> home headset
                      -> virtual B/B1 -> PC Discord input -> phone headphones
```

1. On PC Discord, open **User Settings > Voice & Video**. Set **Output Device**
   to `CABLE Input` and **Input Device** to Voicemeeter's virtual B/B1 output.
   Use explicit devices instead of Default. Discord documents these selectors in
   its [voice troubleshooting guide](https://support.discord.com/hc/en-us/articles/360045138471-Discord-Voice-and-Video-Troubleshooting-Guide).
2. In Voicemeeter, route the virtual input receiving Piper to **B** or **B1** for
   the phone return. Keep **A** or **A1** enabled too if you want to hear it at home.
   Depending on the edition/driver, Discord's corresponding recording endpoint
   can be named `Voicemeeter Output` or `Voicemeeter Out B1`.
   [VB-Audio's input/output guide](https://voicemeeter.com/quick-tips-voicemeeter-virtual-inputs-and-outputs-windows-10-and-up/)
   explains the virtual endpoints; its
   [Voicemeeter manual](https://vb-audio.com/Voicemeeter/Voicemeeter_UserManual.pdf)
   explains hardware and virtual bus routing.
3. Keep other applications off this return bus unless you intentionally want
   their audio sent into the call. Do not route incoming `CABLE Output` audio back
   to the same Discord input.
4. Select **Away** in OpenWhispr while you can still reach the PC, then speak from
   the phone. The OpenWhispr input meter should move.
5. Say `Clanker where am I`. Confirm the reply is audible on the phone and does
   not reappear as a new dictated message.
6. Dictate a Notepad test from the phone. Muting the phone microphone should make
   the incoming route quiet enough to finish the utterance. Unmute to continue.

**Never send Piper to the same CABLE Input that feeds OpenWhispr's microphone.**
That creates a feedback loop where the app transcribes its own voice. Stop the
session and correct routing if speech keeps generating more messages.

Voicemeeter's A/B buttons are output-bus selectors, not Home/Away modes. With the
Piper strip routed to both your headset and the phone return, you can keep those
buttons fixed and switch just the OpenWhispr profile. Be aware that both endpoints
can then hear readback while connected.

Use a private call containing only trusted participants. Every voice audible on
the PC's incoming call can become dictation or a command. The approved-contact
list filters text-message routing/readback; it does **not** authenticate Away
voice input. Away traffic also travels through Discord, even with local STT/LLM.

Before leaving the PC, test both directions and keep a separate remote-control
method available. Once Away listens only to the cable, your local headset cannot
issue the command to change it back. Use the phone or the profile buttons.

## Set up Discord contacts and messaging

This integration controls the Windows Discord desktop client. It does not require
a Discord bot token or a user-account token. It is not an official bot integration
or a guarantee that future Discord UI changes will remain compatible.

1. Open Discord, sign in, and open the intended person's DM once manually. Confirm
   it is the right account and that you are allowed to message them.
2. In Discord, enable **User Settings > Advanced > Developer Mode**. Right-click
   the person and choose **Copy User ID**. Copy the person's ID, not a server or
   message ID. See [Discord's ID instructions](https://support.discord.com/hc/en-us/articles/206346498-Where-can-I-find-my-User-Server-Message-ID).
3. Open OpenWhispr's **Hands Free** sidebar page and its approved-contact editor.
   Add a primary single-word alias such as `buddy`, optional alternate aliases,
   the real Discord user ID, and their display name or handle. Supplying both
   display name and handle helps match the author labels Discord exposes.
   Discord user ID and DM channel ID fields display password-style dots. Click
   the eye beside either field to reveal it; click again to hide it. Each field
   toggles independently, and saving, reloading or adding/removing a contact hides
   revealed IDs again. The real IDs and extra aliases are preserved when saving.
   Display names and aliases remain visible.
4. Optionally enter the DM channel ID if you have verified it. Leave it blank
   rather than guessing. Choose whether that contact may have messages read aloud.
5. Save. The form rejects invalid/conflicting aliases and IDs. If the file changed
   elsewhere, reload before trying again. An existing file gets a backup, whose
   path is displayed after saving.
6. With automatic Enter still off, say `Clanker buddy`. Verify the correct DM
   opens and the status strip identifies the contact. Dictate a harmless draft.
7. Only enable **Press send after spoken target paste** when you are ready for
   subsequent utterances to be sent without another confirmation.

Aliases must be unique single words, at most 32 characters, starting with a letter;
letters, numbers, apostrophes, and hyphens are allowed. Avoid command words and app
names as aliases because those have their own command meanings.

The private registry is `contacts.local.json` in the launch working directory
(this checkout when using the wrapper), or a configured
`OPENWHISPR_CONTACTS_PATH`. The editor shows the actual path. Keep that file, its
backups, and real IDs out of Git. The
[example schema](grill-with-docs/contacts.example.json) is illustrative only; its
sample identities must never be used as real recipients.

Missing, ambiguous, or unapproved contacts are refused instead of being guessed.
An app-switch command by itself is not proof of a selected person. Use
`Clanker where am I` and the visible DM before the first send.

Say `Clanker buddy` as one phrase, then pause, to open an approved contact without
a message. A repeated selection such as `Clanker buddy Clanker buddy` still only
selects that person. For `Clanker buddy Are you free tonight?`, recording waits
for the existing quiet period or Page Down/mouse Back, keeping the entire message.
Incomplete controls such as `Clanker switch to` keep listening; if the recording
ends there, OpenWhispr asks for the rest instead of treating it as a contact.

## Read agent replies and Discord messages

The Codex, Claude Code, Antigravity and Grok activity cards show worker progress
whichever model leads. Each active worker has its own little robot around the
main blob. When a job finishes or fails, its card shows the outcome and its
robot returns after a short orbit. A quiet job can still be finished.

If a card is pinned to another conversation, choose **Follow latest conversation**
on that card, or select the worker in its conversation list. Reopening the view
shows recent worker statuses silently. Turn on **Short helper summaries** if
you also want to hear newly completed helpers. The lead keeps its own voice.

Long agent replies play in consecutive chunks. Listening resumes after the full
reply and any other queued replies finish. Page Down/mouse Back still interrupts
the readback and discards the remaining chunks. Helper completions (Codex
helpers, Claude Code subagents and Agent Orchestrator workers) are silent unless
**Short helper summaries** is enabled.

Claude Code's own replies use a male voice, `en_US-ryan-high`, whenever that
Piper model is installed in `resources/tts/piper/voices/`, so you can tell Claude
leading from Codex. Set `OPENWHISPR_CLAUDE_PIPER_VOICE` to another installed
model to change it; without the model Claude uses the usual lead voice. The Ryan
model is licensed CC BY-NC-SA 4.0 (non-commercial): install it locally, and never
bundle or redistribute it.

Antigravity uses **LJ Speech (high)**, a US English female voice. To install it
on another machine, put the model and its matching `.onnx.json` in
`resources/tts/piper/voices/`. Set `OPENWHISPR_ANTIGRAVITY_PIPER_VOICE` to
use another installed model. If its model or config is missing, replies use the
usual lead voice. [Piper model download](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/ljspeech/high)

**Short helper summaries** reads the helper's name and one or two complete
sentences from its completed written reply, up to 60 words/450 characters, in
an alternate Piper voice. It uses a brief extract without sending the reply to
another model. The full report remains in the source conversation. If there is
no suitable short prose, the helper directs you to its written reply instead.
Lead replies keep their usual voice. On this setup, Cori is the Codex lead voice,
Ryan is the Claude voice, LJ Speech is the Antigravity voice and Lessac is the helper voice. Helpers share the
readback queue, so two bots finishing at the same moment take turns: the second
waits until the first summary (and any reply already playing) ends.
Page Down/mouse Back still stops all readback. Turning the helper option off
cancels helper updates alone; the main response remains queued.

This option supports Codex helpers, Claude Code subagents, and workers dispatched
under a Codex, Claude Code or Antigravity lead. OpenWhispr puts dispatched summaries
in the lead's conversation when the dispatcher can identify it. Otherwise, they
appear in a separate conversation for that run under the same lead. A Claude subagent is named
by its task description (for example "Helper Brain subsystem code audit."), a
dispatched worker by its model ("Helper Gemini worker."). Claude Code's own
background agents, such as prompt suggestions, stay silent. Selecting a
conversation also includes its direct helpers. Copied history and uncertain helper
identity are excluded. Saved helper replies retain the alternate voice when
replayed, and the helper option must be on to play them. The voice visualizer
shows every helper summary as it plays.

Helper summaries were enabled on this installation and loaded at 19:15 MDT on
September 10. A real helper completion passed through Piper playback and
microphone re-arm; hearing it through the user's selected speakers remains a
listening check.

The inbox retains its 12,000-character per-reply limit. Replies beyond that limit
say that the remaining answer is available in the source app, rather than
silently cutting off. Internal memory-citation trailers are not spoken. These
September 10 local changes were loaded by the approved 18:55 MDT restart;
microphone capture resumed. A long-answer listening check remains outstanding.

In **Settings > General > Hands free and Read back**:

- **Spoken feedback** controls short confirmations and is also needed for this
  hands-free readback workflow.
- **Read agent responses** enables supported agents' final replies and a short
  opening acknowledgment for new Codex and VS Code Claude Code requests. Later
  progress and tool details stay silent in their visualizer activity panels.
- **Read Discord messages** is independent and off by default. Enable it only
  when wanted, and allow readback for the selected contact in the editor.
- **Read clarification questions** is on by default. New structured Codex
  questions and their choices use the normal Piper/voice-visualizer playback,
  independently of final-answer readback. Progress, tool output, and old
  questions are not announced as new questions.
  Each question begins with **"Question for you. Please answer."** so it is
  distinguishable from an ordinary reply.
- **Focus question answers automatically** is on by default. OpenWhispr verifies
  the current single-question answer box, reads the question, then focuses and
  arms that same box for your next dictation. You do not need to say
  `Clanker answer question` first. Your next spoken answer is filled and sent
  automatically after the answer field is verified. Existing answer text is
  preserved and your new dictation is appended at the end. The explicit manual
  `Clanker answer question` route still fills without sending.

Automatic question focus currently supports the Windows VS Code Codex question
card. A changed/answered question, multiple questions, an
unverified window, or switching targets can hold automatic focus. The question
can still be heard; open its card and answer manually when focus cannot be
verified. Turning off automatic focus keeps question readback available.
If automatic preparation fails, OpenWhispr says so. An eligible answer route
that could not be verified holds dictated text instead of sending it as a new
ordinary chat message. Answering that question on screen releases the automatic
hold when Codex records the answer. Your next dictation goes to the usual composer.
Use `Clanker stop question focus` / `Clanker start question focus` to change
focus by voice, or `Clanker stop questions` / `Clanker start questions` for
question readback. These commands change only their named setting.
Pause, Page Down/mouse Back, and completion-call priority cancel an in-flight
automatic focus. Replayed or recovered questions never move focus automatically.

Keep **Hands-free spoken commands** enabled as well. Turning on the agent toggle
does not turn on Discord readback, and a per-contact permission cannot override a
global off setting.

Codex supplies local session completion events. Claude Code uses the bundled
[hook script](../scripts/claude-code-stop-hook.js) with the authenticated local app
bridge, registered for both `Stop` (its own replies) and `SubagentStop` (its
subagents, with `"async": true`) in `~/.claude/settings.json`; the script's header
shows the exact entries. The Agent Orchestrator dispatcher announces finished
workers itself; set `AGENT_ORCHESTRATOR_WORKER_READBACK=off` to silence it. Cursor
has a local transcript watcher and an optional
[Stop hook](../scripts/cursor-stop-hook.js). A fresh machine needs the relevant
agent installed and any required hook registered in that agent's configuration;
copying this repo alone does not install global hooks. Preserve existing hooks
when configuring them, and check for duplicate event sources if replies repeat.
Keep the Claude and Cursor hooks out of both `~/.codex/hooks.json` and this
project's `.codex/hooks.json`: Codex already has its completion watcher. Registering
Claude's hook under Codex makes one Codex reply play again in Claude's voice.
Hermes is optional, not a prerequisite for Codex or Claude readback.

The opening acknowledgment reads one short sentence, once per new request. It
uses that agent's normal voice and the existing speech queue. A short answer
without an opening acknowledgment is still read once as the final reply. Existing
work is not replayed on startup; this behavior begins with your next new request
after restarting OpenWhispr.

Existing transcript contents are baselined on startup, not read aloud as new
replies. New final replies may include typed/manual agent turns, not just those
started by your voice. Use the inbox conversation selector to narrow that down.

### Use the readback inbox

Open **Hands Free**:

- Pending replies wait until your active speech, cleanup, and send finish.
- Soft pause or turning readback off keeps unread replies pending. After resuming
  or enabling the appropriate toggle, use **Replay** for those retained replies.
- **Replay** reads a retained entry again, subject to the same permissions.
- **Skip** cancels one entry, including one currently playing.
- **Stop readback** stops the current inbox queue. Unlike the spoken agent toggle,
  this does not disable future incoming replies.
- The agent conversation selector changes which agent session can be read. It
  does not change where dictation is sent. Selecting All does not automatically
  replay replies filtered earlier.

Conversation choices appear as new final replies arrive in this app session.
Hooks without a session ID cannot distinguish separate conversations.
When the live inbox reaches its limit, additional replies are saved locally.
**Load saved replies** loads up to 50 for review without speaking them; use
**Replay** explicitly. Saved overflow survives restart until read or skipped;
ordinary in-memory history does not. If a saved entry is damaged, the app preserves
it and loads healthy replies around it. **Continue loading saved replies** checks
the next group. A warning tells you when entries could not be loaded; no damaged
copy is automatically deleted. Storage warnings need attention.

Orchestrator replies recovered after an app restart are saved to the inbox
without automatic readback. Use **Replay** to hear a recovered reply. Its saved
copy remains until playback is acknowledged or you deliberately skip it.

If audio temporarily becomes unavailable, an unread reply stays pending. After
audio is working again, use **Replay** to hear it; this does not automatically
restart old replies.

### What Discord readback can and cannot read

It watches new messages from the currently selected approved DM contact, matching
their approved author labels and skipping your outgoing messages. Switching
contact/app, removing a contact, or disabling that contact's permission cancels
its queued/active readback.

This is visible desktop UI capture, not a complete account-wide unread-message
service. Keep the correct DM available and loaded. Old history is baselined; hidden
or unloaded messages are not guaranteed to be captured. To test it, select the
approved contact first and ask them to send a new message afterward.

### Interrupt a spoken reply

Press Page Down or the mouse Back button while Piper is speaking, then speak your
new instruction. This interrupts audio; it does not cancel an agent's work in the
other app. Use that agent's stop/cancel control if you need its task to stop.

The microphone is gated during playback to prevent self-transcription. A spoken
pause command cannot be relied on while that gate is closed. Physical interruption
opens the way for your next command. Use **Replay** if you want the entry read
again; do not assume it resumes at the exact interrupted word.

## Open dashboards from the Voice Visualizer

On Windows, play music in Spotify Desktop to watch the blob morph into an
equalizer. In **Controls → Movement → Equalizer style**, choose **Vesper**
for 32 towers of tiny letters, **Prism** for glass pillars, **Orbit** for
light rings or **Cracktro** for a retro demo with a scrolling banner.
Under **Controls → Movement → Show equalizer in**, choose **Desktop and VS Code**
(the default), **Desktop only**, or **VS Code only**. Changing the destination
or style in either visualizer updates both. The other view keeps its voice blob.
The equalizer can also play behind the Dashboards shortcuts. The destination
only changes the animation. Spotify audio stays on the same device.
Pause Spotify or turn off **Spotify equalizer** to bring the blob back.
Spotify MCP works too when playback is on this PC.

During spoken replies, the blob returns and OpenWhispr fades Spotify to a
quarter of its previous Windows mixer level. It restores the level when the
last voice stops. If you adjust Spotify in the Windows mixer during speech,
your adjustment wins. This works even with the visualizer closed.

Open **Hands Free > Voice visualizer**, then press **Dashboards**. Shortcut
buttons lift from the blob and settle into steady clickable positions around
it. The same menu is available in the Visualizer docked inside VS Code.

In the VS Code visualizer, click **Tasks** for your task inbox, **Memory** for
project memory, or **Orchestrator** for runs. Each opens the selected page in
the same docked control-panel tab. With spoken commands enabled, say
**“Clanker open tasks,” “Clanker open memory,”** or **“Clanker open orchestrator.”**
The first voice shortcut may prompt VS Code to allow **OpenWhispr Voice Visualizer**
to open the link. Choose **Open** to continue.

The desktop visualizer opens these pages in the desktop control panel. Usage,
Contributions, Experiments and System map also open in the desktop control panel.
In VS Code, **OpenWhispr** opens the full control panel beside the visualizer.
You can also run **OpenWhispr: Open Control Panel** from the Command Palette.
You can close the separate OpenWhispr desktop window and continue using
Workspace in VS Code while OpenWhispr runs in the tray.
Click into that tab to use Hands Free, browse your dictation history, or change
settings in the running app. **Fill pane** is the default. Minimize or close the
desktop panel to let the active tab rearrange its controls as you drag the
editor divider. When the desktop panel is visible, scroll the tab to reach
its edges. Choose **Fit entire panel** to see everything at once or **Actual
size** to use controls at their native size. Native file pickers and system
prompts open on the desktop.
In the desktop visualizer, **OpenWhispr** brings the app's control panel to the front.
**Boise Drone Map** runs the launcher in your `Boise/Drone Leads` folder and opens the Boise Drone Leads Command Center in your browser.

Press **Visualizer**, **Dashboards** again, or Escape to fold the buttons back
into the blob. Activity text wraps on the left without cards while dashboards
are open. Scroll through longer entries there. Readback continues while the menu is open. Arrow keys move
between the view buttons; Tab enters the shortcuts. Reduced motion skips the
flying transition. Short panels use a scrollable layout. If a dashboard cannot
open, check the Agent Orchestrator installation and choose it again.

After updating, reopen the Visualizer to load the new page. If VS Code shows
**Restart Extensions** after installing the updated Visualizer extension,
activate it there before reopening the panel.

## Use the separate VR prototype

Helper blobs now stay out after speaking and circle the main blob, each in its
own lane. A helper holds still while it speaks, then flies on. Calling the
same worker again reuses its body; multiple workers can remain visible together.
After **one minute idle**, a worker returns to the main blob. Speaking keeps it
out; another call cancels recall and starts a fresh idle minute after completion.
This behavior is shared by the desktop, Electron, VS Code
and VR visualizer source. Reloading/closing the page clears the workers; the VR
menu also has **Reset workers**. Reopen rebuilt visualizer pages to load an update.

To try the separate VR world, keep OpenWhispr running and run `npm.cmd run vr:edge`
from the repository root in another terminal, or use
[Open VR in Edge.cmd](<../tools/vr-visualizer/Open VR in Edge.cmd>). This opens
external Edge directly and avoids VS Code's embedded browser. Choose **Enter VR**
when available. For a manually copied link, run `npm.cmd run vr` and open its full
private address in Chrome/Edge within **five minutes**.
Keep the launcher running; Ctrl+C stops it. The world contains the code blob
and workers as 3D objects, with a floor reference and a spatial controls menu.

In the normal VS Code visualizer, **Open VR** opens that same VR launcher without
a terminal command. **OpenWhispr: Open VR** is also in the Command Palette. After
installing an updated visualizer extension, restart its extension host and reopen
the visualizer to load new controls.

Point a controller and select/release to use a button or slider. Move its stick
left/right to change between visualizer controls, dashboards, World and
panels, and Play and browser. The menu has
palette/sliders, Idle motion, existing dashboard actions, worker reset and
**Recenter**. Look where you want the blob, then choose Recenter to align it
with your facing direction and eye height. The ray and small target dot stay
visible above the menu. Recenter is also next to Enter VR on the PC page.
Close hides the menu and leaves a small **Menu** handle to reopen it. A companion
toggle beside Enter VR also shows/hides it. World and panels controls code rain
and density, Codex/Claude read-only history, and a Project explorer. Select a
folder/file to browse local source and use its scrolling/paging controls; file
reads are workspace-confined UTF-8 text up to 256 KiB. **Hide all panels** closes
the panels and menu but keeps the Menu handle. Skill attachment and every Hands
Free setting are not yet present.

To move a panel, point at it and hold **grip**. Hold it with both controller
grips and move your hands apart or together to resize it. Release one grip to
continue moving with the other. The panels have separate green/red accents,
and their placement lasts until you reload the page. Code rain surrounds you;
World and panels controls its density. Flying letters now travel through the
3D world toward activity panels and subtitles.

Select **Record VR** on any menu page, or beside Enter VR on the PC page, to
record the headset view with app/system playback and your Windows default
microphone. The red REC timer shows capture is active. Select **Stop recording**
and wait for the saved filename; MP4s are in `output/vr-recordings/`. Microphone
mute/routing still applies. Exiting VR or losing the page connection stops the
recording, with a 15-second connection grace period and 30-minute recording cap.

**Play and browser** opens Firefox as a live panel. Grip moves/resizes it;
**Dock** locks its placement and **Undock** lets you move it again. Ray clicks,
scroll and key controls operate the captured Firefox window. Hiding the panel
stops capture and leaves Firefox open. This desktop-window view is experimental.

Choose **Space Invaders mode** to steer the blob with your right controller in
X/Y; its depth stays fixed. Pull or hold the trigger to shoot upward. Invaders
descend and fire back, with lives, score and successive waves. Aim at menu/panel
controls to pause. Use the Menu handle to return to the visualizer or restart.
The Claude activity header also has its small animated Clawd mascot.

The prototype follows readback audio through a muted waveform copy.
Jacob confirmed the headset appearance, recenter and pointer in an earlier Edge
session. Latest launch/panel changes, actual headset readback, hands and
performance still need testing. The isolated Chromium voice/caption test does
not verify the user's headset session. If the browser reports VR unavailable, the preview stays
available. See [VR development](VR_DEVELOPMENT.md) for startup and test details.

## Record meetings and save a text document

Meetings use the existing notes/meeting workflow, not the target-send command loop.
Obtain participants' agreement before recording and choose local/cloud processing
deliberately.

1. Configure **Meeting transcription** in Settings and check the microphone and
   system-audio setup. Calendar links/detection can help surface meetings but do
   not replace checking what is being recorded.
2. Start the meeting recording from its meeting/notes controls. Check that both
   your voice and the intended remote audio are represented in **Transcript**.
3. Click **Stop** when the meeting ends. Wait for transcription to finish.
4. Review the saved transcript and speaker labels. Use **Export > As Plain Text
   (.txt)** or **As Markdown (.md)** for your own meeting document. Export the
   transcript separately from any generated summary.
5. After the meeting ends, use **Enhanced** and **Generate Notes**. The existing
   meeting prompt requests a short recap, key discussion points, decisions, action
   items with owners where known, and follow-ups. Empty sections may be omitted.

If saving fails, a persistent, silent recovery notice offers **Retry** and
**Review recovery**. When the app confirms a recovery copy was saved on this
computer, it can offer that copy again after reopening. Loading recovery does
not save, speak, or generate notes automatically. A different meeting note does
not replace the retained copy.

If the notice says the latest text is **only kept in this window**, keep
OpenWhispr open and copy the text through **Review recovery** until saving
succeeds. A storage failure can prevent both the normal note and recovery copy
from being saved; text before a confirmed recovery write is not protected from
a crash.

Recovery checks the original note before writing. If the note was edited,
removed, or replaced, it keeps the recovered text without overwriting the note.
Use **Review recovery** to read/copy it and reconcile it manually. Starting
another recording for an unresolved note is blocked; unavailable recovery
storage also blocks new recordings until **Check storage again** succeeds.

If the note is saved but cleanup needs attention, use **Review recovery**, then
**Check storage again**. Retry of an identical already-saved copy clears its
recovery record without rewriting the note. Recovery files stay local; a restored
note follows your existing note-sync settings. New recovery labels currently use
English fallback text in other interface languages.

Stopping now keeps the final audio/transcript flush before saving, and late
speaker identification cannot overwrite newer transcript text. A transcript
available only as plain text can still export as TXT, Markdown, or JSON; SRT
requires timestamped segments and reports when they are missing. Export errors
appear in the app. These fixes do not automatically generate or read aloud notes.

**Risks are not a mandatory section in the current built-in prompt.** To request
the desired five-part format, create a custom note action with a prompt such as:

```text
Summarize this completed meeting. Start with a short executive recap, then include
Decisions, Action items, Risks, and Follow-ups. Use only the transcript and manual
notes. Preserve speaker labels. Give owners and deadlines only when stated;
otherwise write "not specified." Say "none stated" for an empty section. Do not
invent commitments or replace the source transcript.
```

Run that action manually after Stop. This uses existing note actions; it is not a
new automatic after-meeting trigger or a guarantee of factual accuracy. Review
names, commitments, and dates before sharing.

Meeting transcription does not itself trigger this fork's target-response
readback. If unrelated agent/Discord replies would interrupt your meeting, turn
their readback toggles off separately. The dictation recovery guard described
below does not apply to meeting recordings, and meeting audio is not retained by
the ordinary dictation-audio history feature.

## Stop the app completely

The control-panel **X hides the window to the tray**; it does not quit OpenWhispr.
Right-click the OpenWhispr notification-area icon and choose **Quit** to invoke
microphone, speech, watcher, and managed-service shutdown.

For a development run, watch the original PowerShell terminal. The `dev` script
uses a paired renderer/Electron runner; normal Electron exit ends that pair. If a
runner remains after Quit, stop it with Ctrl+C in that same terminal. A process
started by an agent or another terminal will not magically appear as a foreground
job in your VS Code terminal.

If the app is unresponsive, identify its exact process tree before ending it.
Do not kill every `node.exe` or `electron.exe`: VS Code and other projects may use
them too. Quit does not close independent Discord, Voicemeeter, or agent apps.

## Recovery and troubleshooting

### A recording never finishes because of background noise

Use the headset mute or the commit button first. Continuous hands-free dictation
now has a safety limit of **30 minutes or 64 MiB of retained encoded audio**,
whichever comes first. At that limit it pauses, releases capture, and does **not**
transcribe, clean up, paste, or send the recording.

Audio is saved under `recording-recovery` in the app's local user-data directory.
The notice shows the recovery folder. Multiple numbered parts are possible after
microphone changes; keep them in order. These files are not uploaded or removed
automatically. Copy them somewhere safe before manual transcription or cleanup.

Use **Retry** or your normal dictation-start hotkey to resume. A safety pause never
automatically re-arms. If saving fails, audio is retained in memory and new capture
is blocked. **Do not close the app while the only recovery copy is in memory.**
Free disk space or resolve the reported storage problem, then retry saving.

### A send is slow or the transcript sounds wrong

Read the status-strip transcription, cleanup, and paste/send durations. They
measure processing, not the duration of your speech or remote reply generation.
A dash means no measurement; **Last result** persists while listening re-arms.

Compare the raw transcript to the cleaned result. If the raw speech is wrong,
check microphone/profile, levels, and the selected STT model. If only the cleaned
text is wrong, check the selected cleanup model/prompt. First-model-load delay is
different from a repeating send delay. Do not change all three models at once.

### Readback is silent, clipped, or repeats

Check the relevant global toggle, selected contact/conversation, inbox state, and
Piper assets. Then follow the audio path one stage at a time: Piper input strip,
Voicemeeter output bus, actual headset or Discord return input. A lit virtual-input
meter with no output-bus signal usually points to routing, not transcription.

For Away clipping, test whether Discord's noise processing is removing quiet
speech on the phone or the PC return leg. Change one setting and repeat a short
test; do not disable processing everywhere without checking for echo.
[Discord's Krisp FAQ](https://support.discord.com/hc/en-us/articles/360040843952-Krisp-FAQ)
shows where noise suppression is controlled.

Repeated self-dictation suggests a return-path loop. Repeated agent replies may
instead be duplicate watcher/hook events. Stop automatic sending before
investigating either condition. Neither cause is established just by hearing an
odd transcript.

### Memory use or Windows crashes

Local model weights, GPU buffers, and multiple Electron processes consume memory;
high usage alone is not proof of a leak or stack overflow. The current safeguards
bound inbox state and transcript-watcher reads, and stop runaway dictation.
They do not prove that every native backend is leak-free or that a Windows blue
screen has been fixed. Record the time, model, app stage, and crash/stop code for a
separate investigation. Long-duration live stability testing remains outstanding.

See [Debug mode](../DEBUG.md) for log collection and
[the dashboard reference](hands-free-dashboard.md) for exact queue limits and
storage behavior. Redact private speech, contact identities, and credentials
before sharing logs.

## Private data and safe updates

The development channel normally stores app data at
`%APPDATA%\OpenWhispr-development`; installed/staging channels can use another
folder. Follow the path shown by the running app rather than assuming all builds
share settings. Inbox overflow is local plaintext under `readback-overflow`.
Recovery audio, contact backups, transcripts, and logs can contain private data.

Local STT and cleanup keep those processing stages on the PC. Sending text to an
agent or Discord, cloud model selection, sharing/sync, and the Away call can still
send data off the computer. “Local model” does not make the whole workflow offline.

Back up code and private configuration before replacing the app. Do not install
an upstream release over your working fork assuming all custom features survive.
Review model/backend updates in a separate branch or worktree when they overlap
custom speech code. See the [current handoff](../CLAUDE_HANDOFF.md) for validation
status and [collaboration workflow](AI_ORCHESTRATION.md) for safe development.
