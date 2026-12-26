# Idea Backlog

August 25, 2026. Historical commands and checkboxes reflect the original
discussion. See [manual](../USER_MANUAL.md), [feature inventory](../../COLLABORATOR_FEATURES.md)
and [handoff](../../CLAUDE_HANDOFF.md) for current behavior.

## Requested for later, September 6, 2026

- [ ] 24. `command answer question` — route one dictated response to the
  verified visible Codex async Question card in active VS Code. Report
  missing, ambiguous or changed fields without chat fallback. Manual submission
  only. Reselect after one dictation or two minutes. Switch targets to exit.
  Local regression coverage passed. Live Windows check pending.

The [audit](../AUDIT_2026-09-06.md) fixed unread-reply loss during soft pause
or readback-off by retaining pending entries for Replay. Long-idle reliability
and background-noise holds remained open. Speech guards and mute timing stayed
unchanged. See the audit for meeting Retry, transcript flush/order, navigation,
IPC, API, dependency and locale fixes.

## Status update — September 4, 2026

- **3, 5, 20, 22** — Discord supported direct aliases without platform-first
  switching, optional bodies and persistent recipients. `7597a0b9` added contact
  editing and individual readback permissions. Teams remained deferred.
- **6–10** — Conversation filtering, Piper, physical interruption and measured
  target/stage/STT/cleanup/send status were available alongside Replay/Skip.
  Playback gated the mic. Voice-turn correlation, command diagnostics and memory
  profiling remained incomplete. Gemma was preferred for existing cleanup.
  Verify actual Whisper, Parakeet or Nemotron selection separately.
- **1, 4, 11, 14, 16–19** — Home/Away and private Discord calls existed.
  `7597a0b9` saved incoming overflow and paused runaway capture without sending.
  Hard suspend, phone viewing, mandatory confirmations and draft expiration
  or recovery remained proposals.

Reported 98 focused tests, typecheck, lint and renderer build passed.
Restart and live voice/Discord checks remained pending. No crash fix established.

## Historical checklist

Keep unresolved entries unchecked until implemented and verified on the PC.

- [ ] 1. **Hard suspend** would release the mic for calls. Low priority given
  mute and soft pause.
- [ ] 2. **Soft pause** needs long-idle and Claude Code/Codex/Cursor/Discord
  switching checks.
- [x] 3. **Private messaging** opens approved Discord DMs by ID. Avoid user
  tokens and self-bots. Teams later.
- [ ] 4. **Review before send** deferred for Discord. Require confirmation for
  future Teams sends.
- [x] 5. **Private contacts** use ignored root `contacts.local.json` and
  `src/helpers/approvedContacts.js`. Map one-word aliases to exact platform
  identities. Reject placeholders, missing IDs and guessed names. Commit
  examples only.
- [ ] 6. **Agent readback** includes every enabled Codex/Claude final.
  Consider voice-only filtering.
- [ ] 7. **Local cleanup** for replies/drafts proposed Qwen/llama separately
  from Parakeet recognition. Preserve raw commands and useful cues like “Docked.”
  Suppress repetitive risk labels, markup, “dot” and dash artifacts like “gamma.”
- [ ] 8. **Local speech** should allow replacing SAPI with natural free voices.
- [ ] 9. **Parakeet** should improve mute-to-send time and command tails.
- [ ] 10. **Diagnostics** should show target, mic, pause, readback and last
  command decision.
- [ ] 11. **Risky actions** need confirmation review for human sends, terminal
  Enter, code replacement or closing apps.
- [ ] 12. **Intents** include `ask Codex`, `ask Claude`, `message Manny`,
  `reply here` and `dictate note`.
- [ ] 13. **Logging** should record decisions and transitions without private text.
- [ ] 14. **Remote viewing** could show chat/send status. Interim TeamViewer or
  phone workflow copies Teams text into Codex. Request summary, drafting,
  polishing, shortening or tone per message.
- [ ] 15. **Tone** via Clipboard or voice could favor casual Discord and
  polished professional Teams replies.
- [ ] 16. **Draft readback** should announce recipient and full text remotely,
  with opt-out at the keyboard.
- [ ] 17. **Confirmation** could accept “send it” alongside `command confirm send`
  only for an active read-back draft.
- [ ] 18. **Expiration** could cancel pending drafts after about three minutes
  and play a cue.
- [ ] 19. **Recovery** could retain the last expired draft locally for reuse.
- [x] 20. **Open only** via `command switch to Discord` then
  `command switch to <alias>` uses approved user/channel IDs through `discord://`.
  No paste/send. Test with headset after populating IDs.
- [ ] 21. **Consistent prefix** used `command` and familiar phrasing such as
  `command switch to Manny`.
- [ ] 22. **Platform first** proposed `command switch to Discord` or
  `command switch to Teams` before `command switch to Manny` to avoid mishearing
  `switch to Manny on Teams`.
- [ ] 23. **Explicit draft edits** included `command polish reply`,
  `command clean this up` and `command make it formal` without rewriting commands.
