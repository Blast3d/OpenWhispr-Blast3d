# Domain Glossary

Updated September 4, 2026. See the [user manual](../USER_MANUAL.md) for setup and
the [current handoff](../../CLAUDE_HANDOFF.md) for verification status. Terms marked
proposed are not implemented commands.

## Core Terms

**Always-listening dictation**

A mode where OpenWhispr re-arms recording after each completed transcription/send cycle. In the current workflow, the headset mute switch often acts as the practical utterance boundary.

**Soft pause**

A spoken pause state entered with commands like `command pause`. Normal speech is discarded and readback is cancelled, but the app still listens so `command unpause` can be heard. This does not release the microphone.

**Hard suspend**

A proposed general-purpose control that fully releases the microphone for calls.
Do not confuse it with soft pause or the implemented automatic capture safety
pause. Speech cannot resume a microphone that is not listening.

**Capture safety pause**

An implemented dictation limit: 30 minutes or 64 MiB of retained encoded audio
pauses capture without transcription/send and saves local recovery parts. Resume
requires Retry or the normal start hotkey, and successful recovery if saving failed.
This does not limit meeting recording or change normal mute-to-send behavior.

**Home/Away profiles**

Named OpenWhispr microphone/Piper output presets. Home uses the Arctis microphone;
Away listens to the incoming Discord virtual cable. Both request Voicemeeter for
Piper. Profiles do not configure the call, mixer buses, or send recipient.

**Spoken target command**

A command embedded in the transcript that changes or uses the auto-submit target, such as `command send to VS Code` or `command switch to Discord`.

**Trailing command**

A spoken target command at the end of an utterance. The body before the command is pasted or sent; the command words are stripped.

**Prefix-anchored command**

A command at the beginning of an utterance where the command needs parameters before the body. Current example: `command message <name> <body>`.

**Auto-submit target**

The app or tool OpenWhispr will focus and paste into. Current targets include VS Code/Codex, VS Code/Claude Code, Discord, Cursor, Windsurf, Notepad, Chrome, Edge, and browser.

**Auto-send**

After paste, OpenWhispr presses Enter/send automatically. This is convenient for Codex/Claude but riskier for human chat.

**Readback**

Text-to-speech output for supported final agent responses or new messages from the
selected approved Discord contact. It can arrive independently of an OpenWhispr
send; agent and Discord readback have separate global settings.

**Readback inbox**

The Hands Free page's observable reply queue/history, with Replay, Skip, Stop,
and an agent-conversation selector. It is separate from outgoing dictation.
Ordinary history is session-local; overflow is saved on disk and loaded without
automatically speaking or acknowledging it.

**Final-only readback**

The user preference that Codex/Claude progress, tool activity, and thinking/status messages should not be spoken. Only the final answer should be read aloud.

**Pushed readback**

Readback triggered by an event source, such as the Codex session transcript watcher or Claude Code `Stop` hook. This is preferred over UI scraping when available.

**Polled readback**

Readback that polls another app's visible UI through Windows UI Automation. Current Discord readback uses this. It is useful but fragile.

**Contact allow list**

An explicit list of Discord contact aliases allowed for hands-free message sending. Default should be deny-all.

**Exact DM sidebar match**

A safety check where OpenWhispr only opens a Discord DM if the visible DM sidebar contains exactly one case-insensitive match for the requested contact.

**Voice turn**

A single utterance from start recording to transcription completion, including detected commands, target routing, paste/send, and optional readback.

**Voice turn correlation**

A proposed mechanism that links a pushed Codex/Claude readback event to the voice turn that caused it, so typed/manual turns do not get read aloud unexpectedly.

## Bounded Contexts

**Capture**

Microphone lifecycle, audio activity detection, headset mute behavior, always-listening restart, pause/suspend.

**Recognition**

Parakeet/Whisper/cloud transcription, streaming partials, command phrase recognition, cleanup model behavior.

**Command Routing**

Parsing spoken commands, resolving targets, applying safety policies, setting environment-backed target modes.

**Target Control**

Focusing app windows, selecting VS Code composer surfaces, selecting Discord DMs, pasting text, pressing Enter.

**Readback**

Capturing final responses, truncating speech text, TTS provider selection, preventing self-capture.

**Policy and Safety**

Allow lists, confirmation steps, target permissions, dangerous-action gates, privacy-safe logging.
