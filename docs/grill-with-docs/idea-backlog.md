# Idea Backlog

Date: 2026-08-25

## Requested for later, September 6, 2026

Audit update: item 24 now has a local implementation with automated regression
coverage; its checkbox remains open pending a live Windows check. Say the command
with one visible Codex async Question card in the active editor. The next
dictation fills that verified field without Enter. Selection expires after two
minutes; unknown/ambiguous/changed fields refuse chat fallback. Repeat the command
for another dictation, or switch targets to leave answer mode. Submission is
manual. See the [audit report](../AUDIT_2026-09-06.md).

The audit also fixed the item-2-related loss of unread replies on soft pause:
pause/readback-off now retain pending entries for Replay. It did not establish
that every long-idle pause scenario is fixed. The separate background-noise hold
remains open, with speech guards and mute-to-send timing preserved. Meeting Retry,
final transcript flush/order fixes, navigation/IPC/API hardening, dependency
updates, and locale coverage are described in the current manual and inventory.

- [ ] 24. `command answer question`
      Open/focus the active Codex question's answer field in VS Code so the next
      dictated response answers that question. The user reports that dictation
      currently goes to the normal steering/queued-message composer instead.
      Preserve deliberate command-prefix handling. If no question answer field
      can be identified, report that state without typing into another composer.
      Local implementation: one verifiable visible field, one dictation, no
      automatic submission. Multiple ambiguous cards refuse selection. Live
      validation is still pending; see the audit update above.

## Status update — September 4, 2026

The numbered checklist below is the historical August backlog; its original
checkboxes are preserved, not presented as fresh live-test results. Use the
[user manual](../USER_MANUAL.md), [feature inventory](../../COLLABORATOR_FEATURES.md),
and [handoff](../../CLAUDE_HANDOFF.md) for current behavior.

- **3, 5, 20, 22 — Discord:** approved-contact opening now includes direct alias
  commands, optional message bodies, and pinned subsequent sending. Platform-first
  is no longer required for a direct approved Discord alias. The contact editor
  and per-contact readback preferences are committed in `7597a0b9`.
  Teams parity is still deferred.
- **6 — Readback:** final answers remain the source, now with an agent-conversation
  selector. Voice-turn-only correlation remains proposed.
- **7, 9 — Models:** Gemma is the user's preferred cleanup LLM. Whisper, Parakeet,
  and Nemotron are STT choices; inspect the actual selection. Ordinary dictation
  already has cleanup, while explicit draft-edit voice commands remain proposals.
- **8 — TTS:** Piper is implemented for this workflow; replacing SAPI is no longer
  the next task. Physical interruption exists, but the microphone is still gated
  during playback.
- **10 — Diagnostics:** the new status strip shows configured target/contact,
  stages, and measured STT/cleanup/send times; the inbox adds replay/skip controls.
  It is not a complete command-decision or memory profiler.
- **14 — Away:** private Discord-call audio routing and Home/Away presets exist.
  A built-in phone screen-viewing companion does not.
- **4, 11, 16–19 — Confirmation/drafts:** no new mandatory Discord send confirmation,
  expiring draft queue, or voice draft-recovery feature is implemented. Inbox
  recovery concerns incoming replies, not unsent drafts.
- **Long-session safeguards:** locally saved overflow and no-send capture safety
  pauses were approved and committed in `7597a0b9`. Recovery audio and explicit restart do
  not constitute the general-purpose hard-suspend UI proposed in item 1.

The preceding implementation pass reported 98 focused tests plus typecheck, lint,
and renderer build passing. New main/preload behavior still needs a restart and
live voice/Discord checks; no hardware blue-screen fix is claimed.

## Historical checklist

Use this as the running checklist for topics we have grilled. Keep entries short enough to scan quickly, with just enough detail for handoff. Leave items unchecked until they are implemented and verified at the computer, even if parts already work.

- [ ] 1. Hard mic suspend for calls
      Add a true suspend mode that releases the microphone. Not urgent because headset mute and soft pause work well enough for now.

- [ ] 2. Soft pause reliability
      Check whether soft pause hangs after sitting too long, or after switching between Claude Code, Codex, Cursor, and Discord.

- [x] 3. Safe private-message switching for Discord, then Teams
      Discord slice done for now: approved contacts + open-by-ID DM. User fills `contacts.local.json` as the address book. Teams still later. Stay ToS-safe and avoid user tokens/self-bot behavior.

- [ ] 4. Draft-review-confirm for private messages
      Deferred. User does not need Discord send confirmation now. Teams should still require confirmation every time when that path is built. Discord can revisit later if send returns.

- [x] 5. Private approved contacts JSON
      Store real pre-approved contacts in the root `contacts.local.json` file, ignored by Git. First version should use single-word spoken aliases only, such as manny, dak, or havoc. Each entry maps that alias to exact platform identity data, such as Discord handle/user ID and later Teams user ID. Commit only an example schema if needed; never commit real contact data. If a contact has no exact approved platform ID, OpenWhispr should refuse to send rather than guessing from display name.
      Implemented: `src/helpers/approvedContacts.js`. Fill real snowflake IDs in `contacts.local.json`; placeholders are refused.

- [ ] 6. Codex/Claude readback policy
      Current choice: read every final answer while readback is enabled. Later option: read only answers triggered by OpenWhispr voice turns.

- [ ] 7. Local cleanup for agent responses and drafts
      Run local text cleanup only on agent responses and drafted outgoing messages, not every raw transcript or command. Parakeet remains the speech-to-text engine; grammar/noise cleanup should be handled by the local LLM stack, such as the current Qwen/llama cleanup path. Output should be plain useful text: no risk-level chatter, punctuation chatter, markdown clutter, standalone "dot," or dash/hyphen artifacts read as "gamma." Keep useful confirmations like "Docked" because they tell the user the answer was recorded.

- [ ] 8. Better free/local TTS
      Add a swappable TTS backend so Windows SAPI can be replaced with a more human-like free/local voice.

- [ ] 9. Parakeet speed plus accuracy
      Tune for fast, accurate command loops: especially time from headset mute to sent text and reliable command tails.

- [ ] 10. Voice workflow diagnostics
      Add a simple status/debug view showing current target, mic state, pause state, readback state, and last command decision.

- [ ] 11. Dangerous-action safety gates
      Require confirmation for risky actions like sending human messages, pressing Enter in terminals, replacing code, or closing apps.

- [ ] 12. Intent-based voice commands
      Move beyond app names. Examples: `ask Codex`, `ask Claude`, `message Manny`, `reply here`, `dictate note`.

- [ ] 13. Privacy-safe logs
      Log state transitions and command decisions without logging full dictated messages or assistant responses by default.

- [ ] 14. Phone/remote viewing companion
      Later idea: show the target chat screen or send state on a phone so hands-free messaging can be visually checked away from the PC. TeamViewer is an acceptable workaround for now; built-in support is low priority. Interim Teams workflow: copy Teams text from phone/TeamViewer into VS Code/Codex, then direct the agent by voice per message: summarize, draft, polish, shorten, or respond in a specific tone. No rigid default is needed for pasted text. Teams reply tone should usually be polished/formal because messages may go to bosses or coworkers.

- [ ] 15. Channel-specific reply tone switch
      Add a Clipboard settings switch or mode control for reply tone. It should automatically use casual/short-practical tone for Discord and formal/polished tone for Teams, with voice-command handling able to switch modes as needed.

- [ ] 16. Toggle full draft readback before send
      When away from the keyboard, read the full draft and recipient before sending so the user can catch wrong text or wrong recipient. Add a Clipboard setting to turn this off when hands-on at the PC and the draft is visible.

- [ ] 17. Natural confirmation phrases
      For Discord draft confirmation, allow natural phrases like "send it" after the draft has been read back. Do not require only a strict phrase like `command confirm send`, but keep confirmation scoped to an active pending draft so random speech cannot send accidentally.

- [ ] 18. Pending draft timeout and reminder tone
      After reading back a draft, keep it pending for about three minutes. If the user does not confirm in time, expire/cancel the draft and play a tone or short cue so they know the send window closed.

- [ ] 19. Recover last expired draft
      Later action item: after a pending draft expires, keep enough local state to let the user recover or resend the last drafted message, instead of losing it completely.

- [x] 20. First Discord slice: safe DM open only
      First implementation should only open the correct Discord DM safely from an approved contact entry. Drafting, readback, confirmation, and send can come after identity matching is reliable.
      Implemented: `command switch to Discord`, then `command switch to <alias>` opens via `discord://` using the approved user/channel ID. Nothing is pasted or sent. Needs a live headset test after real IDs are filled in.

- [ ] 21. Standard command prefix and wording
      Keep every voice command prefixed with `command`. For safe DM opening, use familiar wording like `command switch to Manny` rather than inventing a separate phrase. Do not deviate from the standard unless there is a strong safety reason.

- [ ] 22. Platform first, person second
      For safety, require the user to switch target platform first, such as `command switch to Discord` or `command switch to Teams`, then switch to a contact with `command switch to Manny`. Avoid combined commands like `switch to Manny on Teams` for now because they are more convoluted and easier to mishear.

- [ ] 23. Command-triggered draft cleanup
      Add command-prefixed cleanup actions for drafts and mid-send edits, such as `command polish reply`, `command clean this up`, or `command make it formal`. Cleanup should be explicit so it does not rewrite raw commands or dictation unexpectedly.
