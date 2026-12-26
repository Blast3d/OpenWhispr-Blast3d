# OpenWhispr Agent Lessons

Search by symptom before repeating an investigation. Dates mark observations. Confirm
current behavior against source. Test names refer to `test/helpers/` unless otherwise
specified. Treat fixtures, live input, delivery and audible playback as separate evidence.

## Compare the selected run with its saved owner, December 21, 2026

Mission Control once missed a Claude run in a separate project and showed
an earlier ASTRA run. Check the exact run ID, its coordinator and the
Orchestrator's registered project receipt before changing lead settings.
A successful execution rejected in review has a different outcome from a
process failure. Test the orbit and team reports together with
`test/components/missionTaskStatus.test.js`.

## Check the live microphone when commands and dictation both go quiet, December 16, 2026

Hands Free showed Listening on silent Away CABLE Output. Verify peak, speech windows and
actual microphone on the next recording after switching to Home. The dashboard explains
Away's desktop block without switching automatically. Limit “Clicker/Clinker/Flanker
desktop” to complete read-only “show controls”. Block other variants from clicks, typing,
paste and answers. Check `handsFreeDashboard.test.js`, `desktopVoiceCapture.test.js`, `desktopVoiceIpc.test.js` and
`audioManagerTranscriptionKeywords.test.js` tests.

## Verify both spoken and written Away questions, December 13, 2026

Away truncated progress, suppressed normal finals and skipped question readback. Select the
full public update before dedupe, separate notification and speech, recheck profile at
playback and disable automatic answer focus for Discord copies. Recipient confirmed full
audio and choices. For paste failures verify fresh receipt, foreground and empty composer,
bound focus wait and clipboard ownership across reads. Never clear a draft or repeat Enter.
Test `acknowledgmentReadback.test.js`, `pushedReadback.test.js`, `completionNotificationRuntime.test.js` and
`discordNotificationTransport.test.js`.

## Verify human pickup and release the caller, December 13, 2026

Both tiles appeared while ringing. The phone heard only the last word and the PC stayed
connected. Arm via approved tile, require fresh spoken “hello” on that connection, then ask
separately. Hold ordinary replies. Recheck connection and caller before leaving, including
local-only after hang-up. Exercise long rings, silence, replacement, expired grants and
late transcripts. Verify phone audio and PC idle.

## Check both sides of Away audio and preserve the first reply, December 13, 2026

Discord used the headset both ways. Voicemeeter B1 was off (`return_off` → ready). Check
endpoints, signal and phone audibility separately. Register replies immediately on
successful greeting playback, then verify connection before speaking. Test delayed
verification and exactly one missed-call DM in `completionNotifications.test.js` and
`discordNotificationTransport.test.js`.

## Confirm a docked dashboard after the main frame settles, December 12, 2026

A hidden Electron page loaded before acknowledgment. After `did-stop-loading` recheck layer
visibility, origin, URL and selection generation. Reject stale layouts. Isolated packaged
bridge restored project for three shortcuts. See `workspaceDashboards.test.js`.

## Defer translations without changing dictation prompts, December 12, 2026

Keep English and synchronous prompts. Await initial UI language before paint and defer
other local translations. Initial Windows script bytes fell from 4,180,002 to 2,293,213.
Check English switchback, Chinese variants, RTL and packaged offline file loading
separately from timing.

## Build the runtime settings into the selected output, December 12, 2026

Hard-coded `writeBundle` misplaced API/auth URLs in src/dist. Emit a named bundle asset,
isolate build options and check custom disk and memory builds exclude unrelated keys
(`test/scripts/viteRuntimeEnv.test.js`).

## Release the speech server startup timer, December 12, 2026

Successful transcription left a 60-second race timer alive. Clear it in finally on both
outcomes. Check pending handles (`parakeetWsStartup.test.js`) and process exit. Local field note and
command replays exited within two seconds.

## Restore the project on an explicit skill shortcut, December 12, 2026

Compare project fragment on explicit skill selection. Path/query alone acknowledged another
project. Preserve unsaved navigation on layout updates (`workspaceDashboards.test.js`).

## Keep Mission Control panel keys distinct, December 12, 2026

Shared run keys left duplicate, unpinned Prompts after Briefing. Namespace by component,
project and run. Mission Control fixture verifies one panel, retained window binding and
restored draft without approval.

## Check the local Chat model separately from the mode, December 12, 2026

Local mode can outlive a model. Verify Workshop's own model ID against `modelGetAll()` at
review and approval. `test/fixtures/missionControl.cjs` simulates blank, changed and removed
selections.

## Measure changed pixels inside moving regions, December 12, 2026

Mask unchanged pixels to transparent black only over the acknowledged base. Lost base or
resize requires opaque refresh. At 1200×800, Electron traffic fell from 1,561 to 451 kB/s
near 16 fps. Check painted bytes, idle traffic and CPU separately.

## Check the shape and path of each helper separately, December 12, 2026

Uniform copies synchronized workers. Apply independent phase, rate, bend and rotation
afterwards, matching surface samples. Measure projected contact reversals too. Slower
flight and softer contact reduced simulated four-worker peak acceleration from 4,861 to 867
px/s² at 960×600, 60 fps.

## Exercise a docked viewer while the host is hidden, December 12, 2026

Hidden child skipped fetch until resize. Allow docked loads, detach on navigation and keep
standalone pause. Orchestrator `tests/mission_controls.browser.cjs` forces hidden delayed
lookup. Verify selected run and draft after resize.

## Confirm a desktop command at the recognizer boundary, December 16, 2026

Salvage unfinished streams only for dictation. Actions need finalization and matching
capture ID. Nemotron Done! plus flushed audio can confirm a trailing segment. Scope
synthetic “Clanker deskop” strictly to exact wake. Wrong wake cannot authorize clicks
(`desktopVoiceOnlineCapture.test.js`, `desktopVoiceCapture.test.js`).

## Follow spoken commands through dispatch, December 12, 2026

Parser success hid accidental contact dispatch. Exercise real preload/IPC effects including
Spotify, swapped/missing words and growing previews like “pause Spotify”. Keep
`voiceCommandCatalog.js` examples anonymous. `voiceCommandEndpoints.test.js` and `voiceCommandMistakes.test.js`
cover isolated effects only.

## Measure chat paste and Enter separately, December 11, 2026

Discovery, focus retry and waits confound paste timing. Ten paired fake desktops measured
combined keyboard child runtime falling from 633 to 63 ms compiled. Verify field,
foreground and modifiers before each action. Fall back to PowerShell only if absent before
dispatch. Never retry uncertain sends. Verify spoken paste separately.

## Check both live visualizer views after a music setting changes, December 11, 2026

Pages cached settings and suppressed EQ under Dashboards. Send all three music settings on
the sequenced spectrum channel even idle. Preserve pending edits and replace saved values.
`test/fixtures/spotifyPair.cjs` covers both views and reconnection with synthetic bands.

## Check for dictionary words before genuine speech, December 11, 2026

Ordered period-separated gpt-transcribe keyword echoes escaped whole-response rejection
before real speech. Compare exact request keywords before cleanup/routing. Preserve suffix
and recover dictionary-only results. Check streamed, JSON and near misses in
`audioManagerTranscriptionKeywords.test.js` and `dictionaryEchoFilter.test.js`.

## Clear the native Workspace on control panel reload, December 11, 2026

React teardown could skip Workspace detach on reload into Home. Detach on parent
did-navigate even during pending connections. Electron rendering fixture checks parent
pixels. Preserve same-document navigation and tray restore.

## Test dialog shortcuts with Hands Free running, December 11, 2026

Escape worked in isolation but global Hands Free cancel captured it live. Keep visible
close and voice dismissal. Test live.

## Check the Windows focus payload with zero and multiple models, December 11, 2026

Missing PowerShell branches serialized as {} and broke greeting .match(). Return $null for
zero/multiple controls. Ignore non-string model while retaining editor/agent. Windows JSON
test covers all three counts.

## Check the wording before debugging the startup voice, December 19, 2026

Compare played text, research and speech input. Garbling came from terse headlines and
loose source matching. Require concrete discussion/action and a source match beyond the
opener. Retest excerpts blind in isolation. `startupResearch.test.js` checks pre-reservation
rejection and `startupGreeting.test.js` checks numbered speech cleanup, without speaker proof.

## Check each startup suggestion across launches, December 11, 2026

Distinct trios repeated a coding idea by launch six. Compare individual ideas and URLs
against archive. Mark played only on matching unskipped speech success. `startupIdeaArchive.test.js`,
`startupResearch.test.js` and renderer priority cover selection. Three isolated calls yielded nine
distinct links.

## Check both sides of spoken announcements, December 11, 2026

Announcements omitted provider and IPC required inbox replies. Check hook through backend.
Match current greeting at playback and canned phrases exactly. Test edits, replay and
contact names. Settings alone cannot identify WAV origin.

## Read focus when the startup greeting is ready to play, December 3, 2026

Resolve after audio waits and retry changed HWND/UIA focus. Walk to nearest owned document
and selected model control. Saved auto-send can be stale. Before Control Panel opens, cache
external focus for self-foreground only. Label prior focus separately from project.
Read-only Codex probe, `clipboardWindowsTarget.test.js` and stubbed
`useAudioRecordingCompletionPriority.test.js` cover switching.

## `tar@8` stream extraction and `node-gyp` compatibility on Windows, December 1, 2026

tar@8 removed writable tar.x() and can close unbzip2-stream before EOF padding drains. Use
`src/helpers/systemTar.js` `extractTarBz2Stream(archivePath, destDir)` for diarization,
Parakeet and Sherpa downloads. Preserve PassThrough, non-destroying iterator and drain.
Keep direct `^8.0.5` without global override while `node-gyp@12.4.0` calls streaming extract.
At this checkpoint `npm audit --omit=dev` reported zero production vulnerabilities.
Node 24.22.1 Windows valid/corrupt checks passed (`diarizationExtract.test.js`,
`test/scripts/downloadSherpaOnnx.test.js`).

## Clear control-panel `dragContents` on interrupted gestures and reset docked emulation on renderer crash, December 1, 2026

Stale drag targets survived reconnect. Clear `dragContents` on detach and 10-second idle,
preserving `releaseInput()` for wheel during drag. Restore drag/keyboard state on rejected
`sendCommand`. Clear docked viewport on `render-process-gone` to invalidate stale dimensions
(`controlPanelSurface.test.js`, `workspaceDashboards.test.js`).

## Verify the page after a resize or reconnect

Resize could hide navigation failure. Await and verify actual document, then verify service
identity on reconnect even at same port (`workspaceDashboards.test.js`, `workspaceService.test.js`).

## Check the Workspace pixels in the docked control panel

Compare editor stage, CSS viewport and far corner after splitter changes. Fit capture to
compositor. Scale parent input separately from child WebContentsView zoom. Use native child
bounds for pixels and events. Disable background throttling after load on Windows. Verify
125% zoom and restored geometry.

On desktop hide/minimize move the same Workspace view to a never-shown BaseWindow. A
healthy service could hang hidden capture after tray close. `workspaceControlPanelRendering.test.js`
checks new navigation, typing, scrolling, overlay, both sides of boundary and retained
edits on reopen.

On November 30 a missed request erased a healthy image despite 60 good direct frames. Keep
last frame, suspend input and recover on identical pixels.
`test/vscode-visualizer/controlPanelTab.test.js` covers timeout and sustained loss.

## Check the full activity entry after the visualizer switches to Dashboards

Hidden log left only 24 flying characters. Hide border/header alone. Check rendered last
word and scroll to final character after flight. Electron covered 691 and 320 px, installed
extension wrapped complete entries at 423 px on November 30.

## Check both places Antigravity stores a tool's display

In VS Code 1.13, 27/32 samples had embedded public `Step.generic.result.step_render_info`
despite sparse SQLite `render_info`. Respect hidden flag, skip oversize and use original
timestamp without replaying finals. Buffered tasks can finish with zero events and waiting
status. Settle from verified outcome even with speech off. Restart probe recovered Codex,
Claude and Grok.

## Wire Antigravity completed replies to Piper readback, not only the visualizer, November 28, 2026

Activity alone never starts Piper. Accept root Desktop source 1 and VS Code 22, excluding
parent references. Live SQLite showed final `step_type` 15, DONE status 3, PlannerResponse
public field 1 without `tool_calls` 7. Baseline history and send each new final once via
`antigravity-response-ready`. Check `RESPONSE_CHANNELS`, `preload.js`, `useAudioRecording.js` and
archive. `agentActivity.test.js`, `agentActivityWatchers.test.js`, `handsFreeSession.test.js`, `pushedReadback.test.js` and npm run
typecheck passed. Live audio remained unchecked.

## Check the foreground window on a spoken Notepad switch, November 28, 2026

Saving Notepad target didn't open it. Launch closed app via Windows and verify foreground
handle/executable in detect-only mode. Live probe reused handle on second switch.
`spokenTargetSwitch.test.js` checks failed focus.

## Identify composer ownership and worker transports explicitly, November 12, 2026

Conversation titles mentioning another provider broke focus. Match exact extension ID or
stable frame and field role. Retain foreground, modifier, runtime-ID and submission guards.
For Antigravity VS Code use raw UIA. November 29 saw Message input ComboBox under
`antigravity.agentSidePanelInputBox` five ancestors up, `google.google-antigravity` URL 25 up.
Control view missed the group. `clipboardComposerOwnership.test.js` covers foreign frames. Live focus
alone cannot prove paste.

Codex/Gemini CLI workers bypass desktop stores. Bridge bounded public dispatcher artifacts
into silent activity. `orchestratorActivity.test.js` tests replay, concurrency and malformed writes.
Real smoke replies reached authenticated feed.

## Frame worker lanes, not momentary positions, and keep a speaker's stop collision-safe, November 12, 2026

Instantaneous fit varied scale 2.1×. Give each worker a latitude lane on one tilted shell
sized from resting body. Ease whole-lane framing on visibility changes, using present
positions only as floor. Independent orbit clocks advance by frame delta because begin()
resets body time. Ease speaker to rest, pause rigid shared motion and keep peers flying.
Supersedes November 7 fit advice.

Nine `persistentWorkerOrbits.test.js` checks caught old behavior. Muted Electron synthetic clips
reduced peak acceleration range from 1,929–8,657 to 449–642 px/s² at 8–11% smaller average
size. Check headset and real speech separately.

## Preserve lifecycle ownership and speech caveats, November 9, 2026

Callbacks outlived cleanup. Pin audio manager and generation, recheck after awaits and hold
uncertain question delivery for recovery. Cancellation cannot undo started effects. Narrow
metadata matching preserves caution sentences. Empty caution forces fallback. Run
`helperReadbackSummary.test.js` and `speechTextSanitizer.test.js` with disposal and clipboard/history
regressions.

## Preserve capture ownership and game scale through async lifecycle changes, October 24, 2026

Roll back pending Firefox capture on lost auth. Count actual opens and assign fresh owner
on reopen. Recorder loopback must exclude only its own process tree. Match current core
shader scale and reset aim/fire on recenter, visibility or source replacement even between
frames. `vrRecorderHost.test.js` and `webxrVisualizer.test.js` cover `HTTP/Three.js`. Background input still
manual.

## Render letter flights in world space and bind panel grips separately, October 24, 2026

Desktop overlays vanish in stereo. Use bounded world-space glyph/rain pools, tracked
squeeze poses and separate ray picking. Cancel all trigger drags on grab. Preserve
transforms and reserved reveal widths on reflow. `vrPanelGrab.test.js`, `vrGlyphFlights.test.js` and
`webxrVisualizer.test.js` cover loss, two hands and per-eye state. Check brightness, feel and frame
time in headset.

## Use canonical Windows path casing for direct React tests, October 24, 2026

Mixed `C:/users` and `C:/Users` loaded React 19.2.7 twice. Compare `process.cwd()` to
`fs.realpathSync.native(process.cwd())` before reinstalling. Resume-draft passed from
`C:\Users\jacob\openwhispr`. Distinguish test failures from wrapper stderr.

## Hand VR launch capabilities to the supported browser before pairing, October 24, 2026

Public scene with 401 cookie_missing followed VS Code embedded browser handoff (user
correction). Preserve original log labels. `npm.cmd run vr:edge` calls msedge.exe directly.
Check immersive support/embedding before token consumption, hand off complete URL
explicitly and prefer valid saved pairing. Origin-bound v2 token/proof headers are
script-readable capabilities. Keep host, origin, route and expiry checks. Never consume the
user's one-time URL for inspection.

Exercise fresh fixture hosts, unsupported browsers and reopen. 94 checks passed, one
skipped. Isolated Chromium showed playback and 99 caption characters. User headset pending.
Preserve Menu reopen handle, independent read-only activity and canonical workspace,
exclusion, UTF-8 and byte limits.

## VS Code pixelation recovery and worker camera continuity, November 7, 2026

Installed 0.1.8 bytes matched and resize restored sharpness. GPU cause unknown. Compare
canvas dimensions and deployed bytes. Set `openwhisprVisualizer.pagePath` to canonical
`src/public/readback-visualizer` to avoid stale packaging. Rebuild and reopen only
visualizer.

First worker jumped camera 7.5→20.748. Ease from last rendered distance through final
return, preserving speech floor, reduced-motion snap and glyph scale.
`persistentWorkerOrbits.test.js` checks continuity and frame independence. November 12 whole-lane
framing supersedes roaming fit. Keep birth corridor clear across vertical range and account
for activity-column offset at depth.

## Activity feeds and worker framing, October 28, 2026

Worker fit multiplied `uCameraScale` by ~2.57, brightening glyphs. Preserve speech glyph
scale and reserve activity width. For Antigravity parse typed SQLite protobuf displays
only. Grok ACP uses numeric timestamps and partial tools. Baseline files, bind sessions,
exclude thoughts and replace public rows in place. `agentActivity.test.js` and `agentActivityWatchers.test.js`
plus isolated read-only Electron verified sources.

## Keep worker identities and the approved code blob across renderers, October 24, 2026

Carry bounded opaque provider/worker identity through playback. Allocate lazy persistent
bodies per identity, independent uniforms/plucks and shared immutable buffers/textures.
Release speech without retracting. Bound slots, check actual shader extremes and detach
shared attributes before disposal. State/orbit tests cover reuse and separation. VR must
fingerprint approved SHAPE/VERT/FRAG and maintain per-eye depth targets.

## Electron 42 and the Windows SQLite binding, October 24, 2026 UTC

V8 External changes broke 12.9.0. [12.11.1 fixes Windows Electron 42
builds](https://github.com/WiseLibs/better-sqlite3/releases/tag/v12.11.1). Rebuild runtime
and binding together in isolation. Required database suite passed there. Never replace the
active dictation binding for another runtime.

## Speak the initial acknowledgment without speaking progress, October 23, 2026

Gate one short local opening on fresh human request. Codex may use commentary phase without
channel. Claude needs same-response tool use to avoid repeating finals.
`acknowledgmentReadback.test.js` and watchers check identity, history, duplicates and machine output.
See December 13 progress policy below.

## Keep each provider's speech hook in its own configuration, October 23, 2026

Codex watcher and misplaced Claude Stop both pushed the same live 46-character reply.
Inspect global and project hooks, remove cross-registrations with backups and keep Claude
Stop/SubagentStop in Claude settings. Reject [Codex hook
fields](https://learn.chatgpt.com/docs/hooks#common-input-fields) and transcript identities
even with custom or absent paths. Synthetic heartbeat retained one route. User reported
silence during Cogo test. Actual ingress unresolved.

## Reveal hidden Codex panes before composer discovery, October 23, 2026

On missing/unfocusable Codex composer only, verify foreground editor and modifiers, open
palette and set verified input via ValuePattern. Check real filter and unique exact Codex:
Open Codex Sidebar. InvokePattern avoids SetFocus stranding the active row. Reacquire fresh
composer. `clipboardCodexPane.test.js` exercised 23 simulated states and live focus recovered
hidden/minimized. Restore only minimized windows. No uncertain retries or Question Enter.

## Never reload a VS Code webview that needs audio, October 22, 2026

Reload lost click activation and suspended WebAudio. After port 8220 downtime another click
restored captions and response. Recover in place via reconnected →
`openwhispr-visualizer-reconnected` → state refresh. Include calls that fail after
reconnection.

## Run tests from the correctly cased repository path, October 21, 2026

`Set-Location "C:\Users\jacob\openwhispr"` before `npm test`. Lowercase path duplicated React,
failing 35 files and hanging `assistantPanel.test.js`. All 36 passed after casing correction alone.

## Claude subagents need SubagentStop, and the live renderer must not hot-reload, October 21, 2026

Claude Stop covers the lead only. Register SubagentStop too, allow claude-code metadata
through inbox/archive and prefer `last_assistant_message` to lagging transcripts. Handle
empty `agent_type` and SubagentHandback reports. Source review found Vite Fast Refresh on
`useAudioRecording.js` could call `audioManager`.cleanup(). Keep live edits main-process only
or coordinate restart.

## Model fixtures must isolate the cache root, October 21, 2026

Electron home mock missed `USERPROFILE` and cache overrides. Synthetic zero-tensor GGUF
reached real cache. Stub `modelDirUtils`.`getCacheRoot()` and assert path containment before
writes. `modelManagerContextSizing.test.js` and local reasoning passed 22 adversarial checks.
Preserve suspicious bytes and establish provenance beyond size.

## Audit boundary and cancellation repairs, October 14, 2026

Require `spokenCommandOnly: true` before paste-text interprets controls. Apply noun checks
across fragments and contacts. Prefer leading explicit recipient (`ipcSpokenCommandBoundary.test.js`,
`spokenCommandBoundaries.test.js`). Recheck cancellation after every awaited capture stage. Dispose
late media, limit preparation cancel to pending starts and retain recycling deadline
through streaming cancellation (`captureStartCancellation.test.js`, `captureIdleRecycle.test.js`).

Serialize encrypted writes, clears and resets across managers before acknowledgment.
Recover backup before key creation and preserve unreadable backups. Await child close
before conversion cleanup and close failed listeners. `secretPersistence.test.js` and
`auditResourceCleanup.test.js` isolate effects. Use installed Electron ABI with `REQUIRE_DB_TESTS=1`.

## Garbled commands must not become Discord contacts, October 11, 2026

Unmatched controls entered contact delivery. October logs showed ten refusals. Reserve
`SPOKEN_RESERVED_CONTROL_WORDS`, discard `unrecognizedCommand` with feedback and reject noun
phrases like “that last command”. Match real `textPreview` aliases (dex, nopad, note pad,
totepad, clot, claw, cl code) to `AUTO_SUBMIT_TARGETS` in `ipcHandlers.js`. Emit “switch to
totepad” for main splitting. `spokenCommands.test.js` covers aliases.

On October 24 raw “command switch tod code” meant Claude Code. Cleanup changed it to Codex
despite passing parser tests. Select with `result.rawText` and allow cleanup only on matching
bodies. Exercise full callbacks and guarded native focus. Two live switches and
vscode-claude-code status confirmed routing, without proving audio. Partial or fuzzy
matches remain separate.

## Paste target lookups must not race a clock, October 11, 2026

PowerShell enumerated ~470 processes in 1,159–1,193 ms and missed all five one-second
deadlines. Silent absence diverted paste. Check “Windows target lookup failed”. Prefer
`window-lookup-v1` `--find-windows` and `--window-info`. Upstream prebuilds lack it.
`scripts/build-windows-fast-paste.js` finds cl via vswhere. Fallback queries named processes
with five-second budget. Time actual spawn arguments. `clipboardWindowsLookup.test.js` passed 12
checks. Read-only Claude routing measured 42 ms native, 341 ms fallback. Spoken paste
separate.

## Filesystem watcher fixture teardown, October 9, 2026

Electron 41 hung deleting a watched directory. Stop optional watcher before removing
fixture in one callback. `cursorReadbackWatcher.test.js` passed three checks. `extractArchive.test.js` hit open
ZIP streams after success/rejection. Await bounded asynchronous temporary removal. Five
checks passed. Keep native ABI unchanged during live use.

## Launch checkout dependency drift, October 3, 2026

Missing remark-gfm and emojibase-data broke Vite in actual launch checkout. npm.cmd install
`--no-audit` `--no-fund` aligned dependencies without manifest changes. Check skipped
Electron/FFmpeg installers separately. `npm.cmd ls --depth=0`, `npm.cmd run build:renderer`,
authenticated `/v1/health` and capture logs confirmed recovery. Preserve audio profile and
check voice separately.

## Cross-platform Windows fixtures, October 3, 2026

Ubuntu refused unsupported Discord and Piper calls before Windows assertions. Scope and
restore platform descriptor. Preserve DM/duplicate and no-SAPI checks. Assert Linux/macOS
refusal without effects. Fourteen simulated checks passed.

## Recovery, durable receipts and test effects, October 3, 2026

Recover forced-stop history/clipboard before Busy interception
(`useAudioRecordingForceStop.test.js`). Archive before consuming Relay state. Dedupe source IDs and
persist acknowledgment before unlink, counting once even on Windows failure
(`relayRecoveryBoundary.test.js`, `readbackArchive.test.js`). Fault injection cannot establish power-loss
durability.

Mock actual `externalUrlOpener` process boundary. Electron shell mock missed Explorer
(`oauthLoopbackFlow.test.js`). Extract callback AST via `test/helpers/harness/functionSource.js` and
fail missing seams.

## Packaged files and external executables, October 3, 2026

Include `src/forkUpdatePolicy.js` explicitly. Unpack PowerShell helpers outside app.asar.
Verify assembled archive and helper alongside `test/scripts/packagedUpdater.test.js`. Keep
upstream replacement disabled.

## Authorize notifications at the effect boundary, October 3, 2026

Recheck synchronous current authority at each transport stage. Use short operation/stage
grants. Recheck foreground, modifiers and exact draft immediately before Enter. Distinguish
denial, timeout and protocol failure. Hold uncertain sends. Release clipboard during ring.
`notificationAuthorityIntegration.test.js` uses synthetic effects.

## Reconcile Relay effects by durable correlation, October 2, 2026

Lost append receipts can hide delivered requests. Persist intent transactionally first.
Only proven pre-spawn failure means unsent. Reconcile canonical `client_ref` without resend.
Keep newer questions and disarm without deleting on target switch. Preserve recovery
metadata through inbox/archive and observer. Suppress speech on `remoteDelivery` except
explicit Replay. Helper, composition and IPC regressions cover lost receipts, failed saves
and races.

## Preserve recovery metadata through response normalization, October 1, 2026 UTC

`windowBroadcast` rebuilt HandsFreeSession replies without recovered=true, causing automatic
speech. Preserve it through ReadbackArchive parsing and keep explicit replay separate.
`orchestratorReadbackRecovery.test.js` exercises seven composed paths with synthetic gateway, window
and speech.

## Orukeet preview succeeds but final transcription is empty, September 30, 2026

Verify selected model and exact waveform. Six seconds of leading silence emptied Cobalt
finals despite preview. Staging offline orukeet-v0.1.0 trims long near-silent starts only,
preserving 500 ms lead, pauses and ending. `parakeetServer.test.js` and seven replays passed. First
live attempt still failed, next pasted into Codex Question. Arrange bounded local capture
because No audio detected drops failed audio. Do not substitute preview or silently use
cloud.

## Cursor editor routing and first reply, September 29, 2026

Separate Agents window rejected paste. Launch Cursor `--classic`, verify editor before
opening Agent and require focused aislash-editor-input. Prime existing JSONL at startup,
read new files from start and ignore subagent endings. Manual editor accepted live draft
but first reply was silent. Windows watcher and routing fixtures passed. Verify fresh
spoken turn after restart.

## Silent capture versus optional cloud configuration, September 12, 2026

Zero PCM peak/RMS and user-confirmed mute explained missed dictation. Idle rearm does not
indicate restart. Correlate process age and shared-read/write logs with decoded amplitude.
`cloudConfigRequest` returns NO_API quietly for absent optional endpoint and logs configured
failures. See `sttConfigPolicy.test.js`. Track activity alone cannot establish speech.

## Forced-stop recovery and panel-audit verification, September 10, 2026

Held keys make safety-stop injection unsafe. Arm `forceStoppedRef` only for timeout/reset.
Recover history and clipboard before effects. Clear only on admitted new capture. Manual
`force-stop-dictation` stays manual. `windowManager` passes timeout on Mac. Check immediate
caller before accepting excerpt-based findings (`handsFreeForceStopRecovery.test.js`).

## vm-extracted closure tests need every free identifier, September 10, 2026

`vm.runInNewContext` lacks host globals and outer refs. Centralize doubles for every free
identifier and check extraction anchors after hook edits. `handsFreeForceStopRecovery.test.js` needed
`demoKindRef` and performance only on ordinary completion.

## Long answers and helper-agent readback, September 10, 2026

A 4,960-character completion yielded 2,502 characters of speech. Both preparation and
playback clipped near 2,500. Preserve 12,000-character archive bound and announce excess.
Sequence chunks as one cancellable item. Separate synthesis and WAV-duration deadlines.
Remove only standalone citation blocks.

Codex helper identity comes from first physical header, even with copied parents. Handle
partial and large headers within poll bounds. Test sentinel endings, mid-queue cancellation
and helper then root. `responseReadbackText.test.js`, `speechTextSanitizer.test.js`, `speechFeedbackPlayback.test.js`,
`codexReadbackWatcher.test.js` and `incrementalJsonlReader.test.js` covered synthetic WAVs. Restart verified
bridge and capture only.

### Optional helper summaries

Copied history gets fresh outer timestamps. Match first header, original
`started_at/completed_at` and turn ID. Silence ambiguous creation-second events. Preserve
role/name/session through archive. Snapshot Piper per request.

Put helper/Piper keys in `PERSISTED_KEYS` and serialize all writes together. Preserve
unknown/multiline values, abort on non-missing read errors and publish after rename. Test
unrelated save plus restart. 209 checks passed. Live generation, playback and rearm
succeeded without headset confirmation.

## Window state while targeting an editor, September 6, 2026

Use IsIconic before SW_RESTORE to preserve maximized/snapped layouts. October 1
target_not_foreground needed bounded input-thread attachment. Detach in finally before
UIA/input. Verify foreground HWND, exact runtime ID and physical modifiers before Ctrl+V.
Avoid blind nircmd and require full paste receipt before permitted Enter. Focus checks
cannot make input atomic.

Question IPC needs SelectionManager.`getWinTarget()`, including pending capture across two
editors. `clipboardWindowsTarget.test.js` exercises generated PowerShell. 72 focused checks and live
Codex focus passed. Spoken background delivery remained pending.

## Verified audit lessons — September 6, 2026

Preserve pending state through pause/readback-off with per-channel tokens.
Skip/interruption discard (`pushedReadback.test.js`). On Meeting Stop flush renderer and main before
snapshotting retractions. Serialize entire diarization merge with periodic/final saves.
Treat `success: false` as failed (`test/stores/meetingRecordingPersistence.test.js`, `meetingTranscriptPersistence.test.js`).

Restrict sensitive IPC to exact main frames and app documents, including packaged
navigation (`handsFreeIpc.test.js`, `appNavigation.test.js`). Decode streaming Unicode via StringDecoder, count
bytes for limits and token comparison and settle aborted reads without effects
(`cliBridgeRequests.test.js`).

## Maintained guidance

Reserve unfinished controls. Commit full contact bodies normally and treat repeated
selection as empty (`spokenCommands.test.js`, `spokenCommandCapture.test.js`). Keep Question failure held and
preserve specific paste error with “command switch to Codex” recovery
(`audioManagerPasteErrors.test.js`, `clipboardCodexQuestion.test.js`). Match later on-screen answer by session,
call ID and prompt including trailing newline. Two Outlook receipts showed async
acknowledgment preceded actual answer.

See [User manual](USER_MANUAL.md), [Current handoff](../CLAUDE_HANDOFF.md), [Hands-free
maintenance](../.agents/skills/openwhispr-hands-free-maintenance/SKILL.md) and [Lean skill
authoring](../.agents/skills/lean-skill-authoring/SKILL.md).

## Recording a new lesson

Update existing lessons first. Record verified symptom, cause, fix, dated
repository-relative evidence and prevention. Separate untested hypotheses below. The
optional project-lessons skill covers this workflow.

## Verified lessons — 2026-09-04

Stub `getCacheRoot()` and verify paths before model writes/deletes. Never elevate past a
cache refusal. `gemmaMtpDrafter.test.js`, `localReasoningBridgeChain.test.js` and
`modelManagerBridgeDownloadStatus.test.js` passed 17 checks.

Preserve speech before polling. Cancel only proven silent listening with correct streaming
path. Queue replies FIFO. Bind Discord lifecycle before first await, recheck after capture
and confirm contact at speech. Main owns inbox and renderer owns queue. Renew replay
attempt IDs so stale completion cannot acknowledge replay (`pushedReadback.test.js`,
`discordReadbackLifecycle.test.js`, `handsFreeSession.test.js`, `handsFreeIpc.test.js`).

Advance JSONL only through last newline. Check partial writes, truncation and historical
baselines in `codexReadbackWatcher.test.js`.

## Long-session safeguards — 2026-09-04

Bound active entries at 500 separately from 100 completed. Archive overflow locally and
prune stale conversations. Only read/skip removes durable items. No reload acknowledgment
or automatic playback (`handsFreeSession.test.js`, `readbackArchive.test.js`). Read bounded byte ranges,
retaining split UTF-8 and skipping historic tails (`incrementalJsonlReader.test.js`).

Retry false/rejected startup with cancellation generations (`alwaysListeningRestart.test.js`).
Independent duration/byte guard preserves final chunk, disconnects streams and saves parts
locally without transcription/send. Keep failed saves in memory and block restart
(`captureSafety.test.js`, `recordingRecovery.test.js`). Hardware stability unresolved.

## September 5: several VS Code windows break paste routing

Agents and editor shared a process. Enumerate windows, prefer eligible captured handle and
search others only after focus failure. Reject terminals, generic inputs and caption hints.
Avoid toggling active tabs. Pin paste and Enter to verified window. `clipboardWindowsTarget.test.js`
and live focus verified both. User confirmed Codex dictation with Agents open.

## Verified lesson — 2026-09-30

Discord Server Tag suffix and uppercase Author/Text/Key hid replies. Normalize at capture
and compare approved identity. Preserve baselines. `responseReadback.js` and
`discordReadbackWatcher.test.js` passed, then a fresh staging DM reached inbox and user heard it.

## Discord call answer detection (verified October 1, 2026)

Presence badges lack participants. Match approved handles including known Muted suffix only
inside active voice list with verified target/connection. Allow offscreen label only with
visible avatar. Reject hidden rows, extra or ambiguous participants, unknown suffixes and
Stop Ringing anywhere after trimming. Deafened peer uses message.
`windows-discord-notification.ps1` and `discordNotificationTransport.test.js` covered 13 native trees.
User heard greeting. December 13 additionally requires human pickup.

Pin UI connection token independently of badges. Verify before greeting/result, renderer
admission and through speech/answer wait. Coalesce and bound checks. On
lost/unknown/replaced call cancel speech and fall back to full message. Release hung checks
and ignore late results. Polling cannot establish remote audio.

Fresh CacheRequest batches reduced status reads from ~3.6 s to 1.50/1.12/1.12 s. Never
reuse snapshots or cache final input guards. During mic stop check lease/policy only. Once
output owns turn, verify same call then recheck recording, processing, streaming and
start/stop state. Hook harness reproduced manual capture overlap. Preserve capture and
decline speech.

## Open issues, not verified fixes

Background noise may hold readback. Preserve speech protection and mute timing. Empty
preview cannot rule out speech. See [deferred readback
issue](../CLAUDE_HANDOFF.md#deferred-issue-background-noise-holds-final-readback).

Check missing audio returns pending at both exits and allows Replay. For note recovery
retain original revision and exact snapshot token, compare/write transactionally and
distinguish primary save, journal cleanup and memory-only retention. Never authorize old
text from unknown baseline. Verify complete writes, bounded reads and enumeration. Flag
incomplete inventories and retain protected files.

## Idle release must account for admitted requests (October 2, 2026)

ONNX idle release raced startup before pending-map insertion (acc806b2). Count admitted
requests before first await. Bind idle probes to worker and generation.
`onnxWorkerClientLifecycle.test.js` verified seven schedules. Inspect ASAR and `extraResources` for
private .env, even when absent locally (`test/scripts/packagedUpdater.test.js`).

## Compare Windows handles by identity (October 2, 2026)

Pointer padding changed HWND strings and redirected editor selection. Normalize strict
nonzero hex across helpers without JS Number precision loss. Chat and Question composition
tests caught old behavior. Preserve composer, foreground, modifiers, no-retry and manual
Question no-Enter.

## Relay retry receipts must bind content (October 2-3, 2026)

Reused `client_ref` could mask conflicting retries. Match sender, destination, reference,
kind, trimmed subject/body and reply target before settling. Preserve uncertainty on
mismatch. Reconcile matching requests without resending. Six regressions caught conflicts
including receiver errors. 145 composed checks passed.

## Linux privacy checks must use the platform's actual accessibility API (October 3, 2026)

`ATSPI_STATE_PROTECTED` failed real Linux compilation. Query `ATSPI_ROLE_PASSWORD_TEXT` and
deny failed, invalid, unknown, password and terminal roles. Keep selection checks. Verify
platform headers and Linux compile/link/binary workflow separately from live field
behavior.

## Discord availability priority and confirmed message delivery (October 3, 2026)

Initialize queue ref to null and inject `createPriorityReadbackQueue`. Only genuine
transitions notify. Carry finished generation into idle to prevent stale rearm. Pushed,
priority, restart and Relay tests passed 43 synthetic checks. Prioritize verified call
while preserving deferred cancellation tokens and dictation. Await stop IPC, hold ordinary
playback and rearm for answer.

Warm MSAA before UIA (7→629 controls). Bind one composer to channel ID and configured
sender despite label drift. Never weaken sender pin. Preserve drafts and user hangup. Paste
via guarded event, wait up to one second for exact draft and renew grant. Restore clipboard
formats only on owned sequence. Require visible `receiptVerified: true` for each part in
exact channel. Never replay uncertain Enter.

October 3 Piper finished inaudibly with B1 disabled. October 4 user heard faster greeting.
Detection-to-local readiness fell 10.414→3.095 s across two calls, excluding ear timing.
Screenshot and receipt confirmed hearing-check DM only.

## Call greeting latency and PowerShell stdin timeouts (November 14, 2026)

PowerShell 5.1 startup and repeated scans cost 725–1,156 ms per read. A per-call read-only
observe process started during DM opening took ~0.76 s then 28–100 ms/read. Reset and
FindAll fresh under shared desktop lock. Poll ringing at 250 ms live or 750 ms one-shot
fallback. Return unavailable on timeout. Release after conversation, EOF, exit, 120 s idle,
2,000 requests or changed window. No input effects. Console.In.ReadLineAsync blocked 3.5 s
despite timeout. Use shared StreamReader over OpenStandardInput in helper and armed Piper.

Prepare greeting and player while ringing. Require exact play line after `confirm_answer`,
participant, token, sender/channel and playback checks. Finish active dictation first.
Match text, executable, voice, output, volume and parent or use cold path. Discard at
flow/runtime end or 90 s, independently of `stopSpeech`. Preserve monitoring. Estimated
~4–5→1 s to first sample remains unverified. `verify_sender` refused on 26-element tree in
both versions. No call or DM.

## Always-listening retries must exclude normal audio waits (October 9, 2026)

Count failed starts or unavailable state only. Speech and start/stop waits consumed
retries. Two callbacks caught this, 48 checks passed. Live silent 120 s recycle rearmed
after 900 ms. Log age before timer reset. Preserve separate 30-minute/64 MiB safety pause
and never assume unmeasurable capture silent.

## Optional cleanup warm-up must yield to real work (October 21, 2026)

Start optional cleanup asynchronously after capture ownership. Resolve settings inside
error boundary. Skip active inference or different resident model. Reserve before teardown,
recheck model/drafter/context and synchronize bridge ID to loaded path. Preserve real
startup retry on optional failure. Disarm idle through overlapping requests. Module tests
reproduced races.

## Paste helpers must settle once across error, close and timeout (October 21, 2026)

Late close after error restored clipboard unexpectedly. Share settlement across error,
close and timeout. No late restore or retry. Skip 700 ms only for selected tab. Keep
identity/modifier guards and bounded timing/reason logs without UI text. Probe native
capabilities independently of nircmd.

## Keep worker spawning from zooming the main blob (November 7, 2026)

Orbit fit shrank main body. Keep speech camera fixed relative to main and fit workers
independently. 28 checks and synthetic playback verified. November 12 replaced
instantaneous fit and slowed speaker with whole lanes and full stop.

## Helper isolation includes the camera, and control writes must leave the renderer immediately (October 21, 2026)

Native samples verified constant main camera and zero pulse through helper playback and
merge. Reset on main speech. Include panel offsets. Dispatch validated partial control
writes immediately to native user data, ordering save status by request identity. Waiting
on earlier acknowledgment loses edits on close. Test separate-process restore, damaged
files and pending edits.

## VS Code Team mix shows balanced and asks to restart OpenWhispr (November 7, 2026)

Source page outpaced installed 0.1.8 bridge. Compare `api-manifest.json` before restarting.
0.1.9 included `getTeamMix`, `listTeamMixRuns` and `saveTeamMix`. Rebuild, reinstall and
coordinate VS Code reload. Live loopback returned code preset and 58 checks passed. UI save
remained unverified.

## Spoken progress and silent activity (December 13, 2026)

Keep activity silent. Speak only fresh public Codex commentary or verified Claude text
preceding same-message tool. Filter technical content before cleanup. Use local
acknowledgment path with distinct IDs because unknown types normalize to finals. Test busy
queue and selection in `acknowledgmentReadback.test.js` and watchers.

## Claude Code activity records need both outer-type and block checks (October 21, 2026)

Require matching filename/session UUID, claude-vscode, non-sidechain, outer type, role and
public block. Accept user tool_result only for tracked session calls. Exclude
api-request-blob and private thinking. Baseline EOF and clear pending IDs on replacement,
truncation or eviction. `claudeActivity.test.js` and `claudeActivityWatcher.test.js` plus native fixture
appends covered this without hooks.

## Hosting the visualizer outside its window: sequences, webview audio and Node timeouts (October 21, 2026)

App sequences restart at zero. FeedState issues monotonic per-channel host sequences and
rejects delayed same-run snapshots. Simulated restart covered both views. VS Code 1.143
suspended WebAudio despite autoplay. Resume every context on first real click/key. Probe
Runtime.evaluate with `userGesture`: true. Preserve document on reconnect. Identical
webview.html assignment alone cannot reload.

Set `connectionsCheckingInterval` with `requestTimeout`. Default 30 s masked timeouts. Read raw
net client to observe 408 and close. Windows `renameSync` replaces existing files but can hit
EPERM on open destinations. Retry briefly before in-place fallback.

## Long-readback captions drifting behind Piper, October 23, 2026

Greedy comma matching delayed a 2.8 s start to 8 s. Align Piper zero-PCM padding when
sentence counts match. Constrain punctuation within sentences, bound fallback and treat
words as estimates. `readbackSubtitleTiming.test.js`, 189 checks and 16 muted render cases covered 96
`kHz`. Real Lessac/Ryan synthesis reduced maximum sentence error below 0.10 s. Rebuild shared
page and installed extension.

## Floating menu spacing must survive speech camera zoom (October 23, 2026)

Speech zoom shrank orbit spacing. Attach during transition only, size settled spacing from
buttons and freeze targets. `visualizerDashboardOrbit.test.js` caught overlap at distance 20. Muted
playback verified zero overlaps (`output/playwright/dashboard-orbit/native-result.json`).
Test both opening orders.

## Clarification speech and verified automatic answer focus (October 24, 2026)

`notificationOnly` blocked local speech. Admit only fresh public-root questions. Preserve
dedupe, history/helper exclusion and remote suppression. Prepare exact field while reading.
Focus only after uninterrupted playback, matching prompt hash, field/card, window, actual
foreground, conversation, target, preference generation and attempt. Saved `getWinTarget()`
cannot prove foreground.

Placeholder text can mimic draft content. Focus read-only. Append automatic paste at end,
verify changed answer before Enter and confirm exact question leaves. Keep manual fill-only
and failed eligible routes held. Mark pending/skipped immediately on pause, interruption or
preemption and recheck after focus resolves.

Stream trusted packaged PowerShell via stdin to avoid argument limits. Bootstrap with
validated IDs/hashes only. Keep prompts and answers out of logs and code.
`codexReadbackWatcher.test.js`, `pushedReadback.test.js`, `automaticQuestionFocus.test.js` and `questionPreferences.test.js`
covered fixtures. Live Alpha confirmed automatic submission. 179 focused and 5,723 full
checks passed, 265 skipped, one TODO.
