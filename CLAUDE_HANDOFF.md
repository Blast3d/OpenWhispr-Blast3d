# OpenWhispr fork handoff

Say **“Clanker, show commands”** in Hands Free or see [spoken
commands](docs/USER_MANUAL.md#spoken-commands). Older entries use their original wake
words. This handoff serves all collaborators. Dates identify past checks, limitations and
approvals. Verify current versions, worktrees and permissions before action.

**Start here.** Preserve active dictation. Read [user
decisions](#preserve-these-user-decisions) and [safe next session](#safe-next-session).
December pickup, hang-up and progress guidance supersedes earlier behavior. See [agent
lessons](docs/agent-lessons.md) for diagnostics.

## Windows desktop control, December 16, 2026

Enable in Hands Free. Streaming may inspect focus early. Confirmed raw speech passes
through dictation frame, main grammar and local Windows UI Automation. Share Escape with
dictation. Never paste on failure. See [desktop
guide](docs/USER_MANUAL.md#control-the-active-windows-app-by-voice).

Run desktopVoice and desktopGrammar tests. Opt-in `node
test/fixtures/desktopVoiceBenchmark.cjs --run` measures temporary-window clicks. Electron
`test/fixtures/desktopVoiceWindows.cjs --run` covers overlay. Add `--speech` for synthetic
David and installed Nemotron in a separate profile. Microphone, production app and Skydive
remain separate.

## Away conversation and written questions, December 13, 2026

The [Notifications profile](docs/COMPLETION_NOTIFICATIONS.md) reads full ordinary Away
progress. Project replies stay audible without redial. Fresh Codex questions share numbered
choices across speech and approved DM. Busy uses DM only. Home keeps updates short. User
confirmed three-sentence ending and spoken/written choices. A combined copy verified two
later prompts after focus failure and draft refusal. Distinguish receipt, phone audibility
and mic rearm.

## Away pickup and hang-up, December 13, 2026

[Away calls](docs/COMPLETION_NOTIFICATIONS.md) require a fresh “hello” before a separate
read question. End only the app's own project calls. Audio switching alone stays quiet.
Inspect without dialing via **Settings → Preferences → Audio profile → Check Away calls**.

Discord showed recipient while ringing. First call needed verified fallback DM and manual
close. Second greeting began 651 ms after pickup confirmation. Separate consent triggered
result. Recipient recognized ending and app returned to Start Voice Call. Both call and
idle restart approvals are spent.

## Task shortcuts and local verification, December 12, 2026

**Mission Control → Workshop → Task tools** offers Video, 3D and Coding. See
[shortcuts](docs/USER_MANUAL.md#choose-skills-for-one-task). Pair VS Code visualizer 0.2.10
with matching desktop/dashboard. Prerecorded audio, simulated editor and real child views
verified navigation only. Coordinate restart and reload separately.

`openwhispr-integrations` links API and CLI references. Eight entries passed mirror checks.
Renderer defers unselected languages. Set explicit staging output. See
[lessons](docs/agent-lessons.md).

## Startup ideas and the Usage shortcut, December 11, 2026

Greet first. Automatic orchestration requests a separate researched trio. Read latest
`played` in profile `startup-ideas.json`. Legacy index assists dedupe only. Dashboards
Usage names lowest saved model/shared allowance independently of focus.

## Mission Control and VS Code docking, December 11, 2026

[Mission Control](docs/USER_MANUAL.md#mission-control) groups overview, Workshop, Routines,
Briefing, Memory, Team and Map. History stays separate. VS Code moves existing tab.
Publication used `feat/unified-workspace` over `ad46b981` and Orchestrator `b55cf88`.

Isolated checks passed `npm.cmd run typecheck`, `npm.cmd run build:renderer`, `npm.cmd run
skills:check` and `node test/fixtures/missionControl.cjs` with muted fixtures and simulated
Chat. Regenerate via `node ui/readback-avatar/build-liquid.cjs`, then `node
ui/readback-avatar/build-live.cjs`. Run `npm.cmd run sync-page` inside extension before
tests. Verify Float/Dock across monitors, spoken routines and audible readback separately.
Use reviewed prompts for approved provider tests.

## Current workspace, December 11, 2026

Initial review found separate `feat/unified-workspace` edits over `ad46b981` and `d5379fa`.
[WorkspacePanel](src/components/WorkspacePanel.tsx) hosts native child.
[WorkspaceService](src/helpers/workspaceService.js) starts/reuses Orchestrator's
`app/workspace_desktop.py` ViewerServer for both dashboards. Quit stops only services
OpenWhispr started.

Read [setup](docs/USER_MANUAL.md#orchestrator-workspace), [task
plans](docs/USER_MANUAL.md#choose-skills-for-one-task), separate [editor
discovery](AGENTS.md#project-skills), [orchestration
policy](docs/AI_ORCHESTRATION.md#when-to-use-orchestration) and [docking
skill](.agents/skills/openwhispr-unified-workspace/SKILL.md). [November
survey](docs/ASTRA_UNIFIED_WORKSPACE_HANDOFF.md) predates integration. Nine skills then
passed with API/CLI advisories, later consolidated. Verify both surfaces before a harmless
voice test with confirmed recipient.

## Away call greeting latency, November 14, 2026 Mountain

Historical measurements. Fresh `confirm_answer` and playback checks each cost ~1 s. Cold
Piper/player added ~1 s. Start read-only PowerShell `observe` during DM opening. Re-index
every observation and poll every 250 ms while ringing, reverting to 750 ms and one-shot
fallback on failure. Prepare greeting and player early. Require matching request,
participant, sender/channel, pinned token, monitoring and fresh playback checks. Track
`greeting_audio` in `callTimeline`. Let dictation finish.

Median read fell from 750 to 30 ms after ~0.76 s startup. Shared StreamReader fixed
PowerShell 5.1 Console.In timeouts. All 16 desktop trees stable. Full suite recorded 6,434
cases, zero failures, 267 skips and one TODO. 277 focused checks and build passed.

Relaunched app refused `verify_sender` on 26-element tree as HEAD did. Nothing sent.
Estimated 4–5→1 s to local sample excluded transport and lacked live confirmation. Earlier
unexplained dev exit had no crash record. See December policy.

## Worker flight smoothing, November 12, 2026 Mountain

Per-frame fit varied apparent size 2.1×. Use independent latitude lanes around resting
body, opposite adjacent directions and whole-lane framing. Inner circuits ~6.5–7 s, outer
~5 s. Stop speaker and shared rocking during speech. Keep others moving. Preserve emergence
and pole exit clearance. Tune `WORKER_ORBIT` turn, tilt, roll and rock in
`worker-orbits.js` and `speaker-visuals.js`.

Nine of 32 orbit checks caught old behavior. Visualizer passed 370 with one symlink skip.
`node ui/readback-avatar/build.cjs` passed. Muted synthetic Electron measured 170–212 px/s
vs 98–134 before and peak acceleration 449–642 vs 1,929–8,657 px/s². Bodies shrank 8–11%.
See `output/playwright/worker-flight/`. `npm.cmd run vr` rebuilds VR. Real speech, editor
and headset remained unchecked.

## Audit repairs applied, November 9, 2026 Mountain

Continued interrupted audit in
`.orchestration/openwhispr-audit-20261109T232842Z-da5a751b/`. See `deliverables/audit.md`
for findings, snapshots, validation and integrated patch. Check `closeout.json` separately.
Uncertain Gemini work received neither retry nor credit.

Repairs preserved unread replies, isolated damaged receipts, retained cautions, cleaned
Piper, recovered watchers and enforced capture ownership, soft pause and recovery. Covered
speech IPC, VR boundaries, visualizer transport, window persistence and completion identity
where metadata exists. Better Auth/SSO 1.7.19, scoped minimatch and generated asset lint
exclusions. No live activation, account, voice, headset or iPhone acceptance.

## Claude Code switch mishearing, October 24, 2026 Mountain

Raw `command switch tod code` means Claude Code. Cleanup changed it to Codex. Use
`result.rawText` for command authority and cleanup only for matching message bodies.
Preserve unprefixed text and ordinary code commands. Focus Claude composer immediately and
retain target on refusal.

126 focused checks, typecheck and renderer build passed. Native probe focused Message input
without paste. After `npm.cmd run dev`, live switches at 01:20:48 and 01:21:45 UTC
confirmed focus and `vscode-claude-code` status. Audibility unchecked.

## Publication checkpoint, October 24, 2026 Mountain

Checkpoint covered shared PCVR scene, spatial tools, recording, worker recall, dashboards,
captions, automatic questions and mirrored Pimax guidance. Exclude recordings, launch
credentials, contact registries and orchestration evidence from Git.

Canonical Windows Node 24.22.1/npm 12.2.1 `npm.cmd test` passed 5,981 with 266 skips and
one TODO. `quality-check`, `i18n:check`, `build:renderer`, `vr:build`, native recorder and
`git diff --check` passed. Lint had 17 warnings. Shader fingerprints and analyser matched.

## Open VR shortcut and one-minute worker recall, October 24, 2026 Mountain

**Supersedes indefinite retention.** Recall workers after 60 s idle following completion,
never mid-speech. Reinvoke to cancel and reuse identity/resources. Use monotonic time
independent of Idle motion, shared 1.1 s division corridor and immediate hide for reduced
motion. Hide expired pending births. Fake clocks covered bursts and renewal.

**OpenWhispr: Open VR** uses fixed Windows `node/run.cjs --edge` with validated project
root. Atomic lock and private host metadata reuse healthy host. Keep capability private and
bearer server-side. Introduced in 0.1.7.

## VR recorder, Firefox panel and Space Invaders, October 24, 2026 Mountain

**Record VR / Stop recording** explicitly captures background OpenVR left eye, playback
endpoints and default mic to local H.264/AAC MP4 under `output/vr-recordings/`. Helpers in
`tools/vr-visualizer/` use MSVC and ignored `output/vr-recorder-bin/`. Finalize on stop,
logout, shutdown, 15 s missed heartbeat or 30 min limit. A 25.042 s 1600×1342/24 fps file
had nonzero 48 kHz stereo audio. Separate Sonar WAVs were silent. Speech unverified. See
`.orchestration/vr-recorder-audio-20261024T215821Z-f3adb28f/`.

Play and browser offers movable Firefox capture, docking and bounded input. Eight
PrintWindow frames took 47–55 ms at 1280×696 from 3840×2088. WGC compiled only. Native
input and performance remain manual. Respect Firefox automation restrictions. Game uses
shared blob, right-hand displacement, held trigger, 55 aliens, 64 projectiles, waves,
tracking/UI pause and restart. Claude panel includes animated Clawd. Edge showed recenter
and Record VR enabled.

## Grip panels, surrounding rain and spatial letter flights, October 24, 2026 Mountain

Grip rotates/moves ray-picked panels. Two grips scale uniformly. Release without jumps and
cancel on tracking loss. Green/red accents distinguish Codex and Claude. Surrounding rain
uses 8,192 glyphs across 3–12 m. World-space flights use 192 and preserve subtitle reflow,
timing and shader identity.

153 passed, one symlink skip. Four WebGL programs linked with stable resources across 120
renders. See `.orchestration/vr-spatial-panels-20261024T205822Z-1a208f50/review/`. Check
Pimax ergonomics, brightness and frame times separately.

## Live VR follow-up, October 24, 2026 Mountain

User confirmed Dream Air scene, recenter and pointer in Edge. Corrected handoff source was
VS Code embedded browser. Preserve earlier Firefox labels and `401 cookie_missing`
evidence. SteamVR captured 6044×5072 left eye in
`vr-visualizer-orbits-20261024T172317Z-750f942d`.

`npm.cmd run vr:edge` or `tools/vr-visualizer/Open VR in Edge.cmd` calls fixed msedge.exe.
Gate unsupported/embedded browsers before spending bootstrap. Offer explicit complete-URL
handoff and check saved pairing first. Protocol v2 stores two script-readable origin-scoped
credentials. Keep bearer server-side and enforce loopback Host/origin and expiry. Direct
Edge paired. Chromium showed playback and 99 caption characters. 94 checks passed, one
skipped. Headset readback remained unverified.

Recenter aligns blob with head yaw and height, leaving floor upright and tracking
unchanged. Retain Menu handle after Close/Hide all. Preserve read-only activity, code rain
controls and workspace-confined UTF-8 explorer with 256 KiB cap and credential, generated,
dependency and state exclusions.

## Persistent workers and separate VR world, October 24, 2026 Mountain

`npm.cmd run vr` builds WebXR from approved Three.js r128 desktop blob. Start OpenWhispr,
open private link manually in Chrome/Edge within five minutes and choose Enter VR. Browser
analyses muted copy. Piper stays audible. No LAN listener or runtime/driver switch. See
`docs/VR_DEVELOPMENT.md` and
`.orchestration/vr-visualizer-orbits-20261024T172317Z-750f942d/`.

Share immutable resources across desktop, Electron, VS Code and VR. Keep independent
uniforms/plucks and one legacy fallback. Reset workers via VR menu or page close/reload.
Later one-minute recall applies. Menu covers visualizer, dashboards and reset, with
incomplete Hands Free/skill parity. Check comfort and headset timing separately.

## Spoken questions and automatic voice answers, October 24, 2026 Mountain

Fresh structured Codex prompts enter Piper and visualizer with “Question for you. Please
answer.” Separate default-on General → Hands free and Read back preferences. Use `Clanker
stop questions` or `Clanker stop question focus`. Replace stop with start to restore.

Bind exact prompt, one card, window/foreground, reading attempt and preferences before
post-playback focus. Hold eligible failures. Preserve existing draft, append verified
answer and submit once. Ignore placeholders and exclude replay, history and helpers. Manual
routes remain fill-only. Use OpenWhispr capture independently of native Dictate.

Live Alpha verified STT, paste, one Enter, closure and reply after restart. 179 focused and
5,723 full passes, 265 skipped and one TODO. Evidence in
`.orchestration/spoken-question-routing-20261024T161703Z-061cd42d/`.

## Floating dashboard buttons, October 23, 2026 Mountain

Dashboards lifts buttons then freezes targets through zoom, speech and drag.
Visualizer/Escape closes. Narrow views use two arcs and short views scroll. Keep keyboard
and reduced motion. Extension 0.1.5 matched built page. 172 checks, nine browser sizes,
tiny panel, eight stubbed Electron selectors and 606 exact surface samples passed. See
`output/playwright/dashboard-orbit/`. Installed tab activation separate.

## Long-readback caption timing, October 23, 2026 Mountain

Anchor sentences to matching Piper zero-PCM padding. Bound fallback punctuation and
estimate words. In 74–78 s synthetic passages, maximum start lag dropped from ~3 s Lessac
and ~8.7 s Ryan to under 0.10 s both. 189 checks plus 16 muted real-WAV cases at 96 kHz.
See `output/visualizer-caption-sync-1792813032003/`. Extension 0.1.4 installed. Live
listening pending.

## Merge preparation, October 24, 2026 UTC

Merged main retaining both .gitignore sides. Isolated Electron 42.11.16, Vite 8.1.6, Zod
4.6.6, markdown-it 14.3.3 and better-sqlite3 12.11.1 on Windows. 5,850 passed, 35 skips,
one TODO. All 12 compiled-helper checks passed. Zero dependency advisories. Extension 0.1.3
packaged. Visibility gate and instance-bound audio fetch fixed startup windows and stale
WAV reuse, verified by 118 regressions.

Historical activation required coordinated Quit, `npm ci` then `npm run dev`. Verify
current dependencies first. Companion Brain PR #1 used SessionEnd and scoped MCP
registrations requiring new clients. Rubric ranking selected. Keep private cases, settings
and candidates out of Git.

CodeQL needed `actions: read` then private upload failed because scanning was disabled.
User chose private repository and public-only CodeQL job. Keep other tests, audit and build
active. Revisit only with eligible Code Security.

## Spoken progress updates, December 13, 2026

**Read agent responses** speaks a short plain public sentence per meaningful Codex/VS Code
Claude update. Lead with useful news. Keep technical evidence separate. Activity stays
silent. Use local acknowledgment path, excluding remote notifications. New update, question
or final supersedes waiting same-conversation progress while preserving active speech and
Replay. See Away exception above.

## Spoken opening acknowledgments, October 23, 2026

Earlier opening policy used `acknowledgmentReadback.js` after fresh human requests. Accept
Codex commentary phase/channel and Claude first response with tool call. Keep final-only
replies single, provider FIFO intact and history, machine output and helpers excluded. 193
checks and typecheck passed. See `output/spoken-acknowledgment/`. December expands
progress.

## Duplicate Claude/Codex speech and heartbeat routing, October 23, 2026

One 46-character reply arrived twice via Codex watcher and misplaced Claude Stop. Backed up
and removed global Claude and project Cursor registrations from Codex hooks. Claude retains
Stop/SubagentStop and rejects Codex identities. Synthetic heartbeat used one route. User
reported silence from Cogo. Exact ingress unresolved. Recorder stopped. See
`output/readback-duplicate-heartbeat/`.

## Codex composer focus and Visualizer dashboard shortcuts, October 23, 2026

Verify editor and composer immediately on target change. Recover hidden sidebar via exact
palette input and command-row invocation, never global Enter or new chat. Revalidate
composer. Live focus recovered minimized VS Code with hidden pane.

Shared Visualizer/Dashboards tabs preserve scene and feeds. Fixed IDs launch Brain,
Orchestrator, Usage, Tasks, Contributions, Experiments, System map or Control Panel. Reuse
services and regenerate snapshots via guarded bounded calls. Seven browser routes returned
HTTP 200 with opening replaced. Extension 0.1.2 lengthened only launch RPC. See
`.orchestration/codex-composer-focus-20261023T233549Z-ee9e20d6`.

## Visualizer: in-place reconnect, whole replies, faster reveal, October 22, 2026

`bridgeHost.js` posts reconnected even on late failure. Shim raises
openwhispr-visualizer-reconnected. Refetch playback, refresh panels and reload/retry newest
failed control writes after pending work settles. Preserve audio unlock. Codex replies cap
at 12,000 characters, tools at 2,000. Snapshot keeps newest replies whole to 120,000 then
trims older ones to 2,000. Hash text IDs. Fly first 24 letters in ~0.44 s. Claude text
appears when complete. Extension 0.1.1. See
`.orchestration/visualizer-feed-fixes-20261022T224059Z-4aeedba8`.

## Claude helpers voiced, Claude lead voice, October 21, 2026

Dispatched workers used `run claude` with `--safe-mode` or `run codex` with `--ephemeral`.
They needed an explicit dispatcher callback for readback.

Claude Stop prefers last_assistant_message. Async SubagentStop prefers SubagentHandback
report then last_assistant_message. Silence empty agent_type. Bound stable transcript
fallback to last 4 MiB. `POST /v1/readback/claude-code-helper` validates IDs and summary
preference. Use task names excluding files, paths, links and addresses. Dispatcher can post
for Claude lead. Preserve claude-code identity through inbox, archive and FIFO.

Main readingSpeaker selects en_US-ryan-high when installed, overridden by
`OPENWHISPR_CLAUDE_PIPER_VOICE`. Helpers must differ from every lead. Local rhasspy Ryan
verified against voices.json. **CC BY-NC-SA 4.0. Never bundle or redistribute.** Synthesis
produced 2.76 s at 22,050 Hz in 0.7 s.

Canonical path passed 5,824 with 265 skipped. Lowercase path duplicated React. Pre-restart
route returned 404. Verify simultaneous summaries, Ryan, Cori and visualizer after
authorized activation. Orchestrator evidence in
`.orchestration/bot-voice-and-team-balance-20261022T020611Z-abf8443e`.

## VS Code docked voice visualizer, October 21, 2026

`src/helpers/visualizerLink.js` binds 127.0.0.1 ports 8220–8239. Keep
`~/.openwhispr/visualizer-link.json` bearer, instance and port private. Refuse
wrong/missing token, any Origin, foreign Host and non-loopback. Initial 15 s timeout
covered `/v1/changes`, current clip `/v1/audio` and allowlisted `/v1/call`.

`tools/vscode-voice-visualizer/` inlines shared page under network-free CSP. Keep
pagePath/linkFile user-only. Update link and api-manifest.json with preload
(visualizerLinkDrift). FeedState remaps sequences across app restarts. Use October 22
reconnect in place.

107 feature checks caught 40 mutations. Hidden Electron exercised real link. Isolated VS
Code 1.143 installed VSIX passed 17 checks including gesture unlock and restart. Cursor
installation and live session separate. Run **OpenWhispr: Open Voice Visualizer**, click
once and trigger Piper. Verify captions, panels and **OpenWhispr: Voice Visualizer
Diagnostics** connected/running. See
`.orchestration/vscode-visualizer-dock-20261022T002254Z-ee38d4ff`.

## Audit repairs, October 14, 2026

Ten retained findings addressed. Mark command-only paste explicitly. Preserve noun phrases
and leading recipients. Even without required prefix, arbitrary contacts require `send to
<name>` or explicit command. “Send it” remains text.

Recheck capture ownership after awaits, dispose late streams and retain streaming
cancellation timer. Serialize encrypted key persistence and recover backup before
generation. Wait for child close on conversion failure. Release failed bridge. Patched two
dev dependencies. Companion Orchestrator added capture prevalidation and failed-import
retirement. See `.orchestration/audit-repairs-20261015T013034Z-685e5d65`. Live credentials
and speech untested.

## Misheard spoken commands, October 11, 2026

`fix/spoken-command-misheard-targets` reserves controls against contact dispatch. Decline
unknown targets with feedback and no paste/send. Protect noun uses. Added dex, nopad, note
pad, totepad, clot, claw and cl code. Dex shadows matching contact. Partial “cla” remains
open. User deferred fuzzy matching and keyword boosting. October 24 addresses “tod code”.
[Evidence](docs/agent-lessons.md#garbled-commands-must-not-become-discord-contacts-october-11-2026).
Plain Node 5,275 passed, 265 skipped.

## Windows paste target lookup, October 11, 2026

`feat/voted-additions-and-paste-target-lookup` added read-only window-lookup-v1 with
five-second named-process PowerShell fallback. Log failures and preserve focus/submit
guards. Build via `scripts/build-windows-fast-paste.js` using vswhere. Older `npm.cmd run
download:windows-fast-paste` builds lacked fast lookup. Main C-source pushes triggered
windows-fast-paste-v2.0.0 workflow.
[Cause](docs/agent-lessons.md#paste-target-lookups-must-not-race-a-clock-october-11-2026).
145 focused and 5,268 plain Node passes, 265 skipped, one TODO. Test Notepad and Claude
from another foreground window after coordinated activation.

## Eight voted OpenWhispr additions, October 9, 2026

W02/W04/W10/W06/W01/W03/W13/W09 over `9829e785e1198dc0359997c7ed0652ab9ca5b251`. History
uses timestamp/ID keysets of 50, window 500, literal search and local dates. Cancel stale
filters and refresh edits. Restrict browsing to Control Panel main frame. Preview pending
recipient, copy confirmed admission IDs only and preserve newer questions. Show capture
budget/reason. Check devices without switching profiles. Safety stop retains final batch
with no transcription, send or rearm.

61 focused passes including SQLite under Electron 41 ABI 145. Full Electron with
`REQUIRE_DB_TESTS=1` passed 5,484 with 35 skips and one TODO. Plain Node passed 5,254 with
265 skips and one TODO. Fixed Cursor/ZIP fixture teardown. Isolated browser covered eight
paths with simulated clipboard. See `review/openwhispr-build.*` in
`openwhispr-orchestrator-brain-50-to-20-20261009T051329Z-cf06908b`. Live delivery separate.

## BlastRouter call timing and confirmed messages, October 4, 2026

Same-call checks, fresh UIA batches and mic recheck protect priority playback without
losing FIFO. Detection-to-local readiness fell 10.414→3.095 s across two calls. User heard
faster greeting. Physical delay unmeasured. Screenshot and receipt confirmed DM.
Missed-call fallback then automated only.

Verify channel, guarded paste, exact draft, one authorized Enter and visible receipt.
Preserve drafts and newer clipboard. Never retry uncertain submissions or reuse single-call
approval. 134 affected checks, typecheck, renderer and PowerShell parse passed. See
[notifications](docs/COMPLETION_NOTIFICATIONS.md), [lessons](docs/agent-lessons.md) and
`discord-call-coded-delivery-20261004T043747Z-cba51bf8`.

## Maintenance cleanup, October 2-3, 2026

[Cleanup record](docs/MAINTENANCE_CLEANUP_20261003.md) covers renderer removal, skill
backups, Relay hardening and Linux compile. Both main branches published. Relay desktop
passed 5,416 including database checks. Require fresh explicit binding before dictation.
Live composer, cloud and speech unverified. Fourteen platform fixture checks passed on
Windows/Linux simulation.

## Main integration review, October 2-3, 2026

Updated Relay reconciliation requires complete intended payload before clearing
uncertainty. Six regressions caught old behavior. 145 affected and 5,380 full passes, 35
skips, one TODO including required SQLite in detached checkout. Formatting, types,
renderer, i18n and high-severity audit passed. Refresh MCP tools before 0.2 schema use. See
`C:\Users\jacob\Documents\Agent-Orchestrator\.orchestration\relay-review-main-publication-20261003T053655Z-2b8bd6f5`.

## Selective upstream safety update, October 2, 2026

Privacy, cleanup, Gemini transcript and idle-resource ports received scoped local merge
approval only. See `docs/UPSTREAM_SAFETY_20261002.md` and
`.orchestration/upstream-safety-fixes-20261003T023850Z-11b3f24c`.

## Audit repair candidate, October 2-3, 2026

Historical `C:\Users\jacob\openwhispr-audit-fixes-20261002`, `fix/audit-findings-20261002`.
AI-Workspace Launchers `OpenWhispr Audit Fixes.ps1` refuses running app. Reconciled
launcher was rollback. Repairs covered permission refresh, ring outside paste queue,
foreground, recovery before availability, durable dedupe/acknowledgment and packaged
resources. Keep upstream replacement disabled. See Orchestrator
`.orchestration/openwhispr-audit-fixes-20261003T013443Z-d7bf3669`.

Relay MCP 0.2 requires stable `client_ref`, peek then acknowledge exact ID after receipt.
See Orchestrator `docs/relay-dot.md`. An obsolete OAuth mock launched test tabs. Mock
actual opener and retain npm test launch blocker. Guarded suite passed. Later Firefox
startup remained unattributed. Use AST callback ranges.

## Relay reconciliation candidate, October 2, 2026

Historical `C:\Users\jacob\openwhispr-reconciled-20261002`,
`reconcile/relay-notifications-20261002`, combined Relay, notifications and 1.10.2.
Activation preserved staging environment, bridge and Listening. AI-Workspace `OpenWhispr
Reconciled.ps1` rolled back via normal Quit and `OpenWhispr Notifications.ps1`.

Correlate uncertain writes without resend. Keep newer questions and disarm retained ones on
target switch. Mirror `relay-request-triage`. Assess relevance, risk and authorization.
Material ambiguity needs approved Discord clarification respecting Busy. Queue admission
cannot establish native lead acceptance.

## Call answer detection verified, October 1, 2026

Approved handles belong in active voice list, including known Muted suffix and offscreen
labels only with visible avatar. Reject hidden/extra/ambiguous rows. Avoid presence badges
and automatic redial. Forty-two checks included 13 native trees. User heard greeting, mic
rearmed, existing draft blocked fallback. Preserve draft and callStatus/callReason
independently. Never replay failure. December adds spoken pickup.

## Completion notification activation, October 1, 2026

Isolated staging enabled Call/project and producer with private sender/recipient. Project
mode avoids duplicate reports. Enabled Orchestrator closeout needs complete
`--final-report`. Busy keeps DMs. Check signed-in account and recognize empty
U+FEFF/newline without ignoring drafts. 76 OpenWhispr and 52 Orchestrator checks passed.
History showed outgoing call. File picker blocked Enter. Initial run held for live checks
and failed import alongside corrected capture.

## Away completion notification feature, October 1, 2026 UTC

Original `feature/discord-completion-notifications` in
`C:\Users\jacob\openwhispr-notifications` based on
`28be4ffd8b78eac6ecaad986e45556f6e413c642`. Default off. See [settings and
rollback](docs/COMPLETION_NOTIFICATIONS.md) and
`openwhispr-completion-discord-20261001T050645Z-21b8e0d4`. Interface and remote terminal
deferred. December changed hang-up policy.

## Integration branch commit preparation, October 1, 2026 UTC

Step 20 authorized only `upgrade/upstream-1.10.2` on `Blast3d/OpenWhispr-Blast3d`, merging
fork `2f69e7419842d8fee97d9e5ab8692182dadb133a` with upstream
`1c123e8739f87c0a72d0b252bc9cff14e684b7f4`. Preserve known-good checkpoint. Meeting tests
deferred, short words unchanged, real-use soak outstanding. No release authorization.

## Authorized post-audit repairs, October 1, 2026 UTC

Preserve recovered flag through inbox/archive. Silence automatic recovered finals,
questions and failures. Keep Replay. Package and metadata target only Blast3d fork,
official WinGet/Nix jobs upstream only. Runtime replacement disabled. Signing unverified.
62 focused passes including seven composed paths. Schemas and three workflows checked. See
Orchestrator `.orchestration/openwhispr-recovery-release-fixes-20261001T043232Z-059118ba`.

## Upstream 1.10.2 staging checkpoint, September 30, 2026

Step 19 preserved 123 fork files. Overlapping 432 voice and 158 boundary checks plus
typecheck/lint passed. Follow-up fixed metadata and release destinations. See
`C:\Users\jacob\Documents\AI-Workspace\OpenWhispr-upstream-1.10.2\step19-final-diff-audit.md`
and adjacent `step18-orukeet-leading-silence.md`.

Orukeet-only trim passed 114 checks and seven recordings. First live recognition failed,
second pasted Cobalt into Question without sending. Intermittent STT and meetings
unresolved. Isolated staging CDP 9225 retained Away/CABLE Output, auto-send off, listening
off and debug on. Verify current state before action.

## Publication preparation, September 12, 2026

Prepared fork main over `5e820d76` at 1.8.3. Added recovery, safer hands-free, optional
summaries, terminal filtering and selective upstream fixes. Filled five settings in nine
locales. Excluded private contacts, environments, models, logs, screenshots and local run
evidence. Pattern review found no configured private values.

Node 24.18.0 passed 3,235 with 195 skips, one TODO and three failures. Corrected locale
issue passed four rechecks. Two markdownMirror symlink fixtures still hit EPERM. Typecheck,
lint, renderer and whitespace passed with large-chunk warning. No installer or live voice
proof.

## Local readback repair, September 10, 2026

Settings → General → Hands free and Read back → **Short helper summaries** defaults off.
Extract one or two sentences locally with nickname, up to 60 words/450 characters.
`OPENWHISPR_HELPER_READBACK_ENABLED` and `OPENWHISPR_HELPER_PIPER_VOICE` survive generic
preference saves. Keep alternate voice distinct. Restrict IPC to app main frames. Off
cancels only helpers and applies to Replay. Retain helper identity and parent conversation.

Match first owning Codex header and genuine thread-spawn completion after creation. Exclude
copied history, malformed timing, duplicates and machine decisions. Bound partial reads. On
September 10, Lessac helper and Cori lead were active at 19:15 MDT after private backup.
Sagan produced one summary and mic rearmed. 209 focused passes plus types/build.

Main reply of 4,960 characters clipped to 2,502 at independent preparation/speech caps.
Preserve 12,000-character inbox limit with spoken excess notice. Play cancellable
sequential chunks. Remove citation trailers and base deadlines on WAV duration. Earlier
restart verified watcher, authenticated health and capture. 158 affected checks passed.
Live long-answer and headset still separate.

## Current local audit, September 6, 2026

At `5e820d76` see [audit report](docs/AUDIT_2026-09-06.md) and baseline
`C:\Users\jacob\tmp\openwhispr-audit-20260906-baseline`. Repeated selection means empty
body. Reserve unfinished controls and wait through messages. Manual `Clanker answer
question` pins one visible Windows Codex card for two minutes, refuses changed identity and
fills without Enter. Preserve failed text on clipboard. User confirmed `Clanker switch to
Codex` restored ordinary chat. Ninety checks passed.

Pause/off retain unread replies. Meeting Stop flushes both stages and serializes speaker
enrichment. Keep window open until Retry succeeds. Distinguish transcript from notes.
Restrict main-frame IPC/navigation, bound Unicode API by bytes and settle aborts. Tiptap
3.30.4 and xmldom 0.8.15 cleared audit.

2,980 passes, two EPERM symlink failures, 195 skips, one TODO. Separate process-tree file
passed eight. Renderer, types, lint and isolated rich-text editor passed. No live contact
acceptance.

## Reference links

[User manual](docs/USER_MANUAL.md) · [Collaborator features](COLLABORATOR_FEATURES.md) ·
[Hands Free dashboard](docs/hands-free-dashboard.md) · [Agent
lessons](docs/agent-lessons.md) · [AGENTS.md](AGENTS.md) · [Technical reference](CLAUDE.md)
· [Collaboration workflow](docs/AI_ORCHESTRATION.md)

## Publication baseline and change set

Starting main/origin `b7b48179` at `C:\Users\jacob\openwhispr`. Personal
`https://github.com/Blast3d/OpenWhispr-Blast3d.git`. Upstream
`https://github.com/OpenWhispr/openwhispr.git` cached at
`f03e027e9104a5620039ff099336ec29e1b0897d` (58 upstream-only, 15 fork-only). Implementation
`7597a0b9` plus companion docs. Inspect `git log -2 --oneline`, `git status --short` and
diff. Never automatically reset, stash, restore or overwrite local work. Publish only on
request to verified personal destination.

## Preserve these user decisions

Preserve headset mute/quiet timing. Page Down or mouse Back commits active dictation or
interrupts Piper. Keep deliberate Clanker parsing. Gemma handles cleanup separately from
STT and Piper. Verify selections. Read finals and current public updates per December
policy. Exclude tool output, thinking and historical completions.

Discord readback defaults off. Limit to fresh incoming messages from selected approved DM.
Direct alias pins until switch. Name alone selects without sending. No extra confirm-send
step. Home uses Arctis, Away CABLE Output. Both request Voicemeeter Input for Piper. Never
loop Piper into incoming cable. Profiles leave external apps unchanged.

Keep transcripts separate from generated notes and readback. Save overflow locally. Safety
pause retains audio without sending or automatic resume.

## Implementation in `7597a0b9`

### Dashboard and inbox

HandsFreeDashboard, useHandsFreeState, handsFreeSession and handsFreeIpc show targets,
contacts, stages and timings through rearm. Main owns inbox, renderer owns microphone-aware
FIFO. Replay/Skip renew attempts. Selection does not redirect sends. Recheck permissions
and keep failed speech unread.

### Contacts and bounded storage

approvedContactEditor validates aliases, identity and revisions. Preserve extra fields and
back up before replacement. Bound active/completed to 500/100. Archive overflow, load 50
without acknowledgment or speech and warn on failures. Prune unused metadata except
selected conversation. incrementalJsonlReader bounds UTF-8/JSON tails and polling.

### Startup and runaway capture

Retry false/rejected starts with cancellation. Original startup cause unknown.
captureSafety, audioManager and recordingRecovery pause dictation at 30 minutes or 64 MiB.
Retain final chunk, stop streaming, save ordered parts and suppress processing/send. Failed
saves block capture with audio in memory. Restart explicitly. Meetings excluded.

### Test isolation

Stub actual model cache root before writes. Fix fixture paths without elevation. See [agent
lessons](docs/agent-lessons.md).

## Validation and limits

Publication passed 105 focused tests plus types, lint, renderer, diff and mirror checks.
Earlier 98 checks were scoped. September 4 docs verified 27 tests, 19 parser examples, 16
formatted guides and 80 links. Neither private-pattern scan nor tests establish
comprehensive safety or live acceptance.

After coordinated activation check cold start, quiet send, Home/Away signal, Piper
interruption, Replay/Skip, approved fresh DM and permission revocation, and two
conversations independent of send target. Exercise recovery with safe fixtures. Never
exhaust actual memory/disk. Blue screens and native crashes require separate investigation.

## Deferred issue: background noise holds final readback

**Deferred September 4, 2026.** User heard finals only after asking again. AirPods
reportedly helped. In `src/hooks/useAudioRecording.js` speech latches at RMS 0.006 and
persists at ≥0.004. Actual callbacks with 0.007 spike then 0.0045 noise held reply 60 s
despite empty preview. Simulated mute released after 2.4 s. Latest live incident
unconfirmed.

Preserve speech protection and mute timing. Never force stop/send on timeout or infer
silence from empty preview. Future repair must preserve capture or reliably distinguish
background from speech. Test steady noise, quiet speech, late preview, streaming, mute,
FIFO and physical interruption. Verify live Home and Away.

## Local September 5 fix: VS Code windows and paste targeting

Enumerate top-level windows, prefer eligible captured editor and try others after failed
focus. Exclude terminal, source editor and generic Agents inputs. Never toggle active tabs.
Require exact foreground and composer for paste and submission. 27 clipboard, 11 routing
and eight related checks passed. Live probes focused both providers and stopped on
activation refusal. User confirmed Codex dictation with idle Agents open after approved
restart. Claude focus only.

Standalone Vite later held port 5183 after Electron quit. Exact runner stopped and port
verified free. Use paired development launcher. Avoid duplicate renderer and leave
extension hosts alone.

## Local terminal recording mode, September 6, 2026

`npm.cmd run dev:record` uses `scripts/run-recording-dev.js` and
`scripts/recording-output.js` to allowlist both streams including Vite. After normal
shutdown start it and use **Terminal: Clear**. Scrollback, UI, private logs and speech
remain outside filter. User confirmed terminal masking. `node --test
test/helpers/recordingOutput.test.js` passed eight including disposable process tree
outside sandbox.

## Local contact ID masking and window focus, September 6, 2026

HandsFreeDashboard masks user/channel IDs independently and resets reveals on save, reload
and contact changes. Names and aliases remain visible. Sample browser verified keyboard,
mouse, values and remasking despite HMR restriction. No real writes. Three requested alias
lists had no matching backup. Restore only user-supplied aliases via revision-checked
editor and backup. Preserve identity fields.

Gate Windows SW_RESTORE with IsIconic. Synthetic PowerShell regression caught old
maximized/snapped resize. 39 checks passed. Live voice-send separate.

## Safe next session

Review current diff and scope verification. Coordinate disruptive restarts or reloads with
the user. Start with harmless local draft. X hides to tray. Use tray **Quit**, then stop
only remaining dev runner in its terminal. Never broadly kill Node/Electron. Standalone
Hermes is optional legacy code. Earlier grill proposals remain historical.

### September 8 panel integration: P14, P01, P05

P14 ReadbackArchive.loadPage returns up to 50 healthy per 200 inspected with cursor
continuation and linear directory scan. Preserve malformed records. P05 missing-state exits
now return pending. Two regressions reproduced prior loss.

P01 meetingTranscriptRecoveryJournal, Service, Ipc and MeetingTranscriptRecovery UI use
ordered saver. Limits are 2 MiB transcript, 3 MiB record, 50 records, 32 MiB storage, 200
entries plus temporary headroom. Windows directory sync best effort. Restrict to Control
Panel main frame. Retry explicitly under immediate SQLite transaction matching meaningful
original fields and identity. Unknown stays unknown. Discovery read-only. Clean journal by
exact token.

Claude delivered P05 tests. P01 attempt timed out at 600 s without code and stayed held.
Codex implemented service and reviewed Grok journal received filesystem corrections.
Private repo reports only. See run `review/final-validation.json` for synthetic evidence.
