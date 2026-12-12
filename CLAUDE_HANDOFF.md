# OpenWhispr fork handoff

Use **Clanker** for spoken commands. Say **“Clanker, show commands”** in
Hands Free mode to see the list, or see the [manual](docs/USER_MANUAL.md#spoken-commands).
Older test transcripts below retain the wake word used at the time.

## Startup ideas and the Usage shortcut, December 11, 2026

Startup now greets immediately and requests one researched trio separately
through the Orchestrator when automatic orchestration is enabled. To recover
the most recent completed set, read the latest `played` entry in the profile's
`startup-ideas.json`. The previous index only supports legacy duplicate checks.
The visualizer's Dashboards shortcut names the model or shared allowance behind
the lowest saved reading. Its label is independent of the focused conversation.

## Mission Control and VS Code docking, December 11, 2026

The Mission Control feature commit on `feat/unified-workspace` builds on
`ad46b981` and reads local records through Agent-Orchestrator `b55cf88`.
Mission Control contains the overview, Workshop, Routines, Briefing, Memory, Team and
Map. Dictation history has its own sidebar entry. The VS Code extension
moves the existing control panel tab. See [Mission Control and its voice commands](docs/USER_MANUAL.md#mission-control).

The isolated publishing checkout passed `npm.cmd run typecheck`,
`npm.cmd run build:renderer`, `npm.cmd run skills:check` and
`node test/fixtures/missionControl.cjs`. Regenerate the visualizer with
`node ui/readback-avatar/build-liquid.cjs` followed by
`node ui/readback-avatar/build-live.cjs` and run `npm.cmd run sync-page` in
the VS Code extension before running its tests. The screen checks use a
muted fixture with sample activity and a simulated Chat transport.

At the next authorized live session, check Float and Dock across monitors,
speak a named routine and verify audible readback. Use a reviewed test
prompt if checking Workshop with a real provider. No app restart or editor
reload was part of publication.

## Current workspace, December 11, 2026

OpenWhispr and Agent Orchestrator are separate checkouts. Both were on
`feat/unified-workspace` at the start of this review, with local edits over
OpenWhispr `ad46b981` and Agent Orchestrator `d5379fa`. Inspect both working
trees before relying on these revisions.

- The [workspace panel](src/components/WorkspacePanel.tsx) displays a native
  child view. [WorkspaceService](src/helpers/workspaceService.js) starts or
  reuses the local Python service. Agent Orchestrator's `app/workspace_desktop.py`
  uses one `ViewerServer` for Orchestrator and Brain. Quitting OpenWhispr stops
  a service it launched and leaves an independently started viewer running.
- Start with [Workspace setup](docs/USER_MANUAL.md#orchestrator-workspace) and
  [task skill plans](docs/USER_MANUAL.md#choose-skills-for-one-task).
  [Editor discovery](AGENTS.md#project-skills) and the project catalog are
  separate. The [November survey](docs/ASTRA_UNIFIED_WORKSPACE_HANDOFF.md)
  predates this integration.
- Check [when to use orchestration](docs/AI_ORCHESTRATION.md#when-to-use-orchestration)
  before a new run. For a docked panel issue, see the
  [workspace skill](.agents/skills/openwhispr-unified-workspace/SKILL.md)
  and [agent lessons](docs/agent-lessons.md).

The documentation checks covered local links, control labels and project skill
mirrors. `npm.cmd run skills:check` reported nine skills, zero errors and length
advisories for `openwhispr-api` and `openwhispr-cli`.

A live check should confirm desktop and VS Code navigation, then verify the
voice target separately with a harmless request after confirming the
recipient. Coordinate any restart with the user to
preserve active dictation. The dated entries below record earlier tests and
decisions. Check their branch, model and publication claims before reuse.

## Away call greeting latency, November 14, 2026 Mountain

The request was to reduce the greeting delay after the phone answer is detected.
Two October 4 calls showed fresh `confirm_answer` reads taking 0.97-1.12 seconds,
then playback-gate reads adding 0.99-1.12 seconds. Cold Piper startup added about
0.85-0.90 seconds to READY and about 0.12 seconds to compile the WaveOut player.
Ring polls also waited 750 ms between roughly one-second reads.

A read-only `observe` PowerShell process now starts while the DM opens and serves
fresh observations throughout the call. Ring polls use 250 ms spacing while it
is alive, otherwise 750 ms; observer failures fall back to one-shot reads.
Classification uses one indexing pass, with account and voice-region subtrees
read once per observation. Piper prepares "Hey, are you busy?" and the player
while ringing, but plays only on the matching gated request. `greeting_audio`
records the matching Piper `playing` event in `callTimeline`. Approved-participant
proof, `confirm_answer`, the fresh playback gate, monitoring, token pinning and
sender/channel checks remain intact. There is no Disconnect or automatic redial;
hangup remains user-controlled.

Live read-only measurements on the same Discord tree were 725-1,156 ms per
one-shot read (median 750 ms), versus 28-100 ms per observer read (median 30 ms),
with about 0.76 seconds of observer startup off the critical path. All 16
desktop-tree cases and token stability were unchanged. Windows PowerShell 5.1
stdin timeouts also needed a shared `StreamReader`: `ReadLineAsync()` on
`Console.In` blocked synchronously, defeating the existing 2-second `Authorize`
timeout. Real-PowerShell regressions cover the helper and armed Piper script.
Validation: full suite 6,434 tests, 0 failures, 267 skipped and 1 todo as before;
focused call/speech suites 277/277; typecheck, scoped ESLint with 0 errors,
Prettier and renderer build passed. Two independent safety reviews found no
defects. Codex and Grok implementations were accepted with lead corrections to
the stdin reader, error handlers and safety comments.

The canonical staging app relaunched on the new code at 10:25. The requested
10:27 test refused at `verify_sender`: Discord exposed only 26 accessibility
elements, without the account panel, DM list or composer. The HEAD helper failed
identically, identifying Discord's state rather than this change. No call was
placed and no DM was sent; live audibility and timing remain unverified.
The estimate, not a live measurement, is roughly 4-5 seconds down to about
1 second from detected answer to first sample, assuming 100-200 ms reads in the
larger call view and before Discord's audio transport. Active dictation still
finishes before the greeting; saying "hello?" can therefore delay it. Changing
that behavior needs the user's decision. The next safe check is one approved
live call once Discord shows its normal view. Separately, the development
instance stopped at 10:11:42 without a shutdown or crash record; its cause is
unknown.

## Worker flight smoothing, November 12, 2026 Mountain

Jacob asked for the small worker blobs to move smoothly, fly faster around the
main blob, and stop while they talk before moving again. Measurement of the
previous page found three causes: the per-frame present-position fit resized and
shifted every worker (on-screen size varied up to 2.1 times within six seconds,
with sudden velocity changes), main speech pushed every route on each syllable,
and workers barely circled (about 0.1 turn in 45 seconds).

Each worker now circles in its own latitude lane of one tilted shell: inner
lanes take about 6.5 to 7 seconds per circuit, outer lanes about 5, and
neighboring lanes fly opposite ways. Lanes stay separated for any mix of orbit
clocks, so a speaking worker eases to a halt where it is while the others fly
on, then eases back into flight. Framing covers whole lanes and eases only when
the set of visible workers changes. Lane radius follows the resting main body.
The lanes share a slow rocking that pauses during worker speech. A worker is
born straight out along its own lane; outer shells leave through the pole and
the clear gap beneath their shell. The source is `worker-orbits.js` and
`speaker-visuals.js`; pace and shape are the `turn`, `tilt`, `roll` and `rock`
values of `WORKER_ORBIT`.

`persistentWorkerOrbits.test.js` has 32 checks; nine of them fail against the
earlier sources. A 371-check visualizer run passed 370 with the existing
Windows symlink skip. ESLint reports no errors. `node
ui/readback-avatar/build.cjs` passed its syntax, analyser and
resting-geometry checks, and the rebuilt desktop page differs from the previous
build only in those two sources. An isolated, muted, offscreen Electron render
of that page with synthetic clips measured mean worker speed of 170 to 212
pixels per second (98 to 134 before), peak acceleration of 449 to 642 pixels
per second squared (1,929 to 8,657 before), unchanged flight during main
speech, and a speaking worker at rest for its whole clip. Workers average 8 to
11 percent smaller on screen, because framing now reserves each lane's full
extent; their size no longer swings. Path plots, measurements and the check
scripts are in `output/playwright/worker-flight/`.

The VR page was not rebuilt; `npm.cmd run vr` rebuilds it at launch. The app
was not running and was not started. Real worker speech, the VS Code tab and
the headset are unchecked. Next safe check: reopen the visualizer and have a
helper speak. Changes are local and uncommitted. Automatic orchestration was
On; this was handled directly as a small edit and no run was started.

## Audit repairs applied, November 9, 2026 Mountain

The interrupted Fable audit was reviewed and continued in the exact existing run.
Jacob explicitly authorized applying verified fixes. The checkout now preserves
unread replies through conversation changes/remounts, isolates damaged archive
receipts, retains speech cautions, cleans up Piper output and recovers transcript
watchers. Dictation callbacks enforce their current lifecycle owner, soft pause
is respected, and failed delivery/history paths retain transcript recovery.
Additional repairs cover speech IPC options, VR session/file/launch boundaries,
visualizer transport and window persistence, and stable completion identity when
source metadata is available. Legacy metadata-free completions retain their
documented identity limitation.

Better Auth and SSO are paired at 1.7.19; a scoped minimatch override keeps older
API generations intact. Generated companion assets no longer enter root lint.
The audit, rejected findings, regression evidence, preservation snapshot and
integrated patch are in
`.orchestration/openwhispr-audit-20261109T232842Z-da5a751b/`.
Use `deliverables/audit.md` for final validation results and `closeout.json` for
the separate orchestration disposition. The earlier uncertain Gemini job is
preserved without retry or completed-work credit.

Changes remain local and uncommitted. The running app was not restarted, and no
live dictation, message send, account login, headset or iPhone acceptance was
performed. Windows source/build checks do not establish native iPhone readiness.
Activation and live acceptance remain outstanding when Jacob is ready.

## Claude Code switch mishearing, October 24, 2026 Mountain

Jacob confirmed that `command switch tod code` is the recognizer's rendering of
`command switch to claude code`. The first parser-only fix was insufficient:
the 01:10:47 UTC log shows cleanup rewriting the raw command to `command switch
to code`, and the final callback then selected Codex. The callback now takes
`result.rawText` as command authority and uses cleanup only for a matching
command's message body. The exact prefixed mishearing maps to Claude Code;
ordinary `code`, unprefixed dictation and contact message bodies retain their
behavior. Claude switches now also focus the selected VS Code composer, report
focus failures and keep the Claude target selected without falling back to Codex.

All 126 focused parser, capture, IPC, window-target, question-routing and full
transcription-callback tests passed, as did typecheck and the renderer build.
The production native focus routine was exercised against the open VS Code
window: it selected the Claude Code tab and confirmed keyboard focus on
`Message input`, without pasting or sending. Changes are local; no commit or
push. The verified development process tree was restarted with `npm.cmd run dev`
from the canonical checkout. The fresh 01:19:58 UTC log shows microphone audio
resuming. At 01:20:48 UTC, a real spoken test again produced raw `command switch
tod code` and cleanup `command switch to code`, but selected Claude Code and
confirmed composer focus. The following status command reported
`vscode-claude-code`. A second Claude switch at 01:21:45 UTC also confirmed focus.
These are live routing/focus and status evidence; headset audibility was not
independently established.

## Publication checkpoint, October 24, 2026 Mountain

This checkpoint includes the shared-scene PCVR world and launcher, spatial
panels/code rain/browser surface, opt-in VR recording, stable helper identities
with one-minute idle recall, floating dashboard shortcuts, caption timing, and
the spoken Codex question preparation/focus/answer workflow. The mirrored Pimax
development guidance and regression coverage are included. Runtime recordings,
private launch credentials, contact registries and orchestration evidence remain
outside Git.

Fresh validation used Node 24.22.1 LTS with npm 12.2.1 from the canonical Windows
project path. The full `npm.cmd test` run passed 5,981 tests with zero failures,
266 skips and one TODO. `quality-check`, `i18n:check`, `build:renderer`, `vr:build`,
the native recorder build, and `git diff --check` passed. Lint reported 17
warnings and zero errors. The VR build retained the desktop shader fingerprints
and original audio analyser; both lint and formatting exclude the unchanged
vendored VR Three.js bundle, matching the desktop bundle. Headset, controller
and microphone acceptance limits remain documented in the entries below.

## Open VR shortcut and one-minute worker recall, October 24, 2026 Mountain

Jacob's latest request supersedes the earlier indefinitely-detached helper policy:
workers now begin recall after60seconds idle following completion, never during
speech. A fresh invocation cancels recall; same identity/body/palette/resources
are reused. Normal return uses the existing1.1sdivision path, sharing the corridor
for simultaneous transitions; reduced motion hides at the deadline. The clock is
monotonic and independent of Idle motion. Expired unformed births stay hidden.
The shared speaker modules cover desktop, Electron, VS Code and VR. Focused fake
clock tests cover independent deadlines, renewal, reset, quiet motion and bursts.

The normal VSCode visualizer now has an Open VR button and OpenWhispr: Open VR
command. Its extension-local action starts the fixed Windows node/run.cjs --edge
launcher with a validated application project root, no webview-controlled path.
An atomic startup lock and private current-host metadata reuse a healthy matching
host; launch capabilities stay in the existing private perinstance file. No
Electron restart or new browser access to its bearer is introduced. Extension
version0.1.7 must be activated after installing and reopening its page.

## VR recorder, Firefox panel and Space Invaders, October 24, 2026 Mountain

The latest separate VR build adds Record VR / Stop recording on all spatial menu
pages and the PC companion. It records background OpenVR left-eye video,
playback from all application endpoints, and the Windows default recording
microphone, then aligns/mixes audio into a local H.264/AAC MP4. Capture begins
only by explicit action. Output is `output/vr-recordings/`; source/native helpers
live under `tools/vr-visualizer/`, with ignored cached builds under
`output/vr-recorder-bin/`. Normal Windows VR launch builds changed helpers using
installed MSVC. No meeting capture, readback timing, driver or runtime setting
is changed. Each recording is capped at30minutes; stop/logout/host shutdown and
a15second page heartbeat loss finalize through the bounded owned-job path.

A real25.042second1600x1342/24fps HMD MP4 saved with stereoAAC48k and nonzero
decoded audio; separate real synthetic FFmpeg checks retained both source tones.
The actual Windows default mic was SteelSeries Sonar; its standalone short WAVs
were valid but silent, so intelligible microphone speech remains manual acceptance.
The exact run is `.orchestration/vr-recorder-audio-20261024T215821Z-f3adb28f/`.

The fourth menu page, Play and browser, exposes the actual live Firefox client
window as a movable/resizable panel, Dock/Undock placement, bounded ray/scroll/key
input, and capture-only close. Existing-only native capture succeeded at1280x696
from3840x2088,47-55ms for eight subsequent PrintWindow frames. WGC fallback
compiled but was not used in that sample. Native input and VR performance remain
manual acceptance. CUA cannot automate Windows Firefox due unsupported URL policy
enforcement; do not route around that restriction for browser UI validation.

Space Invaders uses the actual shared blob as the player on a fixed X/Y plane,
right-hand displacement and held-trigger shooting. It has bounded pools,
55aliens,64projectiles, lives/score/waves, tracking/UI pause and menu return/restart.
The Claude panel also has the exact desktop Clawd shape/color with gentle bounded
animation. Latest Edge activation on port49814 showed Exit VR, VR view recentered,
and enabled Record VR. User acceptance of the new features remains separate.
All changes remain local and uncommitted; preserve the larger dirty tree.

## Grip panels, surrounding rain and spatial letter flights, October 24, 2026 Mountain

The local VR build now supports ray-pick + grip movement/rotation and two-grip
uniform resizing for world panels, with no-jump release and cancellation on
tracking/session loss. Codex/Claude panels have distinct green/red accents.
Rain surrounds the recentered viewer through 360 degrees (3–12 m, 8,192 fixed
glyphs), with brighter green/red cores and glyph-shaped glow. A separate fixed
192-glyph pool renders activity/subtitle flights in world space. The VR builder
hooks the existing subtitle pre-arrival plan; speech/reveal timing and desktop
blob shader fingerprints are unchanged. Same-text caption reflow and other-hand
slider/grip overlap have regression checks.

Verification: 153 focused checks passed, zero failed, one Windows symlink skip;
build, scoped lint and diff check passed. Isolated real WebGL linked all four
programs with no errors and retained stable renderer resource counts across
120 renders. Previews and evidence are in
`.orchestration/vr-spatial-panels-20261024T205822Z-1a208f50/review/`.
Actual Pimax grip feel, two-hand ergonomics, brightness and headset performance
still require user acceptance. Reload/reopen the built VR page to activate it.
Changes are local; no commit or push. Preserve the separate question-routing
and microphone-delivery work; this change does not establish a voice-input fix.

## Live VR follow-up, October 24, 2026 Mountain

Jacob confirmed the code-derived world looks right inside the Dream Air after
entering through Edge with Tab/Enter. His latest correction identifies the
launch destination as VS Code's embedded browser; earlier Firefox attribution
is superseded. The actual SteamVR left-eye image was captured
at 6044 x 5072 using the background compositor API while Edge retained scene
focus; evidence is in the exact `vr-visualizer-orbits-20261024T172317Z-750f942d`
run's deliverables. No mirror window or browser automation was used.

Earlier notes associated the handoff failure with Firefox and the host's
`401 cookie_missing` record. Preserve those original dated captures/logs without
relabeling them; they do not establish the latest corrected launch destination.
`npm.cmd run vr:edge` now opens fixed `msedge.exe` directly; the companion
`tools/vr-visualizer/Open VR in Edge.cmd` runs it. Embedded viewers or browsers
without immersive support are gated before a new bootstrap is consumed. Jacob
confirmed Recenter and the controller pointer work, while readback failed. Protocol v2
removes the cookie transport dependency. It pairs two explicit header credentials
in bounded origin-scoped localStorage, keeps the app bearer server-side, and
preserves exact loopback Host/origin checks and server expiry. Both browser
credentials are script-readable; they are not independent factors or an HttpOnly
boundary. A saved valid pairing is checked before a launch link is spent again.
The capability gate offers a user-click external Edge handoff with the complete URL.
Native readback emits valid WAVs, and XR passes preserve speech uniforms. The
world menu exposes bounded readback diagnostics. Verify the v2 live connection
before claiming the recurring readback failure is fixed. The latest focused
check has 94 passes, zero failures and one environment skip. A separate real
Chromium run observed voice `playing` and 99 caption characters; this is not
proof of the user's Edge/headset readback. The latest direct Edge launch paired
and connected, but initial idle/audio-context status before a user gesture is
not a voice acceptance result.

The implemented controls add Recenter on all three menu pages and beside Enter VR,
plus a controller ray/target dot that draws over the menu. Recenter follows head
position/yaw, aligns the actual blob center and eye height, preserves an upright
floor and leaves camera/controller tracking unchanged. Jacob confirmed the new
alignment and pointer visibility in the headset. Preserve
original reviewed captures; later checks use separately named evidence. Close
hides the menu but keeps a Menu handle and companion reopen control. World and
panels adds fixed-pool voice-reactive code rain with on/off/density, independent
read-only Codex/Claude history, and a clickable/scrolled Project explorer. Its
UTF-8 reads are workspace-confined, capped at 256 KiB and apply named credential,
generated/dependency/state exclusions. Hide all panels leaves the Menu handle.

## Persistent workers and separate VR world, October 24, 2026 Mountain

Helper visuals now retain stable worker identities across clips. Each emerges
once, stays out in a separate orbit after speech, and is reused on the next
invocation. No idle expiry or absorption timer runs. The shared source covers
the desktop/Electron/VS Code page and the separate VR build. Reset workers in
the VR menu, or reload/close the page, to clear them. Resources grow with distinct
identities; mutable uniforms/plucks are independent and immutable buffers/textures
are shared. Unknown legacy helper events use one stable fallback body.

`npm.cmd run vr` builds and hosts a separate WebXR world from the exact desktop
Three.js r128 code blob and shader sources. Start OpenWhispr normally, open the
printed private link manually in Chrome/Edge within five minutes, then choose
Enter VR. The spatial menu currently exposes visualizer controls, dashboard
actions and worker reset. It does not yet attach skills or reproduce every
Electron Hands Free switch. The Unreal spike was not selected because its
circles did not reproduce the approved code blob.

Piper remains the sole audible source; the VR browser analyzes its muted copy.
The app's loopback bearer stays server-side behind a separate browser session.
No runtime switch, driver setting change or LAN listener is introduced.
Controller/hand behavior, stereo rendering, comfort and headset frame times
remain real Dream Air acceptance work. Synthetic scene/session/HTTP tests do
not establish those outcomes. See `docs/VR_DEVELOPMENT.md` and the exact run
`.orchestration/vr-visualizer-orbits-20261024T172317Z-750f942d/` for current details.
Changes are local; preserve the existing dirty work and question-routing fixes.

## Spoken questions and automatic voice answers, October 24, 2026 Mountain

Fresh structured Codex clarification questions now enter the normal Piper and
visualizer queue, introduced by **"Question for you. Please answer."** Readback
and automatic question focus have independent default-on preferences under
General > Hands free and Read back. Voice opt-outs are `Clanker stop questions`
and `Clanker stop question focus`; replace stop with start to re-enable them.

The Windows VS Code route binds the raw prompt, single visible card, native
window, foreground, current reading attempt and preferences before focusing
after playback. Failed eligible routes hold dictation instead of falling back
to ordinary chat. UIA placeholder text cannot establish an existing draft;
automatic paste appends while preserving actual text. Historical/helper/replayed
questions never take automatic focus. The explicit manual question command
retains fill-without-send behavior. The user requested automatic filling and
submission for automatic routes; its final live acceptance is recorded below.

The first live tests exposed a non-Code captured window and then a placeholder
misclassified as a draft. The third restart selected the exact question field,
re-armed OpenWhispr listening, and pasted the user's spoken answer there. Codex's
native Dictate uses an independent recording with explicit stop; this workflow
keeps the established OpenWhispr capture instead.

Automatic submission passed the restarted-app Alpha test: actual STT, verified
field paste, one guarded Enter, question closure and the returned Alpha reply.
Verification: 179 focused and 5,723 full-suite tests passed (265 skipped, one
TODO), plus type checking, renderer build, i18n and scoped lint (existing warnings).
Details are in
`.orchestration/spoken-question-routing-20261024T161703Z-061cd42d/`.
Local work only; no commit or push. Preserve the separate visualizer changes
and the mirrored Pimax PCVR development skill in this dirty worktree.

## Floating dashboard buttons, October 23, 2026 Mountain

The shared visualizer now lifts dashboard shortcuts from its liquid surface,
then fixes their screen positions for reliable clicks. Dashboards toggles the
menu; Visualizer or Escape folds it back. Existing browser/control-panel launch
actions are reused. Narrow views use two arcs, short views a scrollable grid;
keyboard navigation and reduced motion are supported. Settled targets stay
fixed through main/helper speech, camera zoom and dragging. The shared CPU
surface sampler preserves the former subtitle-flight calculation exactly.

Extension 0.1.5 is packaged and installed locally; its page hash matches the
built source. It includes the pending caption changes below. Activate the new
extension with **Restart Extensions** in VS Code, then reopen the Visualizer.
Reopen the desktop Visualizer to load its new page. The existing user panel was
not reloaded or claimed as live-verified during this turn.

Validation: 172 focused tests passed; browser layout checks covered nine sizes
plus a tiny scrollable panel, keyboard access and WebGL fallback. Muted sandboxed
Electron checks exercised all eight preload launch selectors with the launcher
stubbed, and opened the menu during main/helper synthetic readback without
overlap or moving click targets. All 606 old/new surface samples matched with
zero difference. Evidence and previews: `output/playwright/dashboard-orbit/`.
These local changes are not committed or pushed; no headset listening claim.

## Long-readback caption timing, October 23, 2026 Mountain

Local changes on `main` fix punctuation anchors drifting into later sentences.
The shared visualizer now aligns sentence starts with Piper's zero-PCM padding
when counts agree, and bounds fallback/within-sentence pause matching. Words
within each sentence still use estimated waveform timing. No speech routing,
voice, queue or approved visual effect changed.

Extension 0.1.4 is packaged and installed locally. VS Code is showing **Restart
Extensions**; use it after this Codex turn to activate the new version and page.
The existing panel has not been claimed as updated. All 189 focused tests passed,
as did 16 muted native-renderer cases using real local Piper WAVs at 96 kHz.
For the controlled 74-78 second passage, maximum sentence-start lag fell from
about 3 seconds (Lessac) / 8.7 seconds (Ryan) to below 0.10 seconds for both.
Evidence is in `output/visualizer-caption-sync-1792813032003/`; recordings use
synthetic text. A real long-readback listening check remains separate. These
new caption changes are not committed or pushed.

## Merge preparation, October 24, 2026 UTC

The October 23 voice, composer and dashboard work below is committed. The branch
also includes current main, with both sides of the `.gitignore` conflict kept.
The audit gate required Electron 42.11.16, Vite 8.1.6, Zod 4.6.6, markdown-it
14.3.3 and patched transitive packages. better-sqlite3 is pinned to 12.11.1 for
Electron 42 on Windows. All dependency installation and native rebuild checks
used an isolated checkout; the active app's dependencies were preserved.

The final new-runtime suite passed 5,850 tests with zero failures, 35 skips and
one TODO. The Windows paste helper was compiled locally; all 12 window-lookup
tests also passed separately without skips. Quality/typecheck, renderer
build, translations and the dependency audit passed; the audit reports zero
advisories. The visualizer generator preserved the approved audio analyser and
resting effect checks, and extension 0.1.3 packaged successfully. These are
automated and isolated checks, not a new live dictation, headset or packaged
installer acceptance test.

When ready to activate, quit OpenWhispr, run `npm ci` in the canonical checkout,
then use the usual `npm run dev`. Verify one spoken request: its short opening
acknowledgment should speak once, later technical activity should stay silent,
and the final answer should use the usual voice. The running app was not stopped
as part of merge preparation.

Companion Brain changes are in Agent-Orchestrator PR #1. Claude's SessionEnd
hook and both clients' scoped Brain MCP registrations are installed locally;
start new native client sessions to load them. Rubric ranking remains selected
after the bounded compact comparison. Private case files, local settings and
pending session candidates remain outside Git.

Final PR review also reproduced a visualizer opening during minimized/login
startup and old WAV reuse after an app restart repeated a playback ID. The
startup visualizer now follows the same visibility gate as the control panel.
The extension clears audio on instance changes and refuses an old generation's
pending fetch. All 118 focused visualizer/startup regressions passed.

The first GitHub CodeQL run completed analysis but failed reading workflow-run
metadata; adding `actions: read` repaired that permission. The next run reached
upload, which GitHub refused because code scanning is disabled for this private
repository. Jacob explicitly chose to keep it private and skip unavailable
CodeQL. The job now runs for public repositories only. Other tests, quality,
dependency auditing and build checks continue to run. Re-enable private CodeQL
only after an eligible Code Security setup is available.

## Spoken opening acknowledgments, October 23, 2026

The user wants the short initial
acknowledgment spoken promptly, while file/tool/progress detail stays in the
Codex or Claude Code activity panel. Final-answer readback remains enabled.

`acknowledgmentReadback.js` selects the first short sentence after a fresh user
request. Codex accepts the native `phase: commentary` record as well as the
older channel form. VS Code Claude Code waits for the first response's tool call
before announcing its opening text, keeping a final-only answer from playing
twice. The existing watchers, inbox/provider voices and FIFO queue deliver the
acknowledgment. It does not trigger completion notifications or remote calls.
Later progress, helpers, machine output, copied history and startup history do
not become acknowledgments.

Focused checks: 193 tests pass and typecheck passes. These main-process changes
need the usual OpenWhispr restart before a new spoken request can verify live
acknowledgment and silence during later progress. Activation is pending; the
user has been offered their usual manual dev restart. Test output is under
`output/spoken-acknowledgment/`.

## Duplicate Claude/Codex speech and heartbeat routing, October 23, 2026

The live log showed one 46-character Codex reply
pushed as both `claude-code` and `codex`: the global Codex Stop hook was calling
`scripts/claude-code-stop-hook.js` alongside the existing Codex watcher. Removed
that registration and the project's misplaced Cursor hook from their respective
`.codex/hooks.json` files; timestamped backups remain beside each local file.
Claude's own `Stop` and `SubagentStop` hooks remain registered in its settings.

The Claude script now ignores Codex turn IDs and transcript identities, covering
an old hook definition still loaded in an active session. Regressions preserve
Claude lead/helper output and show one Codex route for a synthetic bot heartbeat.
The app was not restarted for this fix; the script changes apply when invoked.
The user subsequently reported no heartbeat readback from Cogo's live test.
The temporary recorder likewise observed no separate bot playback; the exact
bot ingress was not independently identified. This records the user's listening
result without claiming verified bot delivery. The temporary recorder is stopped.
Focused checks and live observation records are saved locally in
`output/readback-duplicate-heartbeat/`.

## Codex composer focus and Visualizer dashboard shortcuts, October 23, 2026

Evidence is in
`.orchestration/codex-composer-focus-20261023T233549Z-ee9e20d6`.

- Codex target switches now restore/focus the configured editor and its composer
  immediately. Ordinary dictation also recovers a hidden Codex sidebar through
  the installed extension's existing-sidebar command, then revalidates the exact
  composer before paste. The recovery writes only to a verified command-palette
  input and invokes its exact command row; it never creates a chat or uses a
  global Enter to select a command. Existing paste/submit/question guards remain.
- Voice Visualizer now has Visualizer and Dashboards tabs. Dashboard shortcuts
  cover Brain, Orchestrator, Usage, Tasks, Contributions, Experiments, System map
  and the OpenWhispr control panel. Browser dashboards start/reuse their maintained
  services automatically; report dashboards generate their current snapshot first.
  Fixed IDs, guarded IPC/authenticated bridge and bounded hidden process calls
  keep arbitrary URLs, paths and executable arguments out of the renderer API.
- Both desktop and VS Code use the shared generated page. Scene, playback,
  subtitle and provider-feed behavior is preserved when switching tabs. The
  extension is version 0.1.2; only dashboard-launch RPC gets a longer timeout.

Verified so far: focused clipboard/routing checks pass; the native production
focus helper recovered the existing Codex composer from a hidden sidebar and
minimized VS Code window. All seven real dashboard browser routes returned
HTTP 200 through the new launcher with browser opening replaced by local HTTP
checks. Full live dictation, audible playback and activation are separate from
those checks; consult the run's final verification note for their current status.

## Visualizer: in-place reconnect, whole replies, faster reveal, October 22, 2026

Uncommitted on `fix/spoken-command-misheard-targets`, on top of the existing dirty tree. Run evidence:
`.orchestration/visualizer-feed-fixes-20261022T224059Z-4aeedba8` (lead Claude; Codex and Grok
reviewed, Gemini wrote the activity-console tests).

- **VS Code tab keeps its audio unlock.** `bridgeHost.js` no longer asks `runtime.js` to reload a
  page whose calls failed; it posts `reconnected` when the link connects, or right after the error
  when the link already came back during the failing call. `webview/shim.js` raises
  `openwhispr-visualizer-reconnected`; `live-audio.js` then refetches playback, calls
  `visualizerControls.reconnect()` (loads saved controls if the boot load failed, resends the newest
  value of each failed save, after in-flight work settles) and `refresh()` on both activity panels.
- **Whole replies.** `codexActivity.js` caps replies at 12,000 characters (tool output stays at
  2,000); a snapshot keeps the newest long replies whole until 120,000 characters, then older ones
  fall back to 2,000. Text-based dedupe identities are hashed. The page cap matches.
- **Faster reveal.** Only the first 24 letters of a new entry fly in (0.3 s each, 6 ms apart, done by
  about 0.44 s); the rest shows at once instead of after about 1.4 s.
- Page rebuilt with `node ui/readback-avatar/build.cjs`; extension bumped to 0.1.1.

Live state: the new page and extension need a normal OpenWhispr restart (feed change) and
**Developer: Restart Extension Host** in VS Code after the 0.1.1 vsix is installed. Claude Code
still writes a text block only once it is complete, so long replies appear when they finish.

## Claude helpers voiced, Claude lead voice, October 21, 2026

Uncommitted on `fix/spoken-command-misheard-targets`, on top of the existing dirty tree. Run
evidence lives in Agent-Orchestrator `.orchestration/bot-voice-and-team-balance-20261022T020611Z-abf8443e`
(lead Claude; Codex, Grok and Gemini each wrote or reviewed part of it).

Cause: `~/.claude/settings.json` registered only a `Stop` hook, which never fires for subagents, and
the inbox and archive accepted helper speakers only for `kind: "codex"`. Orchestrator-dispatched
workers were silent by construction (`run claude` uses `--safe-mode`, `run codex` uses `--ephemeral`).

- `scripts/claude-code-stop-hook.js` now handles `Stop` (preferring the documented
  `last_assistant_message`, transcript only as fallback) and `SubagentStop` (report from a
  `SubagentHandback` call, else `last_assistant_message`; Claude Code's internal agents with an empty
  `agent_type` stay silent). Transcript reads are bounded to the last 4 MiB and settle only on an
  existing, unchanged file. `~/.claude/settings.json` gained a `SubagentStop` entry with `"async": true`.
- `cliBridge.js` adds `POST /v1/readback/claude-code-helper`: validates session and agent ids, honours
  the helper-summary setting, names the helper from the task description (never a path, link,
  address or file) and broadcasts a short helper summary on `claude-code-response-ready`. The
  Agent Orchestrator dispatcher posts finished workers to the same route when a Claude Code lead runs it.
- `handsFreeSession.js` and `readbackArchive.js` accept helper identity for `claude-code` too
  (`HELPER_READBACK_KINDS` in `readbackText.js`). Simultaneous finishes queue FIFO in the existing
  renderer queue and the `speakText` FIFO; nothing new was needed there.
- Claude Code's own replies use `en_US-ryan-high` when installed (`OPENWHISPR_CLAUDE_PIPER_VOICE`
  overrides; preserved by `environment.js`). The voice is chosen in the main process from the inbox
  reply most recently marked "reading" (`readingSpeaker`), because editing `useAudioRecording.js`
  would hot-reload the live dictation window. The helper voice must differ from every lead voice.
- The Ryan model was downloaded from `rhasspy/piper-voices` into the git-ignored
  `resources/tts/piper/voices/`, size and MD5 verified against `voices.json`. CC BY-NC-SA 4.0: never
  bundle or redistribute it. A synthesis-only check produced 2.76 s of 22,050 Hz audio in 0.7 s.

Validation: focused readback, hook, bridge, session, archive and speech suites pass. The full suite,
run from `C:\Users\jacob\openwhispr`, passed 5,824 tests with 0 failures and 265 skipped; from a
lowercase `c:\users\...` working directory it loads React twice, and 36 files fail or hang (see
`docs/agent-lessons.md`). Cross-family reviews found and
fixed a spoken-path privacy leak, a lost-handback race, empty-transcript false stability and helper/lead
voice overlap. The running app returns 404 for the new route until restart, so subagent finishes stay
silent (not read in full) meanwhile.

Not yet live: OpenWhispr has not been restarted. Next safe check after a normal restart: confirm
`Helper ...` summaries for a Claude subagent and for a dispatched worker, two finishing together
playing one after the other, Claude's reply in the Ryan voice and Codex's still in Cori, and the
voice visualizer showing each clip.

## VS Code docked voice visualizer, October 21, 2026

Uncommitted on `fix/spoken-command-misheard-targets`, on top of the existing dirty tree. Run
evidence: `.orchestration/vscode-visualizer-dock-20261022T002254Z-ee38d4ff` (lead Claude; Codex and
Grok wrote the test suites and independently reviewed both halves).

The voice visualizer can be docked as a VS Code or Cursor editor tab (or side-bar view):

- `src/helpers/visualizerLink.js` (new, additive): loopback link on `127.0.0.1`, ports 8220-8239,
  discovery file `~/.openwhispr/visualizer-link.json` (port, bearer token, instance). It refuses
  missing or wrong tokens, any `Origin` header, foreign `Host` headers and non-loopback peers, and
  closes rejected connections. Long poll `/v1/changes` (playback from
  `ReadbackVisualizer.snapshot().sequence`, activity from the feeds' `changed` events),
  `/v1/audio` for the current clip only, and `/v1/call` for the ten methods the preload exposes.
  15 s request timeout. `main.js` starts it next to the CLI bridge and stops it in teardown;
  `readbackVisualizer.js`, the preload and `cliBridge.js` are untouched.
- `tools/vscode-voice-visualizer/` (new): plain-JS extension, installed into VS Code as
  `local-openwhispr.openwhispr-voice-visualizer@0.1.0` from `dist/*.vsix` (not into Cursor). The
  unchanged built page is inlined into the webview with its own CSP (no network);
  `webview/shim.js` supplies `window.openWhisprVisualizer` from `api-manifest.json`. `FeedState`
  remaps sequences so an open tab survives app restarts and ignores stale replies. A page opened
  before the app was running reloads itself once the link connects. VS Code starts webview audio
  suspended, so the tab shows a one-click hint; one click unlocks it until the tab closes or VS Code
  reloads. `pagePath` and `linkFile` are user-level settings only.
- `eslint.config.js` ignores the extension's generated `media/page/` and `dist/`.
- Drift guard: `test/helpers/visualizerLinkDrift.test.js` fails when the preload bridge changes
  without the link and the extension manifest. Update both when adding a visualizer bridge member.

Validation: 107 feature tests pass (`test/helpers/visualizerLink*.test.js`,
`test/vscode-visualizer/*.test.js`); 40 deliberate code mutations were each caught; ESLint clean
for the new files. The unchanged page ran end to end in hidden Electron with the real link, client,
bridge and shim, once with fakes and once with the real `ReadbackVisualizer` class and
`codexActivity` singleton (readback, captions, activity, settings save to disk, dashboard,
simulated app restart). The installed `.vsix` ran inside VS Code 1.143 with an isolated profile:
17 of 17 checks, including a DevTools user-gesture click unlocking audio, the speaking state,
later clips without another click, an app restart, and a hidden-then-revealed tab. The full
`npm test`, typecheck and renderer build were not run: no renderer or TypeScript file changed.

Not yet verified live: OpenWhispr has not been restarted, so the link is not running. Next safe
check after a normal restart: `~/.openwhispr/visualizer-link.json` exists; in VS Code run
**OpenWhispr: Open Voice Visualizer**, click once in the tab, trigger a Piper readback, and confirm
the globule, subtitles and both activity panels move. **OpenWhispr: Voice Visualizer Diagnostics**
should show `link.state: connected` and `audioContexts: ["running"]`. The standalone window still
opens at startup, and both render on the GPU; a "docked only" option is a possible follow-up. No
commit, push or app restart was performed.

## Audit repairs, October 14, 2026

The current working tree repairs all ten retained findings from the application
audit. Ordinary `paste-text` requests no longer interpret target commands; the
renderer must explicitly mark a command request. Shared noun guards preserve
sentences such as "Rerun the npm command again" and "Is that command done?".
An explicit leading recipient takes precedence over a bare suffix, and malformed
control words cannot become contact aliases. With the prefix requirement off,
arbitrary contacts still require `send to <name>` or an explicit `command`
form; bare "send it" and "sent it" remain text.

Recording starts now check cancellation ownership across asynchronous preparation,
configuration and microphone acquisition. Late streams are released; silent
streaming sessions use streaming cancellation while retaining the safety poll.
Encrypted key saves and clears are serialized across managers and acknowledge disk
persistence. Keyring recovery tries the existing backup before generating a key.
Failed upload conversions remove partial MP3s after child-process close, and a
failed CLI bridge startup releases its resources before allowing a retry.

The repair also pins the two audited development dependencies to patched versions,
normalizes source formatting, and resolves the audited lint/configuration warnings.
Maintained regressions and run evidence are under
`.orchestration/audit-repairs-20261015T013034Z-685e5d65`. The Agent-Orchestrator
checkout contains the companion capture prevalidation and narrowly scoped failed
capture retirement API. No commit, push or app restart was performed. Live spoken
commands, headset feedback and real credential/provider flows need separate
acceptance after application activation.

## Misheard spoken commands, October 11, 2026

On branch `fix/spoken-command-misheard-targets`, stacked on
`feat/voted-additions-and-paste-target-lookup` so the folder the app runs from
keeps both. Three bounded changes to the spoken-command parser, in
`src/helpers/spokenCommands.js`, the alias table in `src/helpers/ipcHandlers.js`
and one branch in `src/hooks/useAudioRecording.js`:

1. The app's own control words (switch, set, send, open, stop and similar) are
   never Discord contact names. A garbled `command switch ...` now returns
   `unrecognizedCommand`; the app says it did not catch the target and pastes and
   sends nothing. `command message <name>` and real names are unchanged.
2. `command <name>` after a noun-introducing word ("that last command, Claude")
   stays ordinary text.
3. Real recognizer renderings found in the logs now reach their targets: dex,
   nopad, note pad, totepad, clot, claw and cl code.

Not changed, by Jacob's decision: fuzzy matching, and recognizer-level word
boosting. Still open from the logs: "tod code", a partial "cla" that stops the
microphone early. A contact named "Dex" would now be shadowed by the Codex alias.
The [lesson](docs/agent-lessons.md#garbled-commands-must-not-become-discord-contacts-october-11-2026)
has the evidence. Validation: the full plain-Node suite passed (5,275, 265 skipped),
with typecheck, lint and Prettier; the Electron-ABI suite was not run. The running
app was not restarted, so none of this is live yet.

## Windows paste target lookup, October 11, 2026

Committed on branch `feat/voted-additions-and-paste-target-lookup` as
`fix: find Windows paste targets without racing a PowerShell timeout`, on top of
the October 9 additions, which that branch commits unchanged from the working
tree. The change is confined to `src/helpers/clipboard.js`,
`resources/windows-fast-paste.c`, `scripts/build-windows-fast-paste.js`, the
capability check in `.github/workflows/build-windows-fast-paste.yml` and the new
`test/helpers/clipboardWindowsLookup.test.js`.

Finding the configured auto-send target's window no longer races a one-second
PowerShell timeout. The fast-paste helper gained two read-only queries behind the
capability `window-lookup-v1`. `clipboard.js` uses them when the helper
advertises it, and otherwise falls back to PowerShell with a by-name process
query and a five-second budget. Failed lookups are written to the debug log.
Paste, focus and Enter behaviour, target semantics and the "selected chat editor
is unavailable" guard are unchanged. The
[lesson](docs/agent-lessons.md#paste-target-lookups-must-not-race-a-clock-october-11-2026)
has the cause and evidence.

`resources/bin/windows-fast-paste.exe` is git-ignored and was rebuilt locally by
the build script, which now finds Visual Studio through `vswhere`. A prebuilt
helper from `npm.cmd run download:windows-fast-paste` still works; it only lacks
the fast lookup. Pushing the C source to `main` triggers the fast-paste workflow,
which builds the helper and updates this fork's `windows-fast-paste-v2.0.0`
release.

Validation: 145 tests in the eleven clipboard and paste files and the full
plain-Node suite (5,268 passed, 265 skipped, one todo, 5,534 total) passed with
zero failures. Typecheck passed, lint kept its existing warnings, Prettier and
`git diff --check` are clean. The Electron-ABI suite and the renderer build were
not run; neither renderer nor database code changed.

The running app was not restarted and still uses the old lookup. Next safe live
check, coordinated with Jacob: restart, say a target command for Notepad and then
for Claude Code, dictate with a different window focused each time, and confirm
the text lands in the target. `Paste timing` in the debug log should fall from
about two seconds.

## Eight voted OpenWhispr additions, October 9, 2026

On `main`, based on `9829e785e1198dc0359997c7ed0652ab9ca5b251`, the local source
implements W02/W04/W10/W06/W01/W03/W13/W09 in their voted order. History now uses
50-row timestamp/ID keyset pages with a bounded 500-row visible window, literal
search and local-calendar date filters. The Orchestrator status strip previews
the actual pending answer recipient and copies only confirmed admission IDs.
Capture displays the existing safety budget and exact stop reason. Home/Away
settings check matching input names without changing the selected profile.

The answer path preserves a newer question arriving during an awaited answer.
History cancels stale page results after a filter change; editing a filtered row
refreshes the query. The actual IPC receiver restricts history browsing to the
current control-panel main frame. Recovery retains the final audio batch and
does not transcribe, send or automatically rearm at the safety limit.

Focused validation passed 61 tests with zero failures or skips, including actual
SQLite under Electron 41 ABI 145 with `REQUIRE_DB_TESTS=1`. Typecheck, lint and
renderer build passed; lint retained existing warnings. Exact command receipts,
hashes and per-feature evidence are in `review/openwhispr-build.*` of run
`openwhispr-orchestrator-brain-50-to-20-20261009T051329Z-cf06908b`. The lead owns
separate priority-readback work and broader integration validation in that run.

The broader Electron suite exposed an existing Cursor watcher fixture teardown
hang. Its cleanup now stops the watcher before recursively removing the synthetic
directory. The original Electron test reproduced the failure, the detached
cleanup-order experiment passed, and the final test file passes all three tests.
The application's watcher is unchanged. See the corresponding project lesson.

ZIP fixture cleanup also awaits bounded asynchronous directory removal while
input readers close. The new search input follows the existing user-prose
direction policy. SQLite tests reuse shared skip-or-fail: plain Node can skip an
unavailable Electron binding, but `REQUIRE_DB_TESTS=1` rejects it; matching Electron
runs all four new database tests. No native rebuild was performed.

The lead's final full Electron suite passed 5,484 tests with zero failures,
35 skips and one todo (5,520 total), with required SQLite coverage. The full
plain-Node suite passed 5,254 tests with zero failures, 265 skips and one todo;
that runtime skips unavailable Electron-native database bindings. The isolated
browser fixture exercised all eight winner paths. These checks are separate from
normal app activation, actual gateway sends and physical audio acceptance.

All 18 pre-existing dirty paths are preserved. This worker did not commit, push,
rebuild the native SQLite module or restart the normal app. A disposable browser
fixture uses synthetic rows, question IDs and device names; its clipboard is an
in-memory spy. Live spoken, microphone, actual gateway and audible acceptance
remain separate from source and fixture checks. The next live check is the
user's normal `npm.cmd run dev` activation at a suitable break in voice use.

## BlastRouter call timing and confirmed messages, October 4, 2026

The calling fix is live in the canonical staging app and ready for publication
on `main` as `fix: verify Discord call continuity and confirm message delivery`.
Fixed local availability speech takes priority after approved answer detection,
with same-call checks through greeting, reply capture and result playback. Fresh
UIA property batching reduces the observation cost. The renderer preserves
ordinary FIFO replies and rechecks microphone state after the final awaited call
gate so manual capture cannot overlap greeting playback.

The final approved test completed through speech. The user confirmed hearing
the greeting after answering and noticeably faster. Detected-answer to local
greeting audio readiness improved from 10.414 to 3.095 seconds in two observed
calls; physical answer-to-ear delay was not measured. The hearing-check question
was posted to Discord, verified by screenshot and receipt. Missed-call full-text
fallback passed automated checks but was not separately exercised live.

The actual composer uses guarded paste, exact draft checks, one authorized Enter
and a verified visible receipt. Existing drafts and newer clipboard contents are
preserved; an uncertain submission never retries automatically. The earlier
uncertain test remains unreplayed. The consumed one-call approvals do not
authorize another diagnostic call. The user controls hangup.

Validation: 134 affected tests, typecheck and renderer build passed, plus native
PowerShell syntax and diff checks. Independent review reproduced and verified the
final microphone-race correction. See
[completion notifications](docs/COMPLETION_NOTIFICATIONS.md) and
[project lessons](docs/agent-lessons.md) for maintained operation and constraints.
Local evidence, reviewed Brain captures and completed orchestration closeout are
in the exact `discord-call-coded-delivery-20261004T043747Z-cba51bf8` run.

## Maintenance cleanup, October 2-3, 2026

See [the cleanup record](docs/MAINTENANCE_CLEANUP_20261003.md) for deprecated
renderer removals, backed-up global skill deduplication/repair, Relay saved-question
hardening, current orchestration guidance and the verified Linux helper compile
repair. Both repositories' main branches have been published; later cleanup
receipts belong to the same exact review run. The repaired Relay desktop source
passes final integration validation: 5,416 tests pass with zero failures, including
required database tests; formatting, typecheck and renderer build also pass.
A fresh explicit binding is required before dictation; real composer availability,
UI delivery, cloud receipt and spoken acceptance remain unverified.

The CI follow-up isolates Windows Discord/Piper fixtures and adds strict
unsupported-platform/no-effect assertions: fourteen affected tests pass in both
Windows and Linux simulation. GitHub code scanning is disabled for this repository;
CodeQL upload is a configuration limit, not a reported vulnerability finding.

## Main integration review, October 2-3, 2026

The user authorized reviewing Relay fixes and publishing both OpenWhispr and
Agent-Orchestrator to their existing `main` branches. Canonical OpenWhispr already
contains the upstream 1.10.2 integration and the audited safety repairs described
below. A further Relay repair binds recovered receipts to the complete intended
payload before clearing uncertain request/answer state; changed-content retries
now reject instead of reporting success for the original message.

Six new regressions fail against the previous source. The affected eleven-file
suite passes 145 tests. Fresh full validation passes 5,380 tests with zero failures
(35 skipped, one todo), including required SQLite tests. Formatting/type checks,
renderer build, i18n validation and high-severity dependency audit also pass.
Broad validation and publication receipts are kept in
`C:\Users\jacob\Documents\Agent-Orchestrator\.orchestration\relay-review-main-publication-20261003T053655Z-2b8bd6f5`.
Canonical dependencies remain untouched; fresh dependency/SQLite validation uses
a separate detached checkout. This review does not establish new live spoken,
cloud Relay, Discord delivery or active MCP-schema proof. Reload the MCP tool list
when activating its 0.2 schema. Earlier candidate/activation statements below are
historical snapshots, not current process state.

## Selective upstream safety update, October 2, 2026

See `docs/UPSTREAM_SAFETY_20261002.md` for the selected privacy, cleanup, Gemini
transcript and idle-resource ports layered on the audited candidate. The user
now authorized shutting down OpenWhispr/connectors and merging locally once
validated. Exact source, test, package, merge and activation receipts belong to
`.orchestration/upstream-safety-fixes-20261003T023850Z-11b3f24c`; older source-only
status below remains historical. No remote publication is part of this update.

## Audit repair candidate, October 2-3, 2026

`C:\Users\jacob\openwhispr-audit-fixes-20261002`, branch
`fix/audit-findings-20261002`, preserves the reconciled source and adds audit
repairs. It has its own dependencies, Electron and binary resources. Launch with
`C:\Users\jacob\Documents\AI-Workspace\Launchers\OpenWhispr Audit Fixes.ps1`
after quitting the current build normally. The launcher refuses to replace a
running OpenWhispr. The existing Reconciled launcher remains the rollback.
This repair session did not activate the candidate, merge, commit or publish.

Changes cover fresh notification permissions after waits and before effects,
ring polling outside the paste queue, final foreground verification, force-stop
recovery before availability handling, Relay retry identity/explicit receipt,
durable source-event dedupe and acknowledgment, and packaged startup resources.
Dependencies were updated within the existing version families; upstream binary
updates remain disabled for the fork. Final validation and immutable evidence:
`C:\Users\jacob\Documents\Agent-Orchestrator\.orchestration\openwhispr-audit-fixes-20261003T013443Z-d7bf3669`.

The canonical Orchestrator source has the reviewed Relay MCP 0.2 changes.
Refresh the MCP connection/tool list before using the new write schema: each
write requires a stable `client_ref`; read results are peeked and acknowledged
by exact ID after receipt. Existing MCP processes were not restarted. See the
Orchestrator's `docs/relay-dot.md`; no mailbox data or model credentials changed.

The full test run exposed an old OAuth test mock that bypassed the newer Windows
URL opener and launched `example.test/auth` tabs. The run was stopped, the actual
browser boundary was mocked, and the corrected OAuth/URL tests passed. A later
Firefox startup overlapped another full run; its departed parent could not be
attributed, so that incident remains unexplained. `npm test` now preloads a
test-only block on direct browser/Explorer process launches; the guarded full
suite passed with no guard trips. Source callback tests use AST ranges rather than formatting.
Home dictation and the running reconciled process remain undisturbed by activation;
no new live phone, voice routing, readback or Discord delivery proof is claimed.

## Relay reconciliation candidate, October 2, 2026

`C:\Users\jacob\openwhispr-reconciled-20261002`, branch
`reconcile/relay-notifications-20261002`, combines the original checkout's Relay
voice target with the notification/paste work and upstream 1.10.2 integration base.
Both producer worktrees were snapshotted and remain intact. The user subsequently
authorized activation: PID 55360 now runs this checkout with OpenWhispr-staging,
the previous process quit normally, the profile environment hash was preserved,
the local bridge responds, and the visible voice state is Listening. The source
has not been committed or published to main. Launch through the AI-Workspace
`OpenWhispr Reconciled.ps1`; rollback by quitting normally and using the preserved
`OpenWhispr Notifications.ps1`.

Relay now participates in the same inbox, recovery, notification ownership and
explicit replay path as Orchestrator. Unknown mailbox writes remain correlated
without automatic resend; target switches disarm retained questions; settling an
older answer cannot discard a newer question. Source review and synthetic tests
do not prove cloud check-in, live voice capture, or Discord delivery.

The new `relay-request-triage` skill is mirrored for Codex/Claude. Incoming Relay
prompts require relevance/risk/authorization reasoning; material ambiguity uses an
approved Discord clarification callback, respecting Busy/message-only mode.
Relay's separate on-demand native lead/startup connection request is not included
in this OpenWhispr candidate. Do not claim queue admission is native lead acceptance.

## Call answer detection verified, October 1, 2026

The active notification build now verifies a real answered phone call and has
played the availability greeting. The user's subsequent "yes" confirmed hearing
the greeting; it does not establish full-result readback. Forty-two focused tests
passed, including thirteen desktop-tree cases executed against the actual
PowerShell detector. The initial call was disconnected only on the user's explicit
request. The callback remains user-controlled; no automatic hangup was added.

Discord's `In a call (...)` groups are empty presence badges. The actual voice
participant list exposes handles, sometimes with `, Muted` and an offscreen focus
label despite a visible row/avatar. The detector uses approved identity forms in
that list, verifies the active voice target and local connection, and rejects
hidden rows, unknown suffixes, third participants and ambiguous layouts. Connection
tokens no longer depend on a recipient presence badge. Call startup permits a
brief initial idle frame before polling; it never automatically redials.

The live flow reached `awaiting_availability` after greeting playback and rearmed
the microphone. Full-result readback did not follow; fallback delivery failed
while an existing unsent draft remained in the composer. Full-result readback and successful
DM delivery remain unverified. `callStatus` / `callReason` now preserve the
successful answer detection separately from that delivery failure. Preserve the
draft and failed delivery records; do not replay them on restart.

## Completion notification activation, October 1, 2026

The isolated `openwhispr-notifications` build is now running with the existing
staging profile. Its local settings enable Call mode with the `project` trigger;
the Orchestrator producer is also enabled. Approved recipient and expected sender
are configured privately. The earlier default-off/source-only status below is
historical. Source remains uncommitted; no merge or push occurred.

Project mode prevents ordinary final turns from duplicating an explicit project
report. Orchestrator closeout accepts `--final-report`; its operating guide now
requires the enabled producer to receive the lead's full final answer. Busy mode
and explicit questions use Discord messages.

Validation on this revision: 76 focused OpenWhispr tests and 52 Orchestrator tests
passed. A real outgoing call was observed in Discord's call history; a remote
answer, greeting audibility and spoken availability were not verified. A Windows
file-picker held foreground focus, so message checks stopped before Enter. No
unverified message was retried automatically, and no call was disconnected by
OpenWhispr. Finish phone/readback and DM verification when the desktop is available.

The empty Discord composer exposes a leading U+FEFF plus newline; it is now
recognized as empty without ignoring real drafts. Every configured sender check
uses Discord's signed-in account area, not matching names in message history.
The exact earlier orchestration run remains held for live verification and its
preserved failed initial memory import; the successful corrected import remains.

## Away completion notification feature, October 1, 2026 UTC

Worktree `C:\Users\jacob\openwhispr-notifications`, branch
`feature/discord-completion-notifications`, based on integration commit
`28be4ffd8b78eac6ecaad986e45556f6e413c642`. The integration checkout remains clean.
The user requested automatic Discord completion calls, an availability greeting,
full-message fallback and persistent Busy/message-only mode. They confirmed
answered calls must stay connected until they hang up. A new interface and
remote-terminal interaction are explicitly deferred.

See [completion notifications](docs/COMPLETION_NOTIFICATIONS.md) for behavior,
settings commands, the local API, trigger semantics and rollback. Source is
uncommitted and the feature defaults off. Automated validation is separate from
pending live phone/audio verification in the run
`openwhispr-completion-discord-20261001T050645Z-21b8e0d4`.

For Codex, Claude Code, and human collaborators. Updated September 6, 2026.
The filename is retained for existing links; this is not a Claude-only document.

## Integration branch commit preparation, October 1, 2026 UTC

The user authorized proceeding to Step 20 after the two repairs below. The
reviewed integration and repairs are being committed to
`upgrade/upstream-1.10.2` and pushed only to `Blast3d/OpenWhispr-Blast3d`.
The original `main` and known-good checkpoint stay unchanged. The merge commit
combines fork checkpoint `2f69e7419842d8fee97d9e5ab8692182dadb133a` with upstream
v1.10.2 commit `1c123e8739f87c0a72d0b252bc9cff14e684b7f4`.

This supersedes the earlier Step 20 hold for the integration branch only. Meeting
testing remains explicitly deferred, short-word transcription work was left
alone, and the real-use soak is still outstanding. No production promotion or
release is included. Before promotion, verify the exact committed build in
normal use; earlier automated tests do not constitute that soak.

## Authorized post-audit repairs, October 1, 2026 UTC

On `upgrade/upstream-1.10.2`, the recovered-response flag now survives both
inbox normalization and saved-reply loading. Recovered Orchestrator finals,
questions and failures stay silent on automatic delivery; explicit Replay still
works, and ordinary live replies retain their existing readback behavior.

The package publication destination and release metadata upload now target
`Blast3d/OpenWhispr-Blast3d`. The release workflow runs only in that fork;
inherited official WinGet/Nix package-update jobs run only upstream. Runtime
upstream updates remain disabled. Application identity, signing configuration
and release-tag convention were not changed; signed packaging is not validated.

Validation: 62 focused tests passed without skips, including seven new tests
that compose the real target, IPC emitter, broadcast, inbox/archive and renderer
callbacks. Typecheck and lint passed (existing warnings only). Both effective
electron-builder configurations passed their installed schema validation; three
workflow files parsed and their destination conditions passed synthetic checks.
No app restart, live audio test, installer build, commit, push or release occurred.
The readback fix takes effect on the next app launch. The user explicitly left
short-word transcription alone; meeting testing remains deferred. Step 20 is held.

Evidence is in
`C:\Users\jacob\Documents\Agent-Orchestrator\.orchestration\openwhispr-recovery-release-fixes-20261001T043232Z-059118ba`.

## Upstream 1.10.2 staging checkpoint, September 30, 2026

This checkout is the local `upgrade/upstream-1.10.2` integration. The original
1.8.3 checkout remains separate. **Step 18 has deferred live coverage. The user
explicitly requested moving to Step 19; the bounded source-preservation audit
passed. No merge commit, push or promotion is authorized by that audit.**
The current audit is recorded in
`C:\Users\jacob\Documents\AI-Workspace\OpenWhispr-upstream-1.10.2\step19-final-diff-audit.md`.
All 123 fork-added files remain present. Fresh focused suites passed (432 voice
tests and 158 boundary cases; overlapping totals), along with typecheck/lint.
The audit confirmed an inherited recovered-response metadata loss and inherited
upstream release destination; the later repair entry above supersedes those two
open findings. Meeting tests remain deferred,
not passed. Step 20 is held. Current local STT evidence and rollback instructions
are in `C:\Users\jacob\Documents\AI-Workspace\OpenWhispr-upstream-1.10.2\step18-orukeet-leading-silence.md`.

The existing Question matcher and smart-spacing fixes remain. A new bounded
Orukeet-only leading-silence trim passed 114 focused tests and seven local
recorded-audio replays. Live phone testing was mixed: the first answer failed
recognition; the second transcribed and pasted Cobalt into the Question field,
which the user confirmed. The agent never pressed Send. Question delivery is
verified once; intermittent STT and remaining live meeting tests are unresolved.

Staging was gracefully relaunched with the fix and isolated profile on CDP 9225
(PID 15624 at this checkpoint; verify before acting). Away/CABLE Output and
auto-send-off persisted. Listening is temporarily OFF; debug logging is ON.
The private phone call was left connected. Older dated entries below describe
the original fork and do not supersede this integration gate.

## Publication preparation, September 12, 2026

Prepared the accumulated fork improvements for the user-requested publication to
`https://github.com/Blast3d/OpenWhispr-Blast3d.git`, branch `main`, starting from
`5e820d76`. The dated entries below describe their original implementation and
validation state; use Git history for the resulting publication commit.

The source includes meeting transcript recovery, safer hands-free delivery and
readback, optional helper summaries, recording-safe terminal output, and the
selective upstream fixes documented in the September 10 audit. Version remains
1.8.3. Release checks found and filled five helper-summary settings translations
in each of the nine non-English locales. Local orchestration evidence and the
two machine screenshots are now explicitly ignored; ESLint excludes generated
orchestration evidence and temporary output as well.

Validation on Node 24.18.0: typecheck, lint, renderer build, and whitespace checks
passed. The sequential full suite recorded 3,235 passes, 195 skips, one TODO, and
three failures. One was the missing locale coverage corrected above; all four
translation coverage/interpolation checks passed afterward. The remaining two
failures are the existing `markdownMirror.test.js` symbolic-link fixtures, which
stop at Windows `EPERM` while creating their links. The full suite is therefore
not described as all green. Build output retains the existing large-chunk warning.

Publication review excluded private contacts, environment files, model downloads,
Hermes response/log files, screenshots, and local orchestration evidence. Pattern
scanning and comparison against configured private credential/contact values
found no such values in publication files. This is source-publication validation;
no app restart, Windows installer build, live voice/clipboard send, or headset
listening test was performed during this preparation.

## Local readback repair, September 10, 2026

Follow-up: the user chose short helper summaries in a distinct voice. The new
**Short helper summaries** control is under Settings > General > Hands free and
Read back. It uses one or two complete sentences from a Codex helper's written
final, prefixed by its nickname, bounded to 60 words/450 characters. This is a
local extract, with no extra model request. Cori remains the configured lead
voice; the installed Lessac model is selected only for helper speech.

The option defaults off in an unconfigured installation and persists in the
private user environment. `OPENWHISPR_HELPER_READBACK_ENABLED` controls it;
`OPENWHISPR_HELPER_PIPER_VOICE` points to the alternate model. Generic preference
saves now retain helper and Piper configuration. IPC settings are restricted to
the app's own main frames. Turning it off cancels only active/pending helper
items; replay also respects the setting. Helper identity survives overflow and
replay, and direct helpers share their parent's conversation selection.

Only genuine Codex thread-spawn finals with original completion times after
helper creation qualify. Copied history, ambiguous/malformed timing, duplicate
helper turns, and machine decisions stay silent. Claude/Cursor helper identity
and automatic root grouping of nested helpers are outside this change.
The option was enabled in the private user environment and loaded at 19:15 MDT
September 10 (01:15 UTC September 11), using the existing Lessac model. A private
environment backup was created; unrelated values were preserved. The dev app
runs in a separate hidden console, so terminal interrupts do not share its
console. Startup logged helper readback enabled and authenticated bridge health
passed. A real Sagan helper final produced one summary at 01:16:00 UTC; Piper
generated audio, completed playback, and the microphone rearmed at 01:16:09.
There were no speech/readback errors. The user's headset listening experience
and long-answer playback remain separate from this process/log evidence.

Validation for the combined readback work: 209 focused tests passed with no
skips; typecheck and renderer build passed. Frontend scoped lint passed; backend
scoped lint had no errors (existing unused-variable warnings remain in the
large IPC file). The helper persistence tests cover overlapping generic saves,
off/on ordering, write failures, multiline values, and restart. Voice tests also
reject a configuration that later makes helper and lead voices identical.

The reported Bob explanation produced two queued replies: a helper completion
followed by the main answer. The main answer was 4,960 raw characters, but the
watcher queued only 2,502 after response preparation. Both response preparation
and the speech engine had independent 2,500-character caps. Logs show normal
`response-readback-complete` microphone re-arm; no hotkey interruption or speech
failure was recorded in the incident window.

The local repair preserves complete ordinary answers, plays bounded chunks
sequentially, and filters Codex subagent completions by the owning session header.
Forked helper histories contain copied parent headers, which must not overwrite
that identity. Partial headers still need bounded reads without historical replay.
The existing 12,000-character inbox/archive budget remains; over-limit text gets
a spoken notice that the rest is in the source app. Memory citation trailers are
removed before speech. Piper playback deadlines use generated audio duration.

Focused validation covers response preparation, inbox/archive retention, chunk
ordering and interruption, speech duration, and Codex session filtering. See the
tests named in the September 10 entry in `docs/agent-lessons.md`. Changes are local.
The user-approved restart completed September 10 at 18:55 MDT (September 11 at
00:55 UTC). The new process started the Codex watcher and local CLI bridge;
authenticated health passed and logs confirmed microphone capture resumed.
A real long-answer/headset listening test remains unverified. No contacts, voice
routes, or provider settings changed during that restart. Helper readback was
still off then; the subsequent optional helper change is described above.

Validation: 158 affected readback/session/archive tests passed, with no skips;
typecheck passed. New/changed logic has no new lint findings. Explicit lint also
reports three pre-existing rules in `responseReadback.js` and
`speechTextSanitizer.js`, reproduced against HEAD. The earlier stale dashboard
copy assertion was aligned with its existing `42 saved replies await review`
wording during the helper-label follow-up; the dashboard tests now pass.

## Current local audit, September 6, 2026

Voice-command follow-up: the user's repeated contact-selection transcript exposed
the direct-contact parser's start-only match. The parser now accepts a trailing
selection with an empty message body, reserves incomplete control prefixes, and
waits for silence/physical commit through contact-message bodies. An observed
`answered question` transcription has a narrow alias. A live paste failure after
entering question-answer mode exposed unclear recovery wording; use `Clanker
switch to Codex` to return to chat. The native question-heading matcher now
checks the heading container as well as the text node. See the follow-up section
in the audit report for validation and remaining live-check limits. The user
confirmed normal chat paste resumed after switching to Codex. Follow-up checks:
90 focused tests, typecheck, explicit lint, renderer build, and PowerShell parse
passed. The later read-only question probe found no candidates; actual question
selection/paste remains unverified, as does live Discord contact selection.

Starting/current commit remains `5e820d76` on `main`; no commit/push or app restart
was performed. The [audit report](docs/AUDIT_2026-09-06.md) records the reviewed
scope, reproducers, checks, dependencies, and remaining work. Original dirty files
were preserved before implementation in
`C:\Users\jacob\tmp\openwhispr-audit-20260906-baseline`.

New local behavior:

- `Clanker answer question` verifies one visible Codex async Question card,
  then fills its pinned field on the next dictation without Enter. The route
  expires after two minutes, refuses ambiguity/changed identities, and retains
  failed-answer text on the clipboard. It requires Windows and a live check.
- Soft pause/readback-off retain unread replies for manual Replay instead of
  marking them skipped and removing saved copies. Discord/agent cancellation
  remains independent; physical interruption and explicit Skip are unchanged.
- Meeting stop preserves final audio/transcript flush. Failed saves have a silent
  persistent Retry button and per-note in-memory recovery. Keep the window open
  until saving succeeds. Periodic/final/diarization persistence is ordered so
  late speaker enrichment cannot erase newer text. Plain-text exports work.
- Contacts/inbox IPC is restricted to intended app main frames; privileged
  navigation accepts only the configured app document. Local API body parsing
  preserves split Unicode, counts bytes, and settles aborts safely.
- Tiptap packages align at 3.30.4, xmldom is 0.8.15, and compatible development
  dependency updates clear the final full npm audit. No install scripts ran.
- Locale coverage is complete for these controls. Portable test fixtures no
  longer read the real development environment or installed model cache.

Combined tests: 2,980 passes, two symbolic-link fixture failures (`EPERM` even
outside the sandbox), 195 skips, one TODO. The process-tree test was excluded
from that sandbox invocation and its eight-test file passed separately outside
the sandbox. Typecheck/lint/renderer build passed; isolated browser checks of the
actual rich-text editor passed. See the report for exact commands and focused
tests. Do not describe the broad suite as all green or the voice paths as live
tested. Background noise holding final replies remains unresolved.

The historical publication notes below are retained as dated evidence. The new
audit additions and previously dirty recording/privacy/window fixes are local.

## Reference links

- [User manual](docs/USER_MANUAL.md): daily operation, Home/Away wiring, Discord
  contacts/readback, meeting export, shutdown, and recovery.
- [Collaborator features](COLLABORATOR_FEATURES.md): original-versus-fork scope.
- [Hands Free dashboard](docs/hands-free-dashboard.md): current state, inbox,
  contacts, and safety behavior.
- [Agent lessons](docs/agent-lessons.md), [AGENTS.md](AGENTS.md), and the relevant
  project skill: maintained debugging guidance and shared-agent conventions.
- [Technical reference](CLAUDE.md) and [collaboration workflow](docs/AI_ORCHESTRATION.md):
  architecture and safe implementation/review practices.

## Publication baseline and change set

Verified before this publication:

- Checkout: `C:\Users\jacob\openwhispr`, branch `main`.
- Starting HEAD and fetched `origin/main`: `b7b48179`,
  `feat(hands-free): add contact-scoped Discord readback`.
- Personal origin: `https://github.com/Blast3d/OpenWhispr-Blast3d.git`.
- Upstream: `https://github.com/OpenWhispr/openwhispr.git`.
- Cached upstream reference: `f03e027e9104a5620039ff099336ec29e1b0897d`.
  The local comparison reports 58 upstream-only and 15 fork-only commits.
- `origin/main` was fetched before committing; it had no newer work to reconcile.
  Upstream was not refreshed. Do not describe its cached reference as the latest
  available release or current GitHub state.

The implementation is now committed as **`7597a0b9`**,
`feat(hands-free): add dashboard and long-session safety guards`. This handoff,
the manual, and shared guidance are in its companion documentation commit.
Use `git log -2 --oneline` for the final IDs rather than treating the starting
baseline above as the current HEAD.

Inspect `git status --short` and the diff before future edits; do not reset, stash,
restore, or overwrite any new local work automatically. Publish only when the user
asks, to the verified personal remote/branch, never upstream by assumption.

## Preserve these user decisions

- Keep the working headset-mute/quiet-to-send behavior and its existing timing.
  Page Down/mouse Back commits active dictation and interrupts Piper during speech;
  it is not a global microphone mute or a general start hotkey.
- Keep deliberate `Clanker ...` parsing. Missed keywords in raw STT are an open
  recognition issue, not proof that cleanup or output volume is broken.
- Gemma is the user's chosen primary cleanup LLM. Transcription and Piper are
  separate model roles. Read the current selection instead of silently changing it.
- Speak final agent answers only, not progress/tool/thinking output. Do not read
  old completions when OpenWhispr starts. Preserve physical readback interruption.
- Discord has a separate off-by-default readback toggle. Read only newly captured
  messages from the selected approved DM contact, never the user's outgoing text.
- A direct approved alias selects/pins Discord; subsequent dictation stays with
  that person until switched. Contact-name-only means open/select, not send.
  There is no extra implemented `Clanker confirm send` step.
- Keep Home/Away presets. Both request `Voicemeeter Input` for Piper; the input
  changes from the Arctis microphone to `CABLE Output`. Never loop Piper into the
  incoming cable. Profiles do not configure Discord/Voicemeeter themselves.
- Meeting transcripts must remain distinct from generated notes and target
  readback. Existing post-meeting Generate Notes is not a new fork-only feature.
- Save inbox overflow locally. At a runaway-recording limit, pause safely, retain
  recovery audio, and send nothing. Do not automatically resume that safety pause.

## Implementation in `7597a0b9`

### Dashboard and inbox

`HandsFreeDashboard.tsx`, `useHandsFreeState.ts`, `handsFreeSession.js`, and
`handsFreeIpc.js` add a Windows sidebar page, configured target/contact status,
processing stages, and transcription/cleanup/paste-send timings. Last-result
timings survive re-arming. Target display is not remote delivery confirmation.

Main owns observable inbox state; the dictation renderer owns microphone-aware
FIFO playback. Replay/skip use attempt identities to reject stale acknowledgments.
Agent conversation selection is independent of sending. Global/contact permission
changes cancel disallowed queued/active readback. Failed speech is not marked read.

### Contacts and bounded storage

`approvedContactEditor.js` validates aliases and Discord identities, checks file
revisions, preserves extra fields, and backs up before replacement. It edits the
existing private registry; no real contacts were changed by implementation tests.

The inbox holds up to 500 active and 100 completed entries. `readbackArchive.js`
saves overflow under the app's user-data directory. Loading up to 50 saved replies
does not speak or acknowledge them. They remain durable until read or explicitly
skipped. Storage failures warn instead of permitting unbounded queue growth.
Unused conversation metadata is pruned except for the selected conversation.

`incrementalJsonlReader.js` bounds Codex/Cursor transcript reads and partial-line
buffers. Startup baselines, split UTF-8/JSON lines, truncation, file-state limits,
and current-session-only readback have synthetic regression coverage. Unchanged
state polls no longer copy the entire inbox.

### Startup and runaway capture

Always-listening re-arm handles both false and rejected starts with bounded,
cancellable retries. The original transient microphone/policy condition from the
user's failed startup remains unconfirmed; the missing retry was reproduced.

`captureSafety.ts`, `audioManager.js`, and `recordingRecovery.js` stop continuous
dictation at 30 minutes or 64 MiB of retained encoded audio. The guard replaces
normal finalization so it cannot trigger transcription/cleanup/send. It retains
the final chunk, stops capture/streaming, and saves ordered recovery parts locally.
A save failure keeps audio in memory and blocks new capture. Retry/start is
explicit; this limit does not cover meeting recordings.

### Test isolation

Three existing model-test files now stub the actual cache-root boundary. Do not
elevate tests that try to write installed model weights; fix their fixture paths.
See [agent lessons](docs/agent-lessons.md) for cause and prevention.

## Validation and limits

Before publishing, **105 focused tests passed** across the dashboard, contacts,
readback/streaming lifecycle, storage/recovery, startup, command/profile, and
model-cache fixtures. Typecheck, lint, renderer build, and diff checks passed too.
The checked change set contained no private-data paths or credential-pattern
candidates; the Codex/Claude skill copies matched. This is not a comprehensive
secret audit or an all-suite/live-audio success claim.

The preceding implementation pass reported **98 focused tests passing**, plus
typecheck, lint, renderer build, and `git diff --check`. That is scoped automated
evidence, not an all-suite-green or end-to-end audio claim. Consult the linked
tests and rerun them for subsequent code changes. The full suite was not rerun
for that safety-fix pass; older broad-suite failures are not silently cleared.

For the September 4 documentation pass, both focused command/profile test files
passed again: **27 tests**, no failures or skips. The manual's **19 command
examples** were also checked against the parser, including stripping the trailing
target words. Formatting checks passed across **16 maintained Markdown files**,
and all **80 local links/heading targets** checked successfully. `git diff --check`
passed. No full build or live send/audio test was needed for these prose edits.

This publication does not restart the app, send messages, change models,
edit real contacts, or establish new live-audio results. Main/preload/native-helper
changes require a controlled restart before testing the committed behavior.

Still needs live verification after restart:

1. Cold start without the Windows key; then normal headset-mute-to-send.
2. Home and Away input plus Piper output, checking that there is no feedback loop.
3. Page Down/mouse Back interruption, new dictation, Replay, and Skip.
4. A real approved contact sends a new Discord DM; outgoing text is not read.
   Switch contact and disable its permission while another reply is pending.
5. Select one of two agent conversations without changing the send destination.
6. A controlled long-session observation and recovery test using safe test fixtures,
   not a real message or deliberately exhausting the user's disk/RAM.

Windows blue screens/native model crashes remain a separate investigation. These
app safeguards are not evidence of a hardware/driver fix or a leak-free native
runtime. Do not infer their cause from high RAM usage alone.

## Deferred issue: background noise holds final readback

Recorded September 4, 2026; **not fixed**. The user reports final replies only
playing after another question is sent. They chose to defer unless a small,
safe fix is available, retaining the current Home/Away and headset-mute-to-send
workflow. They report less background noise with AirPods; that is not a verified
Away-mode resolution.

In `src/hooks/useAudioRecording.js`, the auto-stop speech flag latches at RMS
0.006, and subsequent levels of at least 0.004 keep capture active. Readback
cannot release that capture once speech is latched. An in-memory reproduction
using the actual auto-stop/readback callbacks applied one 0.007 spike followed
by 0.0045 noise with no preview text: a reply stayed pending for 60 seconds.
Simulated mute released it after the existing 2.4-second quiet interval, without
a new question. Earlier logs show completion-to-renderer delivery in 3Ã¢â‚¬â€œ6 ms
while capture continued. The latest reported live occurrence remains unconfirmed
because the newest session log was empty.

This path uses sound level, not a reliable voice/noise classification. Do not
remove the speech guard, treat an empty preview as proof of silence, or force
stop/send on a readback timeout: those shortcuts can lose or send real dictation.
Next repair needs a tested distinction between background-only capture and an
unfinished utterance, or a capture-preserving handoff. Cover steady noise, quiet
speech, delayed preview text, streaming, mute-to-send, FIFO replies, and physical
interruption. Verify Home and Away with live audio before claiming resolution.
No runtime code, settings, models, or microphone timing changed for this note.

## Local September 5 fix: VS Code windows and paste targeting

On `main` at `5e820d76`, the local `src/helpers/clipboard.js` change enumerates
actual top-level windows and prefers the editor captured at recording start.
Previously the captured handle was ignored and `Process.MainWindowHandle`
exposed only one of VS Code's windows. If the first window has no selected
Codex/Claude extension composer, the paste path now checks the other eligible
editor windows. Paste and Enter use the successfully focused window. Terminal,
source-editor and generic Agents inputs cannot win the Codex/Claude matcher;
foreground and keyboard focus are confirmed before accepting the composer.
Already active provider tabs are not clicked again, which avoids toggling their
pane closed while looking for the composer.

Validation: 27 clipboard restore/paste tests and 11 new routing cases passed; eight
related Discord lifecycle/contact tests passed (four macOS capture tests skipped
on Windows). Lint and typecheck passed. Live focus-only probes enumerated both
the editor and Agents window in the same process, rejected the Agents input,
and focused both Claude's Message input and Codex's Ask for follow-up changes
in the editor. A later probe correctly stopped when Windows refused foreground
activation; it did not click or paste into the other foreground app. No text
was pasted or sent during those probes. With the user's approval, OpenWhispr
was quit normally through its tray menu and restarted on September 5 at 12:31
America/Denver using the same development profile. The new process loaded
after the patch; the renderer server, dictation shortcuts and local cleanup
model started, and the saved target remains Codex. The user subsequently confirmed
that dictated text reached Codex with the formerly problematic idle agent window
open. This verifies that reported paste scenario; Claude was focus-tested only.
No commit or push was performed. Existing dirty handoff and lesson notes were
preserved.

A later full development launch failed because the standalone Vite server from
the coordinated restart still owned port 5183 after Electron had exited. On the
user's shutdown request, that exact Vite process and its console child were
stopped. Port 5183 was verified free, with no OpenWhispr app or named speech/model
servers running. Use the paired development launcher for the next full start;
do not start a second renderer alongside an existing standalone server. VS Code
extension hosts are separate from the app lifecycle.

## Local terminal recording mode, September 6, 2026

`npm.cmd run dev:record` now launches the existing `dev` script through
`scripts/run-recording-dev.js`. `scripts/recording-output.js` emits only a fixed
list of event names, severity labels, audio counters and hidden-detail placeholders.
Both child output streams are filtered, including preparation and Vite output;
unknown text is withheld rather than relying on IP/token pattern matching.
App behavior, private diagnostic files and existing runtime settings are unchanged.
The current app was not restarted. Start this mode after quitting the current app
and runner, then use **Terminal: Clear** before recording. Whole-window UI, previous
scrollback and spoken readback are outside the filter's scope.

Focused validation: `node --test test/helpers/recordingOutput.test.js`; targeted
ESLint, Prettier and `git diff --check`. Output tests use synthetic private strings,
every split point, split UTF-8/terminal controls, overlong lines, both real child
streams, failed launches, exit codes and stopping a disposable child/grandchild.
All eight tests passed. The Windows process-tree test required execution outside
the sandbox, which denied `taskkill` even for these disposable test processes.
The user subsequently confirmed that recording mode hides the terminal details in
their live session. The agent did not perform a full app recording test.
Changes are local on `main`; preserve the pre-existing clipboard fix and docs edits.

## Local contact ID masking and window focus, September 6, 2026

The approved-contact editor in `src/components/HandsFreeDashboard.tsx` masks both
Discord user IDs and DM channel IDs, with independent eye buttons to reveal/hide
them. Visibility resets on save, reload and contact addition/removal, preventing
index reuse from revealing another contact. Display names and alias fields remain
visible. No real contacts were written during this change. An isolated Playwright
browser check with sample contacts verified masking, mouse/keyboard toggles, exact
ID values on save, extra-alias preservation and remasking after removal/reload.
The sample browser could not connect Vite HMR under Edge's local-network policy;
the loaded component and interactive checks worked without that connection.

`clipboard.js` previously called Windows `SW_RESTORE` unconditionally when focusing
a chat composer. That also restores maximized/snapped windows to normal size.
It now checks `IsIconic` first and restores only minimized windows, preserving
existing foreground/composer safeguards. The actual PowerShell activation block
failed the new synthetic Win32-state regression before the change and passes after.
All 39 focused clipboard/routing checks, renderer typecheck and targeted lint pass.
The window-focus change needs an app restart; a live voice-send check remains open.

The saved contact registry currently has no extra-alias arrays for the three
contacts the user identified. Its last-write timestamp predates these UI changes;
no matching backup or VS Code local-history entry was found. Do not invent aliases
or overwrite identity fields. Restore only the user's supplied aliases, using the
existing revision-checked editor and backup workflow.

The formerly deferred `Clanker answer question` request now has a local
implementation; see the current audit section above. Ordinary dictation uses the
chat composer unless that explicit question route has been selected.

## Safe next session

Read this handoff and the current diff, choose a narrow task, and state what will
be verified. For live testing, coordinate a restart because the user communicates
through the running app. Use a harmless local draft before any real recipient.

Closing the control-panel X hides to the tray. Use tray **Quit** for service
shutdown; stop a remaining dev runner in its own terminal if necessary. Never
terminate all Node/Electron processes indiscriminately.

Standalone Hermes is optional legacy integration code, not a required coordinator
or a dependency to install as part of ordinary OpenWhispr work. Historical grill
notes retain older proposals; their dated updates and this handoff describe the
current implemented boundaries.

### September 8 panel integration: P14, P01, P05

The ten audited seats selected damaged saved-reply isolation, durable failed
meeting saves, and missing-audio pending replies. Source changes remain local;
the separately authorized private GitHub repository contains reports only.

P14 adds ReadbackArchive.loadPage (50 healthy, 200 inspected records per call;
linear directory metadata scan) and explicit cursor continuation. Malformed
records stay on disk. P05 changes both missing-state exits to pending; two
regressions failed before the fix and passed after it.

P01 uses meetingTranscriptRecoveryJournal, Service and Ipc helpers, typed preload
methods, the existing ordered renderer saver, and MeetingTranscriptRecovery UI.
Journal limits are 2 MiB transcript, 3 MiB serialized record, 50 records, 32 MiB
storage and 200 entries, with temporary-write headroom. Directory sync is best
effort on Windows; no universal power-loss guarantee. Recovery IPC accepts only
the control-panel main frame. The commit callback uses an immediate synchronous
SQLite transaction; baseline includes meaningful fields and stable identity,
not only coarse timestamps. Keep unknown baselines unknown. Discovery never
mutates notes; retries are explicit, and journal cleanup uses exact tokens.

Claude completed the P05 regression tests but its P01 service attempt spent its
600-second deadline reasoning without returning code. That reservation remains
held for provider reconciliation; automated revision/handoff correctly stayed
held. Codex implemented the service locally; Grok's journal foundation received
independent filesystem corrections. Do not credit the timed-out code attempt.

No app restart or live voice/send/meeting test was performed. See this run's
review/final-validation.json for final synthetic and rendered fixture evidence.
