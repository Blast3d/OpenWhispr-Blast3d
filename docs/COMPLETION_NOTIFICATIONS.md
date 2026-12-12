# Away completion calls and Discord messages

This optional feature delivers the same lead-agent final replies that normally
reach the response inbox. A turn's final answer is the trigger; it is not proof
that an entire multi-turn project has finished. Tools can instead explicitly post
a project completion through the authenticated local endpoint below. Progress,
tool output, helper summaries and recovered historical replies do not trigger
calls. The selected-conversation filter still applies.

The feature defaults to **off** and operates only in the **Away** audio profile.
It requires one approved Discord contact with both a user ID and a DM channel ID.
Private IDs, output text and delivery history remain in the local profile, outside
Git. It uses the Discord desktop client without a user token or unofficial API.

Set `OPENWHISPR_DISCORD_NOTIFICATION_SENDER` to the expected local Discord display
name to pin the sending account. Every desktop operation then checks the signed-in
account area as well as the approved recipient channel. `OPENWHISPR_CONTACTS_PATH`
can select the existing private registry when running an isolated checkout.

## Behavior

| Mode                | Final result                                                   | Question                 |
| ------------------- | -------------------------------------------------------------- | ------------------------ |
| Call                | Call the approved contact, say “Hey, are you busy?”, then wait | Send the question by DM  |
| Busy / message-only | Send the full result by DM; no call or speech                  | Send the question by DM  |
| Off                 | Existing local readback behavior                               | Existing agent interface |

After the greeting, **“no,” “I'm free,” “go ahead,” or “read it”** means read the
result. **“yes,” “I'm busy,” or “message me”** means send it by DM. Unknown answers
are consumed rather than pasted into an agent; a 20-second availability timeout
uses the message route. Use a clear full phrase if a short word is missed.

Declined/unanswered calls and failed speech use the message route. The call waits
up to 30 seconds for a verified remote participant; “Voice Connected” alone does
not count as the other person answering. **OpenWhispr never invokes Disconnect.**
Answered calls remain connected until the user hangs up. A ringing attempt is
allowed to expire through Discord. OpenWhispr does not redial automatically.
An explicitly requested retry can make one extra call for that exact notification
ID after the original started and rang without an answered or unknown observation.
The original full DM must already have verified receipts. The retry requires fresh
idle evidence, the same approved contact, Call mode and Away speech readiness.
It preserves the confirmed DM and never sends it again. Busy/Off/Home, ambiguous
calls, uncertain/partial messages, active delivery, restart, and requests more than
ten minutes after the original call completed refuse the retry. Once admitted,
the extra attempt is consumed durably before dialing, including cancellation.
Recognition stays gated during Piper output, then normal always-listening
re-arms to capture the availability answer.

The availability question is fixed local speech, with no LLM request. While the
phone rings, Piper synthesizes "Hey, are you busy?" and compiles the player in a
pre-armed process. It plays only after an exact `play` line from the matching
gated speech request. Matching includes text, Piper executable, voice, output
device, volume and parent; a mismatch uses the normal cold path. The prepared
greeting is discarded when the call flow ends, when the runtime stops or after
a 90-second TTL; `stopSpeech` does not touch it. Once the approved participant
is detected, the question takes priority over ordinary readback. Interrupted
replies keep their original place and resume after the call conversation
finishes. Ordinary playback stays held while you answer; active dictation is
allowed to finish before the question speaks. Saying "hello?" on answering can
therefore delay the greeting until that capture ends.

Call mode needs spoken commands, spoken feedback and always-listening enabled.
If speech is unavailable, delivery uses messages. Answers exceeding the existing
speech budget are sent in full by DM. Messages are split into parts of at most
1,800 UTF-16 characters without splitting emoji. They preserve the original text
and links. Inputs above 100,000 characters are refused, never silently truncated.

## Settings without a new interface

Answer detection checks the active voice target and its participant list against
the approved account handle. A contact's presence badge, DM header, or local voice
connection alone cannot trigger the greeting. Unsupported or ambiguous layouts
remain unverified. Status includes `callStatus` and a bounded `callReason` code so
an answer-detection failure is not hidden behind a later message-delivery failure.
The same call is checked again before speech starts and while the conversation
continues. A warm, read-only `observe` PowerShell helper starts while the DM opens
and serves repeated status requests. Each request resets its state and performs
a fresh FindAll; snapshots are never reused. Reads still hold the shared
desktop/clipboard lock. The observer never invokes controls, focus, keys or
clipboard. Ring polls use 250 ms spacing while it is alive, otherwise 750 ms.
Observer failures fall back to one-shot reads; a request timeout returns the
same `unavailable` result as a one-shot timeout. Answered calls retain the
observer for conversation checks and release it when the call flow ends.
The observer also exits on EOF, `exit`, a 120-second idle timeout, a
2,000-request cap or a changed Discord window. Approved-participant proof,
`confirm_answer`, the fresh playback gate immediately before speech, monitoring,
token pinning and sender/channel checks remain unchanged. Losing verification
cancels notification speech and uses the message route. Visible ringing controls
and a deafened recipient also prevent playback.
`callTimeline` retains up to 32 state transitions and speech-phase timestamps,
without contact details. Its `greeting_audio` phase is stamped at the greeting's
Piper `playing` event, matched to its `ready` text, so status shows detected
answer-to-local-voice time as well as the playback gate. Detection is polled
desktop evidence, so it cannot prove phone audibility or detect a physical
hangup instantly.

Missed calls use the actual Discord composer: paste the complete message part,
wait briefly for its exact contents, submit with Enter, and check for a new visible
message plus an empty composer. The paste preserves clipboard formats and restores
them only if the user has not copied something newer. A UIA value write alone can
leave visible text that Discord does not submit. Copying or drafting alone does not
count as sent. Each part
needs confirmation before `sentParts` advances. Status adds `messageStatus`,
`messageStage` and `receiptVerified`; private receipt identifiers are omitted.
Draft, identity and receipt failures also show an attention notice. An uncertain
submission stays held for review and never retries automatically.

Local Piper playback success does not establish phone audibility. Live audibility
and timing of the November 14, 2026 latency change remain unverified. The requested
test refused at `verify_sender` because Discord exposed only 26 accessibility
elements, without its account panel, DM list or composer. The HEAD helper failed
identically; no call was placed and no DM was sent. The next safe check is one
approved live call once Discord shows its normal view. The Away return
path still needs Voicemeeter's Piper input routed to B/B1 and that output selected
as Discord's microphone; follow the [Away audio setup](USER_MANUAL.md#away-setup-phone-voice-through-a-discord-call).

The dedicated settings interface and remote-terminal interaction are deferred.
From this checkout, with its built app running:

```powershell
node scripts/completion-notifications.cjs mode call <approved-alias>
node scripts/completion-notifications.cjs mode call <approved-alias> project
node scripts/completion-notifications.cjs mode message
node scripts/completion-notifications.cjs mode off
node scripts/completion-notifications.cjs status
node scripts/completion-notifications.cjs retry-call <same-stable-id>
```

The first command chooses the approved notification contact without changing
the pinned dictation target or selected agent. Later mode changes keep that
contact. Mode and delivery records persist in
`<OpenWhispr user data>/completion-notifications.json`.

Use `project` with the Orchestrator completion producer. This keeps ordinary final
turns in the inbox and prevents a second call for the same project; explicit full
project results trigger delivery. Questions still go by DM. The compatibility
default `turn` triggers on each selected lead-agent final reply. Mode switches
preserve the selected trigger.

Once the contact is configured, these deliberate spoken controls are available:

- `Clanker busy` or `Clanker message only`
- `Clanker call when done`
- `Clanker notifications off`

Busy mode applies to future notifications and cancels pending speech in favor of
a message. An in-flight message cannot be retracted. Turning notifications off
stops further parts and records any partial delivery.

## Worker interface

The existing loopback CLI bridge retains bearer-token and local-connection
checks. Its discovery file is `~/.openwhispr/cli-bridge.json`. Do not log its token.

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

Use `type: "question"` to send a question without calling. Admission returns
`accepted: true` only after local persistence. This is not a delivery receipt;
inspect delivery status. Home/off mode returns `accepted: false`.
Retry admission also returns `accepted: false` with a bounded reason when its
safety conditions are not met. Do not change the ID or retry an uncertain request
to bypass the one-extra-call limit. Status exposes the call-attempt proof,
completion time and `callRetryCount`; acceptance alone is not a new call receipt.

```powershell
node scripts/completion-notifications.cjs notify project:run-id:final result.txt result
node scripts/completion-notifications.cjs notify project:run-id:question-1 question.txt question
```

Built-in final capture supports Codex, Claude Code, Cursor and Orchestrator.
Built-in question capture supports Codex's explicit user-question tools and
Orchestrator question events. Other workers can use the generic question endpoint.
Discord replies do not automatically answer agent questions or execute commands;
that remote interaction interface is deferred.

## Delivery safeguards and limits

- Verify the approved DM channel and configured sender. Refuse ambiguous windows,
  unverified channels, another ongoing voice call, or an existing composer draft.
- Recheck composer, foreground and content before sending. A newly visible
  message and cleared composer are required to claim a verified send.
- Persist before external actions. Duplicate IDs do not redial or resend.
  Changed content under the same ID is rejected. Uncertain sends are held for
  review rather than automatically retried.
- Recovered records stay held after restart, including unsent records. This
  prevents historical completions from calling on startup. Status exposes
  `held`, `partial`, `failed` and `uncertain`; normal response inbox replay remains.
- The private ledger is bounded to 1,000 records / 20 MiB. It stops accepting
  work at the limit instead of pruning history and risking duplicate sends.
- The first desktop adapter requires existing visible messages to verify the DM
  channel. Empty conversations and unsupported/localized UI states fail closed.
  Live phone audibility and call-state detection still require real testing.
- Windows must allow the verified Discord composer to take focus for a message.
  An active system/file-picker dialog can block that operation. The adapter then
  leaves existing text alone and sends no keystroke; delivery is reported failed.
  Discord's observed empty-composer U+FEFF sentinel is handled explicitly.
- Initialize Discord's Chromium accessibility tree before inspecting controls.
  Window titles and display names can drift; the saved channel ID and sender
  checks must pass before selecting the single visible DM composer.

## Rollback

Set mode `off` to disable the feature without restarting. Preserve the local
notification ledger when switching builds so delivery history remains. The
maintained Notifications launcher uses the canonical checkout and the existing
staging profile.
