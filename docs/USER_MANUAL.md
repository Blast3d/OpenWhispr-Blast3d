# OpenWhispr fork user manual

Windows hands-free guide for `Blast3d/OpenWhispr-Blast3d`. Upstream installers
may lack [fork additions](../COLLABORATOR_FEATURES.md). For optional calls and
Busy delivery, see [completion notifications](COMPLETION_NOTIFICATIONS.md).

## Find what you need

- [Start dictating](#start-and-use-dictation) · [Models and voices](#choose-speech-cleanup-and-readback-models) · [History](#browse-older-dictations) · [Record the terminal](#record-the-development-terminal)
- [Spoken commands](#spoken-commands) · [Windows desktop control](#control-the-active-windows-app-by-voice) · [Recipient and safety](#voice-recipient-and-capture-safety-status) · [Answer Codex](#answer-a-pending-codex-question)
- [Home and Away](#home-and-away-audio) · [Discord contacts](#set-up-discord-contacts-and-messaging) · [Readback](#read-agent-replies-and-discord-messages)
- [Mission Control](#mission-control) · [Orchestrator](#orchestrator-workspace) · [Task skills](#choose-skills-for-one-task)
- [Spotify](#control-spotify-desktop-by-voice) · [Visualizer dashboards](#open-dashboards-from-the-voice-visualizer) · [VR](#use-the-separate-vr-prototype) · [Meetings](#record-meetings-and-save-a-text-document)
- [Quit](#stop-the-app-completely) · [Troubleshooting](#recovery-and-troubleshooting) · [Privacy and updates](#private-data-and-safe-updates)

## Mission Control

Start OpenWhispr. In VS Code run **OpenWhispr: Open Control Panel** and open
**Mission Control**. For a [second display](../tools/vscode-voice-visualizer/README.md#keep-mission-control-on-a-second-monitor),
select only the panel tab, click **Float Control Panel in New Window**, then
drag or maximize there. Use **Fill pane** and close the desktop panel to the
tray for sharper rendering. Both share a session. Return with
**Dock Control Panel in Main Window**.

**Latest run** follows activity. Workshop, Goals, Workflows,
Prompts and Run controls pin the run to protect reviews. Resume Latest after
leaving. Project, lead, foreground app and voice target can differ. Check a
mismatch before dictating.

- **Overview** shows workers, questions, project, allowance and Brain records.
  Select workers for details. **Edit layout** moves, resizes, docks or hides
  panels and saves layouts. Ctrl+K searches tasks, memories, notes,
  transcripts, settings and pages.
- **Run controls** includes Conversation, Review, Worker details, Readiness and
  Settings. **Awaiting review** on Overview opens Review. Use **Workspace tools**
  or Ctrl+K for other pages.
- **Workshop** adds ideas, risk/effort ratings, votes and mockups. Check the
  prompt and Chat destination before requesting ideas. The request includes
  topic, project and existing titles. Local Chat offers installed models under
  **Workshop model** for this visit. Change Chat and reopen to switch providers.
  **Worker votes** shows recorded ballots. Four workers can each back two distinct
  ideas. Lead and personal votes count separately. **Sort by score** uses
  2 × impact + votes − effort − risk. Choose the winner, edit brief and acceptance
  criteria, confirm review and **Create task draft** locally. **Track as goal**
  creates a testable claim. **Prepare prompt** opens Prompts with the idea or brief.
- **Goals** → **Attach result** records source and Pass/Fail. Latest active
  evidence for current wording determines support. **Retract** preserves history.
  Editing or **Request check** requires fresh evidence. Review the check draft.
- **Workflows** offers **Project delivery**, **Resolve blockers** and saved
  custom steps. Open a view or prepare a reviewed prompt, then record Done,
  Blocked or Skip and optional notes. Timing includes time away. Untimed attempts
  stay unknown. Skips stay unfinished and outside success rates. New passes
  retain earlier outcomes.
- **Prompts** keeps per-run drafts during the panel session. Pin a view for
  in-panel Chat. **Add run summary** inserts objective and counts. Map can add
  the first 25 tasks with dependencies. Check text and model. On Windows
  **Find editor windows** lists VS Code or Cursor targets. Verify the chat.
  Title, process or composer changes can block delivery.
  Paste-only settings apply. Inspect uncertain submissions. Switching runs clears
  pin and approval.
- **Routines** chains up to eight available steps, such as selecting a run,
  applying layout and checking blockers. Last navigation wins. Test with Play.
- **Briefing** → **Mark caught up** sets a per-run baseline. **Read aloud**
  needs spoken feedback.
- **Memory** shows a timeline. Newer sources warrant review. **Compare locally**
  finds recurring topics across approved OpenWhispr/Orchestrator records without
  saving links. Outcome differences alone cannot establish memory's effect.
- **Team** forecasts accepted shares from proposed weights without changing
  targets. Missing costs/corrections remain unknown.
- **Map** displays recorded dependencies. Local annotations leave scheduling unchanged.

### Voice commands for Mission Control

Keep the panel open and Hands Free listening.

| Say | Result |
|---|---|
| `Clanker open mission control` or `Clanker open workshop` | Open that view. |
| `Clanker open goals`, `Clanker open workflows`, `Clanker open prompts` or `Clanker focus the map` | Select a tab. |
| `Clanker show me unproven goals` | Read goals needing proof. |
| `Clanker run workflow Project delivery` | Open the next step by workflow name. |
| `Clanker pin this prompt to the map` | Name a view or unique open editor project. |
| `Clanker draft prompt Check the results` | Append text after the prefix. Ordinary dictation stays separate. |
| `Clanker focus pinned window` | Focus the pinned view or composer. |
| `Clanker review pinned prompt` | Check destination, model/paste action and text. |
| `Clanker send pinned prompt` | Use once within a minute. Editing or leaving Prompts cancels it. |
| `Clanker search workspace routing` | Search for “routing”. |
| `Clanker run routine coding session` | Play a named routine. |
| `Clanker what did I miss` | Read the selected briefing. |
| `Clanker give me the short version` | Hear up to two opening sentences or 60 words. |
| `Clanker go back two sentences` | Rewind approximately. |
| `Clanker skip the code` | Replay without recognized Markdown code. |
| `Clanker continue where you stopped` | Resume near the estimated sentence. |

The last four require an eligible response, agent readback and spoken feedback.

## Orchestrator workspace

Reuse your running session. **Workspace** starts
on **Tasks**. Orchestrator shortcuts open **Mission Control > Run controls**.
The separate launcher opens the browser viewer. In narrow panels use the page
name menu and Escape.

[Open Workspace.cmd](<../Open Workspace.cmd>) defaults to staging. If
`src/dist/index.html` is outdated or missing, run `npm.cmd run build:renderer`.
First visit starts or reuses the service. If it fails, check
`%USERPROFILE%\Documents\Agent-Orchestrator` or `OPENWHISPR_RELAY_ORCHESTRATOR_ROOT`,
then **Retry**.

- **Run controls > Settings** → **Lead for new runs** selects ASTRA, Sol, Claude,
  Neon or Carbon. Disabling **Automatic orchestration** preserves current and
  manual runs.
- **Tasks** opens review. **Usage** shows allowance/activity. In **Memory**, select
  a project, search Overview and inspect **Relationships** (compact **Map**) or
  **Review suggestions**. Disable background scans there to avoid billed JEV
  review of eligible pairs.
- **More** opens Contributions, Experiments, System map, Skill packs, Jev and
  Team mix. Set work shares and worker tiers there. Google worker tier leaves
  leadership unchanged.

For optional dictation, run `python orchestrator.py voice serve --worker codex`
in Agent Orchestrator (or substitute `neon` or `carbon`), then say
`Clanker switch to orchestrator`. Antigravity's workspace MCP can check the
desktop app and read or save specified notes.

### Choose skills for one task

**Mission Control → Workshop → Task tools** opens the filtered catalog.
With spoken commands and the updated VS Code visualizer, say
`Clanker open video skills`, `Clanker open Blender skills` or
`Clanker open coding skills`. Filter by Video, 3D, Coding or All. Search tool
names under **Tools for the lead** and **Optional connectors and workflows**.
Check editor availability. Browsing is free.

For repeatable work, load a reviewed plan.

1. Open **Workspace → More → Skill packs**, select `openwhispr` and enter the
   task. Project choices leave installed skills unchanged.
2. **Start manual plan** locally or **Ask JEV for a suggestion** (up to two
   billed requests for pack and skill).
3. Choose 1–3 skills. **Preview selection** must fit 24 KiB including headings.
   Enter reviewer name and reason (≥4 words, 20–1,000 characters).
   **Review and load**.
4. **Copy loaded context** for your coding agent, or **Send once** to start a
   separate worker run. Recall may incur JEV charges. The worker can propose
   edits only. Accept after review and rate usefulness separately.

Alternatively start the gateway above. **Copy OpenWhispr request**, verify
[recipient status](#voice-recipient-and-capture-safety-status) shows
**New request → Orchestrator**, expand **Use a reviewed skill plan**, paste the
whole request and **Send reviewed plan**. Resubmitting to the configured
worker with the same plan reuses its request ID. **Choose only one route** because Send once
is separate. Review afresh after catalog or task changes. See Orchestrator
`docs/skill-packs.md` for CLI use.

## Browse older dictations

In History combine **Search dictation text** (literal, including `%` and `_`),
discarded recordings and **Date range**. Today and Last 7 days use local days
including today. All dates clears the range. Deleted rows stay excluded.

**Load older results** pages through all matches by timestamp and ID, 50 at a
time. After 500 rows, newer entries roll off. **Newest results** or changing
filters resets to the newest matching page. Browsing leaves retention unchanged.

## Voice recipient and capture safety status

The Orchestrator strip previews a new request or the pending question with
text and request/question IDs. Multiple questions block voice submission.
The gateway rechecks at submission. **Copy admission ID** appears on confirmed
receipt only. Copying neither resends nor proves completion.

Capture shows time and memory remaining. The countdown never sends.
At 30 minutes or 64 MiB follow [recovery](#a-recording-never-finishes-because-of-background-noise).

Under **Settings > Preferences > Audio profile**, **Check Home microphone** and
**Check Away microphone** report prefix matches. Grant permission for hidden
names or choose manually for multiple matches. Check actual sound separately.

**Away** changes routing only. **Check Away calls** inspects local readiness
without calling. If settings live in **OpenWhispr Notifications**, finish
dictation, **Quit to switch profiles**, launch Notifications and recheck Away.
With the project trigger only explicitly submitted results dial. Call mode can play ordinary
replies over existing calls.

## Start and use dictation

1. Use your running app or start development in VS Code PowerShell.

   ```powershell
   Set-Location C:\Users\jacob\openwhispr
   npm.cmd run dev
   ```

   Keep the terminal open. Preparation may build helpers and download assets.
   Avoid duplicate sessions.
2. Finish onboarding and permissions. Check **Settings > General**, audio profile
   and microphone.
3. Under **Hands free and Read back**, enable **Hands-free spoken commands**,
   **Always listening** and **Spoken feedback**. Keep **Require Clanker before
   trailing commands** on.
4. In **Clipboard**, initially disable **Press send after spoken target paste**.
   Enabling it presses Enter without another confirmation.
5. Say `Clanker switch to notepad`. Wait for “Notepad is ready,” then dictate.
   Headset mute or quiet completes transcription, cleanup and paste. Inspect
   the draft. Unmute to continue.

Startup shows project and earlier foreground app/chat. Commands plus spoken
feedback announce both once using the selected voice. `Clanker where am I` checks
the configured target, which may differ.

With **Automatic orchestration**, one small Grok allowance request uses public
feed titles, publishers and excerpts, excluding chats, focus and dictation.
Coding, app and news suggestions wait for free audio. Interrupt normally.
`startup-ideas.json` stores suggestions, links and playback status locally.
Unavailable or repeated suggestions leave the greeting alone.

Always-listening retries temporary failures. Check microphone, onboarding and
safety notices before using the configured dictation hotkey.

### Record the development terminal

Quit and stop the previous runner before launching.

```powershell
npm.cmd run dev:record
```

This filters stdout/stderr to recognized events, levels, audio counts and
placeholders. Use private logs for errors. Ctrl+C stops this process tree.
Vite shortcuts are unavailable. Use **Terminal: Clear**, frame just the terminal
and demonstrate with sample data. Existing scrollback, returning prompt, titles,
UI, speech and saved logs remain unfiltered.

`npm.cmd run dev` runs Vite and Electron with reload. `npm.cmd start` needs built
`src/dist`. Both prepare helpers/assets. Agent launches are unfiltered.

### Mouse button and headset mute

On Windows **Page Down or mouse Back** commits active dictation or interrupts
Piper and re-arms listening. Start with your hotkey.
Test the physical button because remapping can suppress Back. Hardware mute
still provides the quiet boundary.

## Choose speech, cleanup, and readback models

Select each independently after download.

| Stage | Options |
|---|---|
| Recognition | Whisper Large v3 Turbo, Parakeet or Nemotron |
| Cleanup | Local Gemma (preferred) or Qwen for fillers, grammar and repetition |
| Readback | Piper or OpenAI |

Commands use raw recognition. Inspect raw text before adjusting cleanup.
Compare identical speech and warm/cold timings. GPU use varies by stage.
Local models don't automatically fine-tune.

### Choose a voice for replies and announcements on Windows

Save your OpenAI API key. In **Hands Free → Readback inbox → Voice for replies
and announcements**, choose **OpenAI (AI-generated)** and try `Clanker where am I`.
OpenAI bills spoken text, including the greeting's app name, to your API
balance. Marin covers Codex and announcements. Verified ASTRA requests a British
accent. Claude uses Cedar and Antigravity uses Coral.

Discord contact names, helpers and call audio stay local. Piper handles synthesis
failure or transcript mismatch. Select **Piper (local)** for fully local readback.

### Piper on another computer

Install external executable and voice weights with matching configuration.
Override `OPENWHISPR_PIPER_PATH` and `OPENWHISPR_PIPER_VOICE` or use
`resources/tts/piper/piper/piper.exe` and `resources/tts/piper/voices/en_US-lessac-high.onnx`.
`OPENWHISPR_PIPER_OUTPUT_DEVICE` supports custom routing. Named profiles supply
their own output. Restart after changes. See [speechFeedback.js](../src/helpers/speechFeedback.js)
and confirm audibility at the endpoint.

## Control the active Windows app by voice

Enable spoken commands in **Hands Free**. If Away, **Switch to Home audio**.
Choose **Desktop control → Enable for this session**.
Bring the intended window forward. Start with numbers and confirm the badge.

| Say | Action |
|---|---|
| `Clanker desktop show controls` | Number up to 100 visible controls for 20 seconds. |
| `Clanker desktop click number two` | Use a visible number once. Refresh after window changes. |
| `Clanker desktop point to Options` | Highlight a unique match. |
| `Clanker desktop click Options` | Activate a control. |
| `Clanker desktop focus Search` | Focus an accessible control. |
| `Clanker desktop type hello into Search` | Fill an empty writable single-line box without Enter. |
| `Clanker desktop scroll down` | Scroll down or say “scroll up”. Requires a complete scan. |
| `Clanker desktop click Options then click General` | Chain up to four steps in one window. Numbers first, typing last. |
| `Clanker desktop hide controls` or `Clanker desktop stop` | Dismiss overlay. Escape also interrupts sequences. |

Use full names or request numbers for duplicates. Avoid mouse/keyboard input
during lookup. Escape cannot undo completed actions. Handle sending, purchases
and deletion directly. English label filters cannot predict every consequence.

Windows UI Automation runs locally without streaming desktop images. Elevated,
custom-drawn or complex windows can limit access. Your speech provider processes
voice. Preview can start lookup but only confirmed recognition requests actions.
Stable show/hide/stop commands can finish after 450 ms quiet, scroll and short
number commands after 750 ms. Longer commands use normal pauses. Hands Free
estimates time from last detected speech on automatic stop and separately from
final command receipt. Both include remaining lookup. Display can lag.

Control starts disabled each session. Choose **Turn off** to disarm. Away,
assistant mode and translation cannot run it. `Clanker desktop` stays reserved
with spoken commands enabled. For a contact say `Clanker message desktop`.
“Clicker”, “Clinker” or “Flanker” can precede “desktop show controls” only.
Actions require `Clanker`. Home OpenAI `gpt-transcribe` hints that spelling.

## Spoken commands

Say `Clanker, show commands` or click **Commands** for the searchable desktop
and VS Code lists. `Clanker, hide commands` closes both. × closes one.
Start with **Clanker**. No pause needed. “Did you mean…?” requests a complete
repeat and takes no action.

| Say | Result |
|---|---|
| `Clanker switch to codex` or `Clanker switch to code` | Select VS Code Codex. |
| `Clanker switch to claude code` | Select VS Code Claude Code. Exact raw `Clanker switch tod code` also works. |
| `Clanker switch to cursor` | Select Cursor composer. |
| `Clanker switch to antigravity`, `Clanker focus antigravity` or `Clanker open antigravity` | Focus VS Code Antigravity chat. |
| `Clanker switch to antigravity desktop` | Open or focus standalone Antigravity. |
| `Clanker switch to orchestrator` | Select the running local gateway. |
| `Clanker Cogo` or `Clanker switch to Cogo` | Bind visible ChatGPT desktop chat. |
| `Clanker switch to discord` | Select Discord without selecting a person. |
| `Clanker switch to buddy` or `Clanker buddy` | Open approved DM without sending. |
| `Clanker message buddy Are you available?` | Route supplied text to the approved alias. |
| `Here is my message. Clanker send to VS Code` | Route preceding text, removing the command. |
| `Clanker send now` or `Clanker finish` | Finish on recognition. |
| `Clanker where am I` | Hear configured target/contact. |
| `Clanker clear target` or `Clanker stop auto send` | Clear targeting while listening continues. |
| `Clanker pause` | Pause dictation, retain commands. |
| `Clanker resume` or `Clanker unpause` | Resume dictation. |
| `Clanker home audio` or `Clanker away audio` | Switch audio preset. |
| `Clanker start readback` or `Clanker stop readback` | Change agent readback only. Stop interrupts speech. |
| `Clanker start agent readback` / `Clanker stop agent readback` | Leave Discord unchanged. |
| `Clanker start discord readback` / `Clanker stop discord readback` | Leave agents unchanged. Contact permission still applies. |
| `Clanker start all readback` / `Clanker stop all readback` | Change both channels. Requires spoken feedback and Hands Free. |

Readback also accepts enable/disable, turn on/off and cue/queue prefixes.
Interrupt speech physically before commands. Disabled channels retain unread
entries for Replay.

With optional prefix use `send to buddy` or `Clanker message buddy ...`.
Bare “send it”, “I've already sent it” and ordinary command references remain
text. Trailing “send it” keeps the recipient of `Clanker buddy ...`. For contact/command
collisions say `Clanker message` plus alias, omitting the body to select only.

For Codex/Claude leave the intended VS Code editor active at capture start.
Routing prefers that window, then checks other matching extension composers.
Terminal, source editor and generic Agents fields are excluded. Missing targets
leave text on the clipboard. Snapped/maximized layout persists. Only minimized
windows restore. Restart after main-process updates to activate changes.

Enter rechecks the original composer. **Inspect uncertain results before
retrying.** Text may already be pasted or sent. When push-to-talk reaches
its safety limit or hotkeys reset mid-hold, release the keys and recover the
transcript. Commands, replacements and auto-send are suppressed. Clipboard
status and retention-dependent history saves are independent.

Windsurf, Teams, Notepad, Chrome, Edge and Browser are also recognized. Check
installation, focus and readback separately. Teams lacks equivalent
approved-contact routing. Legacy Hermes needs its own runtime. Avoid terminal
tests because Enter can execute pasted text.

### Cogo target

Open Cogo in ChatGPT desktop on Windows. Say `Clanker Cogo` and keep the chat
foregrounded. Rebind after restart or composer changes. Relay remains an alias.
Bare names stay dictation. No key or separate service is needed.

The empty Message composer receives text. Automatic send invokes Send, otherwise
review the draft. Existing drafts, ambiguity or focus changes block submission
without navigating or falling back. `Clanker where am I` reports binding.
Visible text plus a cleared composer verifies UI submission only. Check for
Cogo's answer before retrying. Dictation IDs never auto-resend.

Reply directly in chat. Closed chats stay closed. Earlier passive mailbox
requests never replay into chat. Correlated replies retain readback and Replay.

### Answer a pending Codex question

**Manual, fill only.** Select Codex with one visible async **Question** card
in the active Windows VS Code editor. Say `Clanker answer question`
(`Clanker answered question` also works). Dictate once within two minutes.
Review and submit yourself. Repeat to append. Hidden, changed, ambiguous or
expired cards block chat fallback. Recover text from the clipboard or say
`Clanker switch to Codex` to exit held routing. A reselection warning alone
doesn't indicate missing Windows permissions.

**Automatic, sends your answer.** **Focus question answers automatically**
defaults on. OpenWhispr verifies one answer field, reads the question,
focuses that same field and appends your next dictation before submitting.
Changed questions, multiple cards, unverified windows or target changes can
hold the route. Answer on screen to release it when Codex records the answer.
Pause, Page Down/mouse Back and completion calls cancel pending focus.
Replayed, recovered and Discord copies never arm it.

Use `Clanker stop question focus` / `Clanker start question focus` independently
of `Clanker stop questions` / `Clanker start questions` for speech.
After helper updates restart when ready and verify live behavior separately.

## Home and Away audio

Choose **Settings > Preferences > Audio profile** or the spoken commands.
[Fixed presets](../src/helpers/audioProfiles.js) match microphone label prefixes.
Home uses `Microphone (Arctis Nova Elite)`, Away uses `CABLE Output`. Both request
`Voicemeeter Input` for Piper. Missing devices revert to **Custom**. Select
different hardware manually. Switching profiles leaves contacts, send targets,
Discord calls and mixer buttons untouched.

### Home setup

Connect Arctis, choose **Home** and set Voicemeeter **A1** to the headset.
Enable that hardware bus on Piper's strip. Say `Clanker where am I`, listen on
the headset, dictate into Notepad and mute to finish.

### Away setup: phone voice through a Discord call

Keep the PC awake with OpenWhispr, Discord and Voicemeeter running. Use a
private call with separate trusted PC and phone participants. **Anyone audible
can dictate or issue commands.** Approved DMs cannot authenticate voice.
Audio passes through Discord even with local models.

Install [VB-CABLE](https://vb-audio.com/Cable/) and Voicemeeter.
Audio played into CABLE Input emerges at CABLE Output.

```text
Phone mic → Discord call → PC Discord output: CABLE Input
          → CABLE Output → Away microphone
Piper → Voicemeeter Input → B/B1 → PC Discord input → phone headphones
                          → A/A1 → optional home headset
```

1. In PC Discord **User Settings > Voice & Video**, set **Output Device** to
   `CABLE Input` and **Input Device** to `Voicemeeter Output` or
   `Voicemeeter Out B1` explicitly. See [Discord setup](https://support.discord.com/hc/en-us/articles/360045138471-Discord-Voice-and-Video-Troubleshooting-Guide).
2. Route Piper to B/B1. A/A1 can stay on if both endpoints should hear replies.
   Keep other apps off the return bus. **Never send Piper into CABLE Input
   or loop CABLE Output back to Discord.** Stop and fix any self-dictation.
   See [virtual endpoints](https://voicemeeter.com/quick-tips-voicemeeter-virtual-inputs-and-outputs-windows-10-and-up/)
   and [mixer manual](https://vb-audio.com/Voicemeeter/Voicemeeter_UserManual.pdf).
3. Before leaving, select **Away**, open the approved DM and choose
   **Check Away calls**. Confirm project calls enabled if wanted and B1
   unmuted. This check sends nothing. Speak from the phone and watch input.
4. Say `Clanker where am I`. Verify phone audibility without echo. Dictate a
   Notepad test. Mute the phone to finish, then unmute. Keep remote access
   available. Switch back by phone or profile buttons.

For incoming project calls answer and say **“Hello.”** Wait for **“Should I read
the update?”** Say **“Yes, read it”** or **“No, message me.”** Missed calls,
no greeting within 30 seconds of dialing or no clear choice within 20 seconds
after the question trigger full DM fallback. Verify uncertain hangups manually.
See [call receipts](COMPLETION_NOTIFICATIONS.md).

## Set up Discord contacts and messaging

Windows desktop control uses no Discord account/bot token. Interface changes
can affect it.

1. Sign in and manually verify the intended DM and permission to message.
   Enable **User Settings > Advanced > Developer Mode**, right-click the person
   and **Copy User ID**. Avoid server/message IDs. See [Discord's ID guide](https://support.discord.com/hc/en-us/articles/206346498-Where-can-I-find-my-User-Server-Message-ID).
2. In **Hands Free**, add an approved contact with unique one-word alias,
   optional alternatives, user ID, display name and/or handle (both help).
   Enter a DM channel ID only if verified. Choose readback permission.
   Aliases start with a letter, maximum 32 characters, allowing letters, numbers,
   apostrophes and hyphens. Avoid app/command names.
3. Eye buttons reveal IDs separately. Saving, reloading or adding/removing
   contacts hides them. Aliases and names stay visible. Save retains extra
   aliases, rejects conflicts and shows the existing registry backup path.
   Reload after concurrent edits.
4. With Enter off say `Clanker buddy`, substituting your alias. Pause, verify
   the DM, status and `Clanker where am I`. Test a harmless draft before enabling
   automatic sending. There is no `Clanker confirm send` step.

`Clanker buddy Clanker buddy` selects only. `Clanker buddy <message>`
(such as `Clanker buddy Are you free tonight?`)
waits for quiet or Page Down/Back. For long messages select first, then dictate.
Selection persists until changed or cleared. Missing or ambiguous contacts
are refused. `Clanker switch to` waits for completion or asks for clarification.

Keep `contacts.local.json` in the launch directory or use
`OPENWHISPR_CONTACTS_PATH`. The editor shows the real path. Keep IDs and backups
out of Git. [Example identities](grill-with-docs/contacts.example.json) are
never real recipients.

## Read agent replies and Discord messages

In **Settings > General > Hands free and Read back**, keep **Hands-free spoken
commands** and **Spoken feedback** enabled. Select channels independently.

- **Read agent responses** reads supported finals, including typed and short
  turns. Existing transcripts stay silent on startup. For new Codex and VS Code
  Claude Code requests, Home reads brief progress and Away groups update
  sentences. Routine narration, tools, code, paths and internal notes are
  filtered. New progress replaces waiting updates per conversation. Questions
  and finals clear them. Active playback and explicit replays retain position.
- **Read Discord messages** defaults off. Enable it globally and for the contact.
- **Read clarification questions** defaults on independently of finals.
  New structured Codex cards begin “Question for you. Please answer.” In Away
  Call mode you can hear the list and receive a numbered DM. Choices restart
  at one. Long lists span messages. Busy sends silently. Disabling speech
  preserves the DM. [Answer in Codex](#answer-a-pending-codex-question).
- **Short helper summaries** opts into new Codex helpers, Claude Code subagents
  and dispatched workers. An alternate Piper voice reads the name and 1–2
  sentences (60 words/450 characters maximum), or points to the written answer.
  Extraction stays local. Disabling cancels helpers only, including Replay access.

Codex, Claude Code, Antigravity and Grok activity cards show worker status
regardless of lead. A quiet completion can still succeed. Each active worker
has its own orbiting robot. If pinned elsewhere, select **Follow latest
conversation** or choose the session. Reopening restores status silently.

Helpers appear under the identified lead conversation, otherwise in a separate
run conversation. Selection includes direct helpers. Task descriptions identify
Claude subagents. Model names identify dispatched workers. Copied history,
uncertain identities and background suggestions stay silent. The visualizer
shows each reply in turn. Listening resumes after all chunks
and queued replies. Replies beyond 12,000 characters direct you to the source.
Memory-citation trailers stay silent.

Local voices here are Cori for Codex, Lessac for helpers, Ryan for Claude and
LJ Speech for Antigravity. Put weights and matching `.onnx.json` under
`resources/tts/piper/voices/`. Keep `en_US-ryan-high` local (CC BY-NC-SA 4.0,
noncommercial, never bundle or redistribute). [LJ Speech download](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/ljspeech/high).
Override `OPENWHISPR_CLAUDE_PIPER_VOICE` or `OPENWHISPR_ANTIGRAVITY_PIPER_VOICE`.
Missing models fall back to the usual lead voice.

On a new machine install the agents and configure hooks separately.

- Codex watches local session completions. Keep Claude/Cursor hooks out of
  `~/.codex/hooks.json` and project `.codex/hooks.json` to avoid duplicate speech.
- Register the [Claude bridge](../scripts/claude-code-stop-hook.js) in
  `~/.claude/settings.json` for `Stop` and async `SubagentStop` as shown in
  its header. Preserve existing hooks.
- Cursor watches transcripts with an optional [Stop hook](../scripts/cursor-stop-hook.js).
  Orchestrator announces workers unless `AGENT_ORCHESTRATOR_WORKER_READBACK=off`.
  Hermes is optional.

### Use the readback inbox

**Hands Free** queues replies during dictation, cleanup and sending. Soft pause,
disabled channels and audio failures preserve unread entries. Restore permissions
and choose **Replay**. **Skip** cancels one active or pending entry. **Stop
readback** clears this queue without disabling future replies.

The conversation selector filters listening only. New finals add choices.
Hooks without session IDs cannot distinguish chats. **All** leaves earlier
filtered entries silent.

**Load saved replies** shows up to 50 overflow items silently. **Continue
loading saved replies** advances past damaged entries without deleting them.
Investigate storage warnings. Overflow and recovered Orchestrator replies
survive restart until playback acknowledgment or deliberate Skip. Ordinary
history resets. Replay recovered items manually.

### What Discord readback can and cannot read

Keep the selected approved DM loaded. Only new visible incoming messages
matching approved authors qualify. Test with a new message after selection.
Changing contact/app, removing the contact or revoking permission cancels
queued and active speech.

### Interrupt a spoken reply

Page Down/mouse Back stops playback including remaining chunks and reopens the
microphone. Spoken commands cannot reliably interrupt gated audio. Use Replay
to listen again. Cancel work in the agent.

## Control Spotify Desktop by voice

Install the [Spotify helper](../tools/spotify-mcp/README.md) and select a
track in Spotify Desktop. No chat target needed.

- `Clanker what is playing on Spotify?` announces playback, track and artist
  with spoken feedback.
- `Clanker resume Spotify` or `Clanker play Spotify` resumes the queue.
  `Clanker pause Spotify` pauses it.
- `Clanker next track on Spotify` or `Clanker previous track on Spotify` changes track.
- `Clanker pause` and `Clanker resume` wait for a possible “Spotify” suffix.
  Say `Clanker pause dictation` or `Clanker resume dictation` for immediate action.

**Controls → Movement → Equalizer style** offers Vesper letters, Prism pillars,
Orbit rings and Cracktro. **Show equalizer in** selects Desktop and VS Code
(default), Desktop only or VS Code only. Both views share settings.
Unselected views keep the blob. Audio routing stays fixed. Spotify MCP works locally. Pause or disable **Spotify equalizer** to restore the blob.

Speech restores the blob and fades Spotify to 25% of its Windows mixer
level even with the visualizer closed. After speech the previous level returns
unless you adjusted it manually.

## Open dashboards from the Voice Visualizer

Open **Hands Free > Voice visualizer > Dashboards**. In VS Code, **Tasks**,
**Memory** and **Orchestrator** open the corresponding panel tab pages.
Say `Clanker open tasks`, `Clanker open memory` or `Clanker open orchestrator`.
Allow the extension link with **Open** if prompted. The desktop visualizer uses
the desktop panel, as do Usage, Contributions, Experiments and System map.

**OpenWhispr** brings forward the desktop panel or opens it beside the VS Code
visualizer. **Fill pane** reflows with the desktop panel minimized or in tray.
Otherwise scroll or choose **Fit entire panel** or **Actual size**. Native
dialogs appear on the desktop. **Boise Drone Map** runs the launcher in
`Boise/Drone Leads` and opens Command Center in your browser.

Use arrows to change views, Tab for shortcuts and Escape, Visualizer or
Dashboards to close. Activity scrolls and speech continues. Reduced motion
skips transitions. For failures check Orchestrator installation. After updating,
use **Restart Extensions** if prompted, then reopen the visualizer.

## Helper blobs and code streams

**Controls** previews a simulated worker without provider calls. Size, orbit
speed, deformation and flow speed apply immediately and save automatically.
Worker **Reset** restores only those four.

Helpers move independently, bounce softly and grow within available space.
Two-way symbols illustrate activity without message text. The lead decides
team composition. One-way streams show a finished result reaching the combining
worker. Paused or reduced motion hides streams and bounces.

Speaking pauses its orbit. Repeat calls reuse it. After one idle
minute it returns to the blob unless recalled. Reload clears workers in all views. VR also offers **Reset workers**.

## Use the separate VR prototype

Keep OpenWhispr running. Use **OpenWhispr: Open VR** in VS Code,
[Open VR in Edge.cmd](<../tools/vr-visualizer/Open VR in Edge.cmd>) or
`npm.cmd run vr:edge` from the repo. For `npm.cmd run vr` open the full private
address in external Chrome/Edge within five minutes. Keep the launcher open
until Ctrl+C. Choose **Enter VR** or use preview if unavailable.

- Point and release to select. Stick left/right changes menu pages.
  **Recenter** uses current facing and eye height. Close or **Hide all panels**
  leaves a Menu handle. PC companion controls also toggle the menu.
- **World and panels** adjusts code rain, shows read-only Codex/Claude history
  and browses workspace UTF-8 files up to 256 KiB. Grip moves panels, two grips
  resize. Positions last until reload. Skill attachment and some Hands Free
  controls remain unavailable.
- **Record VR** captures headset view, system playback and Windows default
  microphone subject to mute/routing. Check red REC timer. **Stop recording**
  and wait for the MP4 name in `output/vr-recordings/`. VR exit or disconnect
  stops recording with 15-second connection grace and 30-minute cap.
- **Play and browser** controls experimental Firefox capture by ray, scroll
  and keys. Dock locks placement. Hiding ends capture but leaves Firefox open.
- **Space Invaders mode** uses right-controller X/Y and trigger fire.
  Aim at controls to pause. Use Menu to return or restart.

Visuals follow muted readback audio. Earlier Edge checks confirmed appearance,
recenter and pointer. Latest panels, headset audio, hands and performance need
live checks. See [VR development](VR_DEVELOPMENT.md).

## Record meetings and save a text document

1. Obtain agreement, choose local/cloud **Meeting transcription** and check
   microphone plus system audio. Start from Notes/meeting controls and verify
   both sides in **Transcript**.
2. **Stop**, wait for final flush, then review text and speaker labels.
   **Export > As Plain Text (.txt)** or **As Markdown (.md)** separately from
   summaries. JSON also supports plain text. SRT requires timestamps.
3. **Enhanced > Generate Notes** requests recap, discussion, decisions,
   actions and follow-ups. After Stop, a custom action can include Risks.

```text
Summarize this completed meeting. Start with a short executive recap, then include
Decisions, Action items, Risks, and Follow-ups. Use only the transcript and manual
notes. Preserve speaker labels. Give owners and deadlines only when stated,
otherwise write "not specified." Say "none stated" for an empty section. Do not
invent commitments or replace the source transcript.
```

Check names, commitments and dates before sharing. Meetings don't automatically
generate or read notes. Disable unrelated readback separately. Dictation recovery
and ordinary audio history exclude meetings.

On failed save use **Review recovery** to copy text and **Retry** to save.
**If only kept in this window, keep OpenWhispr open.** A crash can lose
unconfirmed writes. Confirmed local copies reopen silently without auto-saving.
Restored notes follow sync settings.

Changed, removed or replaced notes require manual reconciliation. Identical
saved notes clear recovery without rewriting. Unresolved notes block another
recording on that note. Storage failures can block all new recordings.
Use **Check storage again** after recovery or cleanup.

## Stop the app completely

X hides to tray. Right-click the tray icon → **Quit** to stop capture,
playback, watchers and managed services. Independent apps stay open.
If the paired dev runner survives, press Ctrl+C in its original terminal.
For hangs, identify the exact process tree. Never kill all Node/Electron processes.

## Recovery and troubleshooting

### A recording never finishes because of background noise

Mute or commit first. Continuous hands-free capture stops at **30 minutes or
64 MiB** of retained encoded audio, whichever comes first. This releases capture
without transcribing, cleaning, pasting or sending.

Copy numbered parts in order from the displayed local `recording-recovery`
folder. Files stay until manually removed and never auto-upload. Resume with
**Retry** or your hotkey. **If saving fails, keep the app open.** Audio remains
in memory and new capture is blocked. Free space and retry saving.

### A send is slow or the transcript sounds wrong

Compare transcription, cleanup and paste/send processing times under **Last
result**. A dash means unmeasured. Check microphone, profile, levels and STT
for raw errors. For cleanup errors inspect model and prompt. Change one thing
at a time and separate cold starts from recurring delay.

### Readback is silent, clipped, or repeats

Check toggles, contact, conversation, inbox and Piper assets. Trace the input
strip through mixer bus to headset or Discord return. For clipping test one
[noise suppression](https://support.discord.com/hc/en-us/articles/360040843952-Krisp-FAQ)
setting at a time on each leg. Check echo. Stop automatic sending before
investigating feedback loops or duplicate hooks.

### Memory use or Windows crashes

Model weights, GPU buffers and Electron consume memory. Usage alone cannot
diagnose leaks. Record time, model, stage and stop code. Queue, watcher and
capture limits don't establish all-day stability or a crash fix.
See [Debug mode](../DEBUG.md) and [dashboard limits](hands-free-dashboard.md).
Redact speech, identities and credentials before sharing logs.

## Private data and safe updates

Development usually uses `%APPDATA%\OpenWhispr-development`. Verify the running
profile. Protect plaintext `readback-overflow`, recovery audio, contacts,
backups, transcripts and logs. Local transcription and cleanup still allow
agents, Discord, Away, cloud processing and sync to transmit data.

Back up code and private configuration before replacing this fork. Test
overlapping upstream speech updates in a separate branch or worktree.
See the [current handoff](../CLAUDE_HANDOFF.md) and
[collaboration workflow](AI_ORCHESTRATION.md).
