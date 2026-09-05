# OpenWhispr fork user manual

For the Windows hands-free workflow in `Blast3d/OpenWhispr-Blast3d`.
Checked against the local source on September 4, 2026.

This manual includes the dashboard and long-session safeguards committed in
`7597a0b9`. Those changes need an app restart to load and still need a live audio test.
An upstream OpenWhispr installer does not necessarily contain this fork's features.
For the original-versus-fork comparison, see [Collaborator features](../COLLABORATOR_FEATURES.md).

## Find what you need

- [Start and use dictation](#start-and-use-dictation)
- [Choose speech, cleanup, and readback models](#choose-speech-cleanup-and-readback-models)
- [Spoken commands](#spoken-commands)
- [Home and Away audio](#home-and-away-audio)
- [Set up Discord contacts and messaging](#set-up-discord-contacts-and-messaging)
- [Read agent replies and Discord messages](#read-agent-replies-and-discord-messages)
- [Record meetings and save a text document](#record-meetings-and-save-a-text-document)
- [Stop the app completely](#stop-the-app-completely)
- [Recovery and troubleshooting](#recovery-and-troubleshooting)
- [Private data and safe updates](#private-data-and-safe-updates)

## Start and use dictation

1. Start your existing fork build. To run this checkout with logs visible in a
   VS Code PowerShell terminal, use:

   ```powershell
   Set-Location C:\Users\jacob\openwhispr
   npm.cmd run dev
   ```

   Leave that terminal open. Startup scripts can build native helpers and download
   required assets. Do not launch a second copy while another session is running.

2. Open **Settings > General**. Choose the correct **Audio profile** and check
   **Microphone**. Finish onboarding and microphone permissions if prompted.
3. In **Hands free and Read back**, enable **Hands-free spoken commands** and
   **Always listening**. Enable **Spoken feedback** for short confirmations.
   Keep **Require command before trailing commands** enabled.
4. Start with **Press send after spoken target paste** turned off in the
   **Clipboard** settings. This lets you inspect a draft before enabling Enter/send.
5. Say `command switch to notepad`, then dictate a short test. Notepad must be
   available. Check the target shown in the status strip before using a real chat.
6. Mute your headset, or allow the normal quiet interval, to finish the utterance.
   OpenWhispr transcribes, cleans up, and pastes it. With automatic send enabled,
   it also presses Enter. Unmute to keep dictating.

With spoken feedback enabled, startup announces the configured destination.
`command where am I` reports that destination again; it is not a filesystem or
GPS-location command. The displayed target is configuration, not proof that a
remote app received a message.

Always-listening retries temporary failed starts. If it stays inactive, check the
microphone, onboarding, and any safety-pause notice before using the normal
dictation hotkey shown in your settings. Do not assume that key is always Windows;
it is configurable.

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
| Readback       | Speaks confirmations and supported incoming replies                     | Piper text-to-speech                       |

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

Say the word **command**, not the punctuation. Use the following canonical forms;
some recognition aliases are accepted, but these are easier to troubleshoot.

| Say                                                | Result                                                                                                      |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `command switch to codex`                          | Select the VS Code/Codex destination.                                                                       |
| `command switch to claude code`                    | Select the VS Code/Claude Code destination.                                                                 |
| `command switch to cursor`                         | Select Cursor's supported composer.                                                                         |
| `command switch to discord`                        | Select Discord; this alone does not select a person.                                                        |
| `command buddy`                                    | Open and pin the approved Discord contact whose alias is `buddy`; no message body means no message is sent. |
| `command message buddy Are you available?`         | Select that approved contact and process the supplied message body.                                         |
| `Here is my message. command send to VS Code`      | Strip the command words and route the preceding message to VS Code.                                         |
| `command send now` or `command finish`             | Finish the current utterance without waiting for the ordinary quiet timeout once recognized.                |
| `command where am I`                               | Speak the configured target/contact.                                                                        |
| `command clear target` or `command stop auto send` | Clear targeted auto-submit; this is not microphone mute or app shutdown.                                    |
| `command pause`                                    | Soft-pause normal dictation while retaining command listening.                                              |
| `command resume` or `command unpause`              | Resume from soft pause.                                                                                     |
| `command home audio`                               | Select the Home audio preset.                                                                               |
| `command away audio`                               | Select the Away audio preset.                                                                               |
| `command stop readback`                            | Disable agent-response readback and stop current speech. The separate Discord toggle is unchanged.          |
| `command start readback`                           | Enable agent-response readback; it does not enable Discord readback.                                        |

`buddy` is an example alias, not a bundled contact. You can also use
`command buddy <message>` or `command switch to buddy` after adding the contact.
Subsequent ordinary utterances keep going to the pinned person until you switch
contact/app or clear the target. There is no implemented `command confirm send`
approval step: automatic Enter is controlled by the paste/send setting.

Other recognized app targets include Windsurf, Teams, Notepad, Chrome, Edge, and
Browser. Recognition does not guarantee that an app is installed, its composer can
be found, or it supports incoming readback. Teams does not have the equivalent
completed approved-contact Discord workflow. Legacy Hermes support requires a
separately installed/configured runtime and is not required for this setup.
Terminal targets can execute pasted text when Enter is enabled; do not use them
for a routine messaging test.

Immediate commands still depend on the speech engine producing a recognized
phrase. A contact-name-only prefix waits for the utterance boundary so it can
distinguish opening a DM from a message with a body. For a long first message,
select the person first, then dictate normally; inspect any one-utterance
contact-plus-message test before enabling automatic send.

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
3. Say `command where am I` and confirm the spoken answer reaches your headset.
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
5. Say `command where am I`. Confirm the reply is audible on the phone and does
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
4. Optionally enter the DM channel ID if you have verified it. Leave it blank
   rather than guessing. Choose whether that contact may have messages read aloud.
5. Save. The form rejects invalid/conflicting aliases and IDs. If the file changed
   elsewhere, reload before trying again. An existing file gets a backup, whose
   path is displayed after saving.
6. With automatic Enter still off, say `command buddy`. Verify the correct DM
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
`command where am I` and the visible DM before the first send.

## Read agent replies and Discord messages

In **Settings > General > Hands free and Read back**:

- **Spoken feedback** controls short confirmations and is also needed for this
  hands-free readback workflow.
- **Read agent responses** enables supported agents' final replies, not their
  thinking, progress, or tool narration.
- **Read Discord messages** is independent and off by default. Enable it only
  when wanted, and allow readback for the selected contact in the editor.

Keep **Hands-free spoken commands** enabled as well. Turning on the agent toggle
does not turn on Discord readback, and a per-contact permission cannot override a
global off setting.

Codex supplies local session completion events. Claude Code uses the bundled
[Stop hook](../scripts/claude-code-stop-hook.js) with the authenticated local app
bridge. Cursor has a local transcript watcher and an optional
[Stop hook](../scripts/cursor-stop-hook.js). A fresh machine needs the relevant
agent installed and any required hook registered in that agent's configuration;
copying this repo alone does not install global hooks. Preserve existing hooks
when configuring them, and check for duplicate event sources if replies repeat.
Hermes is optional, not a prerequisite for Codex or Claude readback.

Existing transcript contents are baselined on startup, not read aloud as new
replies. New final replies may include typed/manual agent turns, not just those
started by your voice. Use the inbox conversation selector to narrow that down.

### Use the readback inbox

Open **Hands Free**:

- Pending replies wait until your active speech, cleanup, and send finish.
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
ordinary in-memory history does not. Storage warnings need attention.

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
