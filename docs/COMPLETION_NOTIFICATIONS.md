# Away completion calls and Discord messages

**Off** by default. **Away only.** Approve one contact with Discord user and
DM channel IDs. Windows Discord needs no user token.
Keep IDs, text and history outside Git.
`OPENWHISPR_CONTACTS_PATH` selects the registry.
`OPENWHISPR_DISCORD_NOTIFICATION_SENDER` pins the signed-in display name checked
with the channel on each action.

## Behavior

| Mode | Result | Question |
|---|---|---|
| Call | Call and ask before reading | DM, plus enabled live Codex speech |
| Busy / message-only | Full DM | Silent DM |
| Off | Normal local readback | Agent interface |

`turn` (default) triggers on selected lead finals, even before project completion.
`project` requires explicit result submission. Ordinary replies still reach the
inbox and can play over active Away audio in Call mode. Progress, tools, helpers
and historical recovery never dial.

Questions never dial. Discord copies never focus answers. Reply in Codex.
**Read clarification questions** operates independently of agent readback.
Speech matches numbered DMs. Each question starts at **Choice 1**. Long lists
split between questions where possible.

1. Answer and say **“Hello”** or **“Hello, can you hear me?”** within 30 seconds
   of dialing. Pickup requires the matching participant and greeting.
2. Wait for **“Hey Jake, it's Clanker. Your project's done. Should I read the
   update?”** or **“Hey Jake, it's Clanker. Your answer is ready. Should I read it?”**
3. Say **“Yes, read it”**, “go ahead” or “yes” for speech. **“No”**, “I'm busy”
   or “message me” requests a DM. OpenWhispr rechecks the connection before
   acting on early replies. Unclear answers bypass dictation. Declines, missed
   greetings, speech failures, overlong updates or 20 seconds without a clear
   choice trigger a full DM.
4. After playback or DM attempt, Disconnect rechecks sender, DM, participants and
   the original connection. It can leave if only the caller remains. Changed
   calls or ambiguous controls block it. For `callEndStatus` `blocked` or `unverified`, check Discord manually.
   No repeated click or automatic redial.

## Check the setup

Open the approved DM and **Settings > Preferences > Audio profile > Check Away
calls** in the profile holding Call settings. Development and Notifications
are separate. Away only reroutes audio. This read-only check covers input,
speech, Piper, B1 and open DM. Check Discord devices via [Away audio setup](USER_MANUAL.md#away-setup-phone-voice-through-a-discord-call).

Enable spoken commands, feedback and always-listening. A missing voice, stopped
mixer or muted/disconnected B1 triggers DM fallback. Unreadable mixer state stays unknown.
Custom output bypasses B1 checks.

- During dialing, active speech/manual capture can finish. Silent automatic
  listening resumes for “hello” on participant detection. The greeting takes
  priority, preserving interrupted replies. Piper gates recognition while speaking.
  Listening restart is scheduled after 150 ms, plus startup and recognition time.
- Pre-armed Piper requires matching text, executable, voice, device, volume,
  parent and gated `play` line. Mismatch uses cold playback. Preparation expires
  after 90 seconds or flow/runtime end, independently of `stopSpeech`.
- Read-only PowerShell `observe` performs fresh locked FindAll scans without
  focus, control or clipboard changes. Poll every 250 ms or 750 ms
  on one-shot fallback. Timeout returns `unavailable`. Observer exits after
  conversation, EOF, `exit`, 120 idle seconds, 2,000 requests or window change.
- Check `callStatus` and `callReason`. Active voice target, approved handle,
  participant, `confirm_answer`, pinned connection and fresh playback checks
  must agree throughout. Presence or DM header alone cannot verify pickup.
  Ringing, deafened recipients or lost verification block playback.
  Lost verification cancels speech and triggers DM fallback.
  `callTimeline` holds 32 transitions without contact details. `greeting_audio`
  matches Piper `playing` to `ready` text. Polling estimates local timing.
  Verify phone audio by approved test call.

### Change notification mode

Run from checkout with app open. Substitute alias or ID.

```powershell
node scripts/completion-notifications.cjs mode call <approved-alias>
node scripts/completion-notifications.cjs mode call <approved-alias> project
node scripts/completion-notifications.cjs mode message
node scripts/completion-notifications.cjs mode off
node scripts/completion-notifications.cjs status
node scripts/completion-notifications.cjs retry-call <same-stable-id>
```

Mode switches keep contact, trigger, agent and dictation target. Say `Clanker busy` or `Clanker message only` to replace pending speech
with messages, `Clanker call when done` to resume calls, or `Clanker notifications off`
to stop remaining parts. In-flight messages cannot be recalled.

## Worker interface

Keep the loopback bearer token in `~/.openwhispr/cli-bridge.json` secret.

```text
GET  /v1/completion-notifications
PUT  /v1/completion-notifications/settings
     {"mode":"message","contactAlias":"approved-alias"}
POST /v1/completion-notifications
     {"id":"project:stable-run-id:final","type":"result",
      "project":"Project name","text":"Complete final answer"}
POST /v1/completion-notifications/retry-call
     {"id":"project:stable-run-id:final"}
```

```powershell
node scripts/completion-notifications.cjs notify project:run-id:final result.txt result
node scripts/completion-notifications.cjs notify project:run-id:question-1 question.txt question
```

Finals cover Codex, Claude Code, Cursor and Orchestrator. Questions cover
Codex explicit tools and Orchestrator events. Others use `type: "question"`.
Discord replies cannot answer or execute commands. `accepted: true` confirms local
persistence only. Check delivery separately. Home/Off and unsafe retries return
`accepted: false`.

## Delivery safeguards and limits

- Persist before action. Duplicate IDs suppress repeats. Changed content is
  rejected. Never change IDs to bypass uncertainty. Restart holds recovered
  records. Check `held`, `partial`, `failed` or `uncertain` before acting.
  The ledger stops at 1,000 records or 20 MiB.
- **One explicit retry** within ten minutes of completion requires the same ID,
  session, contact, Away Call readiness, idle desktop, no active delivery,
  observed unanswered ringing without unknown states and complete verified DM.
  Inspect attempt proof, completion time and `callRetryCount`. Admission consumes
  the attempt even on cancellation. The DM never repeats.
- Refuse over 100,000 characters. Split intact text and links into ≤1,800 UTF-16
  units per part without splitting emoji. Initialize Chromium accessibility.
  Require one verified populated DM, no competing call, foreground focus and
  empty composer (U+FEFF allowed). Dialogs can block focus.
- Paste, verify exact text, press Enter, then require a new visible message
  and cleared composer before advancing `sentParts`. Restore clipboard formats
  only if unchanged. Check attention notices, `messageStatus`, `messageStage` and
  `receiptVerified`. Uncertain sends require review.

## Rollback

Set `off` without restarting. Preserve `<OpenWhispr user data>/completion-notifications.json`
across builds. Notifications uses the canonical checkout and staging profile.
