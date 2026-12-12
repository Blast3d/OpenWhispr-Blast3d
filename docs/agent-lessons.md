# OpenWhispr Agent Lessons

## Measure chat paste and Enter separately, December 11, 2026

A Windows paste timing entry includes editor discovery, composer focus, paste
and optional Enter. A failed foreground attempt can add a second focus pass.
The old chat route also started PowerShell and compiled inline C# separately
for each keyboard action. In ten paired runs with a fake desktop, the median
combined child runtime fell from 633 ms to 63 ms with a compiled companion.
This excludes real UI Automation, app processing and the host's waits.

Keep the separate checks for the exact focused field, foreground window and
physical modifiers immediately before each action. Use the guarded PowerShell
fallback only if the companion is absent before dispatch. An uncertain send
must never cause a second attempt. Validate the running app with a fresh
spoken paste before reporting an end-to-end improvement.

## Check both live visualizer views after a music setting changes, December 11, 2026

A healthy Spotify feed can still leave a docked view on the blob. Each page
loaded the controls once, kept its own edits indefinitely and suppressed the
equalizer while Dashboards was open. Send the three saved music settings on
the existing sequenced spectrum channel, including idle changes. Protect
pending edits and let later updates replace saved values. The desktop preload
and extension shim passed paired checks in `test/fixtures/spotifyPair.cjs`
using synthetic bands, including Dashboards and editor reattachment.

## Check for dictionary words before genuine speech, December 11, 2026

The raw `gpt-transcribe` response repeated the full `keywords[]` list in order,
each entry followed by a period, then included the spoken words. Those words
lowered the dictionary match below the whole-transcript rejection threshold.
Check the exact keywords sent with that request before cleanup and command
routing. Preserve the suffix and keep dictionary-only responses recoverable.
An offline replay of the saved response retained the two spoken words.
`test/helpers/audioManagerTranscriptionKeywords.test.js` covers streamed and
JSON responses. `test/helpers/dictionaryEchoFilter.test.js` covers near misses.

## Clear the native Workspace on control panel reload, December 11, 2026

The Workspace child can survive a full renderer reload into Home and cover
Mission Control. React cleanup can be skipped. On the parent’s `did-navigate`,
detach even when no view exists yet so a pending viewer connection cannot
attach later. Keep same-document navigation and tray restore intact. The
Electron workspace rendering fixture reproduced the stale view before the fix
and checks the parent pixels after both reload cases.

## Test dialog shortcuts with Hands Free running, December 11, 2026

An isolated Electron test closed the commands dialog on Escape. The same key
left it open in the running desktop visualizer. The startup log showed Escape
registered globally as the cancel hotkey. Keep a visible close button and a
voice dismissal path, and check both in the actual app before advertising a key.

## Check the Windows focus payload with zero and multiple models, December 11, 2026

Windows PowerShell serialized a missing conditional branch as `{}`. The
greeting called `.match()` on that value and failed before speech. Return an
explicit `$null` when the probe finds zero or multiple controls. Ignore any
non-string model at the JavaScript boundary and keep the verified editor and
agent. The Windows test runs the actual JSON expression for all three counts.

## Check each startup suggestion across launches, December 11, 2026

The original counter made 210 distinct trios from 18 suggestions. A test of
two consecutive launches missed the first repeated coding idea on launch six.
Test individual ideas and source URLs against the saved archive. The old
counter only proves which ideas were selected. For new batches, mark playback
complete only after the matching speech request succeeds without a skip.
See `startupIdeaArchive.test.js`, `startupResearch.test.js` and the renderer
priority test. Three isolated research calls returned nine distinct links.
These checks did not verify audible playback.

## Check both sides of spoken announcements, December 11, 2026

OpenAI replies worked while the startup greeting and “where am I” still
used Piper. The renderer omitted the provider for announcements and the main
process required a matching inbox reply. Check the real hook and IPC handler
together. Match a greeting to the one resolved at speech time and match canned
phrases exactly. Test edited text, a second playback and contact names before
extending the list. A selected provider alone does not prove which backend
produced the WAV.

## Read focus when the startup greeting is ready to play, December 3, 2026

OpenWhispr can finish loading or wait for dictation after the user has switched
apps. Resolve focus after the audio wait and retry if the HWND or focused UI
Automation element changes during the lookup. In a live Codex composer, the
nearest document had no ownership marker. Its parent exposed the extension ID
and the visible composer model selector exposed the model. Walk to the nearest
owned document and read its selected model control. A saved auto-send channel
has a separate purpose and can outlive a focus change.

The Control Panel can take focus during launch. Save the external focus before
creating it and use that observation only when OpenWhispr is itself in the
foreground. Label it as prior focus and show the project name separately.

`clipboardWindowsTarget.test.js` covers focus changes during lookup.
`useAudioRecordingCompletionPriority.test.js` switches from Code to Discord
as the greeting waits for dictation to finish. The live Windows check was
read-only and the renderer regression used a speech stub.

## `tar@8` stream extraction and `node-gyp` compatibility on Windows, December 1, 2026

- **Cue:** Upgrading `tar` from `7.x` to `8.x` to fix symlink/PAX CVEs throws `TypeError: extract needs input or file` in `.tar.bz2` JS fallbacks (`diarization.js`, `parakeet.js`, `scripts/download-sherpa-onnx.js`), or fails with `ERR_STREAM_PREMATURE_CLOSE` when piped directly from `unbzip2-stream`.
- **Cause and fix:** `tar@8` removed the legacy Writable-stream return from `tar.x({ cwd })` and stops iterating as soon as it sees the two 512-byte EOF zero blocks, which destroys `unbzip2-stream` before trailing block padding finishes. Route all `.tar.bz2` JS fallbacks through `extractTarBz2Stream(archivePath, destDir)` in `src/helpers/systemTar.js` (`PassThrough` + non-destroying async iterator + EOF-padding drain). Keep direct `"tar": "^8.0.5"` in `dependencies` (zero production CVEs in `npm audit --omit=dev`), and do **not** add a global `"tar"` override in `package.json` while dev-only `node-gyp@12.4.0` still calls stream-mode `tar.extract()` in `node_modules/node-gyp/lib/install.js:234`.
- **Evidence:** Verified on Node v24.22.1 Windows via `test/helpers/diarizationExtract.test.js` and `test/scripts/downloadSherpaOnnx.test.js` (both valid `.tar.bz2` extraction and corrupt archive rejection).

## Clear control-panel `dragContents` on interrupted gestures and reset docked emulation on renderer crash, December 1, 2026

- **Cue:** Closing or hiding VS Code mid-drag leaves pointer events misrouted into the docked Workspace child after reconnect, or a renderer crash (`render-process-gone`) leaves the replacement docked control panel at the wrong layout scale.
- **Cause and fix:** `src/helpers/controlPanelSurface.js` cleared `dragContents` only on `pointer/up` with `buttons === 0`, not in `onDetach`, the 10-second idle timer, or a failed `sendCommand` on `pointer/down`. Clear `dragContents` in `onDetach` and the idle-timer callback (leave `releaseInput()` untouched so mid-drag wheel events over another view preserve the active drag) and restore prior drag/keyboard state if `sendCommand` rejects. Also invoke `clearDockedViewport(this.window)` on `render-process-gone` so `setDockedViewport()` does not early-return on a stale `{ width, height, scale }` cache entry after Chromium replaces the crashed renderer.
- **Evidence:** Covered by regression tests in `test/helpers/controlPanelSurface.test.js` and `test/helpers/workspaceDashboards.test.js`.

## Verify the page after a resize or reconnect

A resize during navigation used to let a newer layout report success before
the earlier page load failed. In the desktop and docked views, wait for the
pending navigation and verify the document loaded. Check the shared service
identity after a restart, even if the port stayed the same. The delayed
failure and reconnect cases live in `test/helpers/workspaceDashboards.test.js`
and `test/helpers/workspaceService.test.js`.

## Check the Workspace pixels in the docked control panel

The VS Code stage can fill its editor while the captured app still has an
ultrawide desktop layout. Compare the stage, the panel document's CSS viewport
and a far-corner pixel after a splitter move. Hidden-window device emulation
needs a capture rectangle that fits the native compositor. Parent pointer
coordinates use the emulation scale, while the separately captured Workspace
child keeps its own zoom and bounds. The Electron regression exercises both
targets at 125% zoom and checks the desktop's original geometry on restore.

The sidebar and header can render even when the Workspace area is empty.
Electron paints the dashboard in a separate `WebContentsView`. Capture the
loaded child at its native bounds and route clicks using those same bounds.
On Windows, applying `backgroundThrottling = false` after the child loads
lets it paint while the desktop window is hidden. The regression in
`test/helpers/workspaceControlPanelRendering.test.js` samples both sides of
the boundary and checks typing, scrolling and overlay dismissal in Electron.

On November 30, 2026 a missed frame request made the VS Code tab erase its
last image and ask the user to start OpenWhispr. A direct check of the running
app returned 60 consecutive frames. Check the frame route separately from the
tab, then simulate a timeout between two identical frames. The tab must keep
the image visible, suspend input, and resume even if the pixels have not changed.
`test/vscode-visualizer/controlPanelTab.test.js` covers that sequence and a
sustained disconnect. The Electron webview fixture checks visibility and input.

Closing a previously visible Windows panel is a separate case. A Workspace
page first loaded or reloaded in that hidden window could hang its child
capture while OpenWhispr still answered health checks. Workspace now moves
the same view to a never-shown Electron `BaseWindow` while the desktop is
hidden or minimized and returns it when the panel reopens. Exercise a new
dashboard navigation after close, check changed child pixels and typing, and
confirm that reopening the desktop preserves the edited page. The native
close-to-tray case in `workspaceControlPanelRendering.test.js` covers this.

## Check the full activity entry after the visualizer switches to Dashboards

On November 30, 2026 the Dashboards layout hid the activity log, while the
first 24 characters that took part in the glyph flight stayed visible. Hiding
the card header and border while leaving its original log visible preserves
the full entry. In a narrow editor, check the rendered last word after the
animation and scroll to the final character of a long entry. Checking only
the DOM text misses inherited visibility. The isolated Electron check exercised
both 691- and 320-pixel layouts, and the installed VS Code extension wrapped
two complete fixture messages at 423 pixels.

## Check both places Antigravity stores a tool's display

Antigravity for VS Code 1.13 can leave the SQLite `render_info` column empty
while writing a public `Step.generic.result.step_render_info` inside the
step payload. In a read-only sample of 32 tool steps, 27 had a visible embedded
display. Read only that typed display, honor its hidden flag and test with a
hidden row and an oversized row alongside a visible one. When restoring the
card, use the tool's own timestamp and leave past final answers silent.

The dispatcher can also finish a buffered worker with zero stream events
and a progress file that still says `waiting`. Use the verified task outcome
to settle its card and return its robot. A read-only check after restarting
OpenWhispr found the completed Codex, Claude and Grok workers from the same
Antigravity-led run. Test this case with helper speech turned off as well.

## Wire Antigravity completed replies to Piper readback, not only the visualizer, November 28, 2026

- **Cue:** Antigravity finishes a turn in Desktop or VS Code and OpenWhispr plays
  no Piper readback despite hands-free response readback being on.
- **Cause and fix:** `antigravityActivityWatcher.js` only updated
  `antigravityActivity` for the visualizer, rejected Antigravity Desktop root
  conversations (`trajectory_meta.source === 1`, accepting only VS Code
  `source === 22`), and had no `antigravity-response-ready` channel registered in
  `handsFreeSession.js`, `readbackArchive.js`, `preload.js`, or
  `useAudioRecording.js`. Accept root `source` `1` and `22` (still rejecting
  `parent_references > 0` and other sources), classify `step_type === 15` as
  `"final"` only when `status === 3` (`DONE`) and `PlannerResponse` has public
  field `1` with no `tool_calls` field `7`, baseline existing finished steps on
  startup, and broadcast each newly completed final reply once on
  `antigravity-response-ready`.
- **Evidence:** live SQLite inspection of Desktop (`source = 1`) and VS Code
  (`source = 22`) conversation DBs confirmed mid-turn steps carry repeated field
  `7` while final user-facing replies finish at `status = 3` without field `7`;
  `agentActivity.test.js`, `agentActivityWatchers.test.js`,
  `handsFreeSession.test.js`, `pushedReadback.test.js`, and `npm run typecheck`
  pass. The running dev app was not restarted yet, so live Piper playback after
  restart remains user-verified.
- **Next time:** when adding a new chat target, check both visualizer activity
  and the `RESPONSE_CHANNELS` -> `preload.js` -> `useAudioRecording.js` Piper
  readback path; never assume visualizer ingestion triggers spoken readback.

## Check the foreground window on a spoken Notepad switch, November 28, 2026

The command log showed “Auto-send target set to Notepad” with no Notepad window
open. The handler had saved the executable name and returned before opening it.
Use the Windows system launcher for a closed Notepad, then verify the foreground
handle and executable using the native helper in detect-only mode. A desktop
probe opened Notepad from closed and a second switch reused the same handle.
`test/helpers/spokenTargetSwitch.test.js` also checks the failed-focus response.

## Identify composer ownership and worker transports explicitly, November 12, 2026

- **Cue:** Codex paste cannot focus an open composer, or orchestration workers
  never appear in the visualizer despite interactive provider activity working.
- **Cause and fix:** conversation document titles entered the provider matcher;
  a Codex conversation mentioning Claude was rejected. Use the nearest webview's
  exact extension ID or stable provider frame, then verify the field's role.
  Keep foreground, modifier, runtime-ID and submit checks intact. Separately,
  ephemeral Codex CLI sessions and Antigravity CLI progress do not live in the
  desktop session stores. Bridge the dispatcher's bounded public answer/progress
  artifacts into silent activity stores; preserve desktop ownership filters.
- **Evidence:** `clipboardComposerOwnership.test.js` reproduces the title failure
  in the production PowerShell selector; `orchestratorActivity.test.js` checks
  replay baselines, concurrent workers, snapshot updates and malformed writes.
  After restart, real Codex and Gemini CLI smoke replies reached the authenticated
  visualizer feed and Gemini appeared in its panel; production Codex focus-only
  verification succeeded. A new spoken dictation/paste remains unverified.
- **Next time:** trace the actual producer transport and accessible owner before
  changing timing, title matching, or private-event filters.

On November 29, a live focus check with both Antigravity apps running confirmed
that the VS Code extension exposes its “Message input” as a UI Automation
`ComboBox` inside `antigravity.agentSidePanelInputBox`. Its webview belongs to
`google.google-antigravity`. A later dictation reached this window but stopped
with `composer_not_found`. Windows' control view omitted the composer group.
In the raw view its ID was five ancestors above the input and the extension URL
was 25 ancestors up. Use the raw view for this target. The corrected selector
found one live input in a read-only check. `clipboardComposerOwnership.test.js`
covers that tree shape, foreign webviews and fields outside the composer.

## Frame worker lanes, not momentary positions, and keep a speaker's stop collision-safe, November 12, 2026

- **Cue:** worker blobs look jittery, change size as they move, twitch with the
  main voice, or one worker cannot stop without the others stopping too.
- **Cause:** the present-position fit rescaled every worker whenever any one of
  them neared a view edge, so on-screen size varied up to 2.1 times within six
  seconds with a velocity kink at each change of the limiting worker. The
  speech-following clearance moved every route at syllable rate. Per-worker
  clocks also let the shared slot rotation drift apart; same-band separation
  only held in tests that gave every worker one shared time.
- **Fix:** give each worker a latitude lane on one tilted shell, so separation
  holds for any mix of clocks and a speaker's clock can ease to zero while the
  rest fly past. Frame each visible lane's whole extent, eased when the visible
  set changes, with present positions kept only as a floor. Take lane radius
  from the resting body. Shared motion must be rigid and must pause during
  worker speech. Advance orbit clocks by frame time: `begin()` restarts a
  body's own elapsed time mid-frame and skipped a step.
- **Evidence:** `persistentWorkerOrbits.test.js`, where nine of 32 checks fail
  against the earlier sources, and an isolated muted Electron render of the
  rebuilt page with synthetic clips: mean worker speed 170 to 212 pixels per
  second (98 to 134 before), peak acceleration 449 to 642 pixels per second
  squared (1,929 to 8,657 before), and a speaker at rest through its clip.
  Whole-lane framing costs 8 to 11 percent of average on-screen size. Real
  worker speech in the running app and the headset remain unchecked.
- **Next time:** record on-screen paths before tuning curves. The orbit function
  was already smooth; the kinks came from framing. This supersedes the November
  7 guidance to fit present positions, follow live speech and slow a speaker.

## Preserve lifecycle ownership and speech caveats, November 9, 2026

- **Cause:** transcription callbacks crossed cleanup boundaries during awaited
  work, and a broad metadata regex dropped ordinary caution sentences. Narrow
  sanitizer repair also changed an older helper-summary fallback expectation.
- **Fix:** pin the current audio manager and generation, recheck ownership after
  awaits before the next side effect, and hold uncertain completion-question
  delivery for recovery. Recognize bounded metadata forms; preserve ordinary
  cautions verbatim, while an emptied caution paragraph still forces fallback.
- **Evidence:** callback cleanup, clipboard/history recovery and question-route
  regressions; `helperReadbackSummary.test.js` and
  `speechTextSanitizer.test.js`; the November 9 audit's native review reports.
- **Next time:** test unmount/disposal at each awaited boundary and run both
  sanitizer and summary tests together. Cancellation cannot undo an external
  action already started; tests must not claim it can.

## Preserve capture ownership and game scale through async lifecycle changes, October 24, 2026

- **Cue:** a Firefox capture survives logout/reopen, or the game blob jumps or
  renders with oversized glyphs after recenter/controller replacement.
- **Cause and fix:** a pending capture must roll back when post-await auth fails;
  a concurrent reopen needs a new owner so an older close cannot clear its lease.
  Count only actual opening operations. Game shaders must use the core's current
  scale, and controller calibration/held-fire must reset on recenter, visibility,
  and input-source identity changes, including disconnect/reconnect between frames.
- **Evidence:** `vrRecorderHost.test.js` and `webxrVisualizer.test.js` cover these
  failures with real HTTP and the actual runtime/Three.js fixtures. Native Firefox
  capture was read-only; its background input remains a manual acceptance check.
- **Next time:** test close/reopen and same-frame source replacement explicitly.
  A recorder that needs OpenWhispr audio must use its own process-loopback capture
  excluding only the recorder tree; the meeting instance excludes OpenWhispr.

## Render letter flights in world space and bind panel grips separately, October 24, 2026

- **Cause:** desktop overlay canvases are not stereo-visible in immersive VR;
  front-only rain coordinates also left the surrounding world empty. A grip
  added beside trigger selection could leave the other hand's slider active.
- **Fix:** use bounded world-space glyph/rain pools, semantic squeeze events
  with tracked grip poses, and cancel every pending trigger drag when grabbing.
  Derive subtitle flight timing from the existing reveal plan and paint its
  reserved character widths; text alone cannot identify a reflowed layout.
- **Evidence:** `vrPanelGrab.test.js`, `vrGlyphFlights.test.js`,
  `webxrVisualizer.test.js` and the run's isolated WebGL previews exercise these
  paths. Tests include two-hand release, lost tracking, cross-hand slider
  cancellation, unchanged speech reveal, same-text reflow and per-eye uniforms.
  Actual headset controller feel, brightness and frame time remain user checks.
- **Next time:** keep target-ray picking separate from grip-space motion and
  preserve world/local transforms through moved parents and resized targets.

## Use canonical Windows path casing for direct React tests, October 24, 2026

- **Cause:** running direct Node tests from `C:\users\jacob\openwhispr` loaded
  React and ReactDOM through differently cased module-cache paths. Requiring
  `react` through `C:/users/...` and `C:/Users/...` returned different objects
  from the same installed React 19.2.7, causing invalid-hook failures.
- **Evidence:** the hosted-provider resume-draft test failed from the lowercase
  working directory and passed from `C:\Users\jacob\openwhispr`. npm already
  normalizes the working directory to the canonical casing. The same full npm
  test run reported zero failures; a PowerShell stderr notice affected its
  wrapper exit status separately.
- **Next time:** use the canonical project root for direct Node verification.
  Check `process.cwd()` against `fs.realpathSync.native(process.cwd())` before
  rebuilding dependencies or changing component code for an invalid-hook error.

## Hand VR launch capabilities to the supported browser before pairing, October 24, 2026

- **Cause:** the public world could render without a matching private readback
  session; the host recorded `401 cookie_missing`. Earlier notes attributed the
  browser handoff to Firefox. Jacob's later correction identifies VS Code's
  embedded browser. Keep original captures/logs under their recorded labels;
  do not promote the earlier attribution into the active diagnosis.
- **Correction:** `npm.cmd run vr:edge` calls fixed `msedge.exe` directly, with a
  companion CMD launcher. The bootstrap gate checks embedding and immersive
  support before consuming a new link and
  offers an explicit Edge handoff containing the original complete URL. It checks
  a saved valid pairing before trying an already-used bootstrap again. Protocol v2
  uses explicit origin-bound token/proof headers instead of cookie transport, with
  strict host/origin checks, fixed routes and server expiry retained. Both values
  are script-readable capabilities, not independent factors or an HttpOnly boundary.
- **Evidence:** latest user correction, fixed-label server logs and real
  HTTP/generated-bootstrap fixtures. Focused checks recorded 94 passes, no failures
  and one environment skip. An isolated real Chromium run observed voice `playing`
  and 99 caption characters. Recenter/pointer were separately confirmed earlier;
  the new user Edge/headset readback path still needs confirmation.
- **Next time:** ask how the link moved between browsers before changing auth;
  distinguish public scene rendering, browser pairing and live waveform playback.
  Exercise unsupported-browser non-consumption and reopening a saved pairing.
  Close/Hide all must leave a Menu reopen handle; keep read-only activity panels
  independent and constrain project reads by canonical workspace path, exclusions,
  UTF-8 validation and byte limits rather than accepting arbitrary file paths.
  Test bootstrap exchanges only on fresh agent-owned fixture hosts, never consume
  the user's one-time launch URL during a supposedly read-only probe.

## VS Code pixelation recovery and worker camera continuity, November 7, 2026

The installed 0.1.8 page matched the built source byte for byte, and a fresh
browser running the exact webview HTML rendered sharply. The user's blocky live
tab became sharp after its window resized; the user confirmed recovery. This
does not establish a GPU, atlas, or drawing-buffer root cause. Compare deployed
bytes and live canvas dimensions before changing glyph shaders. Pointing the
application-level `openwhisprVisualizer.pagePath` at the canonical checkout's
`src/public/readback-visualizer` avoids a separately packaged page becoming stale;
rebuild, then close and reopen only the visualizer tab.

A separate worker defect was reproduced: its first visible frame fitted the
entire settled orbit, jumping the camera from 7.5 to 20.748 units. Keep the last
rendered distance and ease toward the existing fit using elapsed time, including
the last worker's return. Preserve the speech distance floor, reduced-motion
snap, and existing glyph scale. `persistentWorkerOrbits.test.js` now models the
outer speech-camera reset and checks continuity, frame-rate independence and
first-emergence clearance. Isolated browser animation is separate from real
spoken-worker acceptance.

The earlier wandering code was installed but only subtly varied a shared circle.
The user's requested close, independent 3D roaming now uses seeded angular,
vertical and radial curves. Keep same-band clearance based on the minimum radial
distance, and lift the serialized birth/return corridor above the entire vertical
range. Follow the parent's current deformation bound, expanding immediately for
speech and easing inward when it quiets; reserving maximum hypothetical spikes
made quiet workers unnecessarily distant. Camera framing must account for the
activity-column offset at the worker's depth. The final build passed 142 focused
checks, plus sampled separation and viewport diagnostics; broad roaming was
observed in an isolated four-worker browser preview. Superseded November 12,
2026: workers fly in separate lanes that clear the resting body, and framing
covers whole lanes. See the lane lesson above.

## Activity feeds and worker framing, October 28, 2026

Worker framing increased `uCameraScale` to roughly 2.57 when it moved the camera
back, enlarging additive glyphs relative to their bodies and making the cells
look brighter. Preserve the speech camera's glyph scale while fitting workers,
and reserve the activity column in the usable horizontal field of view. The
worker regressions cover character scale, column clearance, smooth independent
wandering and separation through birth/return paths.

AG's installed VS Code extension stores public replies and rendered tool blocks
in SQLite protobuf records; do not search arbitrary binary strings. Grok's
current CLI uses public ACP updates with numeric timestamps, separate thought
records and partial tool updates. Baseline existing files, bind session metadata,
project only named public fields and replace streaming display rows in place.
`agentActivity.test.js` and `agentActivityWatchers.test.js` cover these boundaries;
an isolated Electron check opened the real sources read-only and closed both
watchers. Browser preview checks used synthetic text; app activation remained a
separate restart/reload check.

## Keep worker identities and the approved code blob across renderers, October 24, 2026

- **Cause:** a single reusable helper and clip-based palette lifecycle cannot
  retain multiple workers after playback. Stable identity was also lost before
  the visualizer wire event, so renderer changes alone could not fix reuse.
- **Fix:** carry a bounded, opaque provider/worker identity through speech and
  playback; allocate a body lazily per identity, not per clip. Keep mutable
  uniforms and subtitle plucks independent while sharing immutable buffers and
  textures. End speech ownership without retracting the body. Use bounded
  orbital slots and a clear birth corridor, rather than a physics solver or
  idle-expiry timer. Calculate bounds from the actual shader deformation;
  nominal blob radii from a supplied design brief are not sufficient proof.
- **Evidence:** state/orbit tests exercise identity reuse, retained bodies,
  reduced motion, burst formation, sampled geometry at control extremes and
  separation across radial bands. Reset detaches shared attributes before
  disposing owned helper geometry, preserving the main body's GPU buffers.
- **Next time:** build the separate VR entry from the approved desktop scene
  and fingerprint its SHAPE/VERT/FRAG sources. A replacement of the blob by
  generic shapes is not visual compatibility. Keep per-eye depth targets and
  session/input fixtures separate from a real headset acceptance claim.

## Electron 42 and the Windows SQLite binding, October 24, 2026 UTC

The dependency audit required a patched Electron 42 runtime. Rebuilding the old
better-sqlite3 12.9.0 against it failed on V8's changed `External` API. Use the
tested 12.11.1 pin, whose [release fixes Windows Electron 42 builds](https://github.com/WiseLibs/better-sqlite3/releases/tag/v12.11.1).
The isolated native rebuild and required-database full suite passed. Keep
dependency trials in a separate checkout while dictation is running; rebuilding
the canonical binding for another runtime can break the active app. Validate the
new runtime and binding together before changing the maintained lockfile.
Use this as a small index of reusable project knowledge. Search the relevant
topic before repeating an investigation; check the linked code when behavior
may have changed.

## Speak the initial acknowledgment without speaking progress, October 23, 2026

- **Cue:** the user hears the final answer but misses the short acknowledgment
  that work has started; technical progress belongs in the visualizer.
- **Cause and fix:** final-only completion events cannot supply that opening.
  Gate one short sentence on a fresh human request in the existing transcript
  watchers. Native Codex messages may use `payload.phase: commentary` with no
  channel. Claude text needs a tool call from the same first assistant response
  before it qualifies, so a final-only reply is not spoken twice.
- **Evidence:** `acknowledgmentReadback.test.js`, Codex watcher tests and Claude
  watcher tests cover duplicates, later progress, machine output, helpers,
  history, truncation, provider voice identity and local-only delivery. Focused
  checks pass; live activation still requires an app restart and new request.
- **Next time:** reuse the speech queue and provider identity. Keep opening
  acknowledgments out of remote completion notifications, and preserve the
  silent activity feed as a separate path.

## Keep each provider's speech hook in its own configuration, October 23, 2026

- **Cue:** one Codex reply plays first in Claude's male voice, then in Sol's voice,
  or a completed bot caption disappears and returns with repeated speech.
- **Cause and fix:** the global `.codex/hooks.json` called the Claude Stop hook
  while OpenWhispr's Codex watcher read the same completion. The project also had
  a Cursor hook under `.codex`. Removed those two registrations with local
  backups. The Claude hook now rejects Codex turn IDs and transcript identities,
  including a custom transcript location and a missing transcript path. Claude's
  actual `Stop` and `SubagentStop` registrations stay in its own settings.
- **Evidence:** the live log for the short test reply recorded `claude-code` and
  `codex` pushes of the same 46-character reply. Hook and watcher regressions
  reproduce the duplicate route and retain exactly one Codex route for a synthetic
  heartbeat. The user subsequently reported no heartbeat readback during Cogo's
  live test. The recorder observed no separate bot playback, but the exact bot
  ingress was not independently identified; this is a user-reported listening
  result rather than proof of bot delivery.
- **Next time:** inspect both global and project hook definitions and compare
  provider/event identity before adding text-based suppression or changing voices.
  [Codex hook fields](https://learn.chatgpt.com/docs/hooks#common-input-fields)
  distinguish its turn events even when no transcript path is supplied.

## Reveal hidden Codex panes before composer discovery, October 23, 2026

- **Cue:** Codex dictation fails only when its sidebar is hidden, including after
  minimizing VS Code. Window activation can succeed while the UIA tree has no
  Codex tab or composer.
- **Cause and fix:** tab discovery cannot reveal a missing activity container.
  Recover only after a missing/unfocusable Codex composer: verify the exact
  foreground editor and physical modifiers, open its command palette, set only
  the verified palette input through `ValuePattern`, verify the exact query and
  unique `Codex: Open Codex Sidebar` command, and invoke that row. UIA exposes
  the input's active list item as focused; calling `SetFocus` on that row can
  strand the palette so Enter is ignored. Use `InvokePattern` and then obtain a
  fresh composer identity. Never make pane opening a paste receipt.
- **Evidence:** `clipboardCodexPane.test.js` executes the production PowerShell
  decisions against 23 synthetic native-boundary states. Live focus-only checks
  reproduced the hidden-pane failure and verified recovery from a hidden pane
  with VS Code minimized. Real spoken paste/send remains a separate acceptance
  check. Minimized-only restoration, exact composer/foreground/modifier guards,
  uncertain-paste no-retry and Question no-Enter behavior remain required.
- **Next time:** inspect the actual visible UIA tree and command manifest before
  relaxing composer matching. Verify accessibility writes trigger the real
  palette filter; do not infer this from an input value alone.

## Never reload a VS Code webview that needs audio, October 22, 2026

- **Cause:** the docked visualizer tab opened while OpenWhispr was down, so its calls failed and the
  extension reloaded it when the link came back. A reload is a new document: VS Code forgets the
  user's click, and the webview's WebAudio stays suspended until another click, so the globule
  ignored speech while the app's own window (autoplay allowed) kept working.
- **Evidence:** the extension log refused port 8220 from 12:16 to 22:09 UTC; the user's control
  changes at 22:09:14 failed with `not_connected` just before the 22:09 restart; after one more
  click the tab followed a test clip with captions.
- **Next time:** recover a webview in place (the extension posts `reconnected`, the shim raises
  `openwhispr-visualizer-reconnected`, the page refetches its state) and treat any failed call as a
  reason to refresh, including one that fails after the link already came back.

## Run tests from the correctly cased repository path, October 21, 2026

- **Cause:** Node keys its module cache by the exact path string. Started from
  `c:\users\jacob\openwhispr` (the casing an editor session can hand the shell), the
  suite loaded React from both `C:\Users\...` and `C:\users\...`, so components rendered
  with one copy while hooks read the other's empty dispatcher.
- **Evidence:** 35 component and hook files failed with `Cannot read properties of null
  (reading 'useState')` (or `useContext`, `useCallback`), and `assistantPanel.test.js`
  hung the whole run. One React 19.2.7 is installed. Rerun from `C:\Users\jacob\openwhispr`,
  all 36 files passed with no code change.
- **Next time:** `Set-Location "C:\Users\jacob\openwhispr"` (capital U) before `npm test`.
  Mixed path casing in a stack trace means a duplicated module, not a React bug.

## Claude subagents need SubagentStop, and the live renderer must not hot-reload, October 21, 2026

- **Cause:** Claude Code's `Stop` hook fires only for the main agent. Subagents fire
  `SubagentStop`, which was never registered, and `helperMetadata` rejected helper
  identity for any kind but `codex`, so Claude's spun-up bots were silent.
- **Evidence and fix:** `~/.claude/settings.json` held only `Stop`; the official hooks
  reference documents `SubagentStop` with `agent_id`, `agent_type`,
  `agent_transcript_path` and `last_assistant_message`, an empty `agent_type` for
  Claude Code's internal agents, and `SubagentHandback` reports on v2.1.271+. The hook
  script now handles both events and `claude-code` helpers pass the inbox and archive.
- **Next time:** register helper events per agent, not only final-turn events. Prefer the
  hook's `last_assistant_message` over transcript reads, which can lag. While the dev
  app runs, a saved `src/hooks/useAudioRecording.js` reaches the dictation window through
  Vite Fast Refresh, which re-runs that hook's effects; their cleanup calls
  `audioManager.cleanup()`. Keep live-app changes in the main process (here, speaker
  selection from the inbox reply being read) or coordinate a restart first. This hazard
  was read from source, not reproduced.

## Model fixtures must isolate the cache root, October 21, 2026

- **Cause:** mocking Electron's home does not isolate model files on Windows.
  `modelDirUtils.getCacheRoot()` prefers an inherited cache override or USERPROFILE,
  so the context-sizing test wrote its synthetic GGUF into the real model cache.
- **Evidence and fix:** the zero-tensor file matched the fixture byte for byte.
  `modelManagerContextSizing.test.js` now stubs `getCacheRoot` and asserts its
  models directory is inside the test's temporary home before any fixture writes.
  The context-sizing and local-reasoning chain tests passed 22 checks with an
  adversarial temporary cache override, which remained empty.
- **Next time:** isolate the actual filesystem boundary before running model
  tests. A size threshold alone cannot establish that a GGUF contains a usable
  model. Preserve suspicious cache bytes and verify provenance before recovery.

## Audit boundary and cancellation repairs, October 14, 2026

- **Command boundary:** the renderer owns the spoken-command settings. Main-process
  `paste-text` must require `spokenCommandOnly: true` before interpreting a control
  phrase; otherwise an ordinary transcript can silently change its destination.
  Apply noun-context checks consistently to complete, fragment and contact paths.
  A leading explicit recipient must win over ambiguous bare suffixes. Regressions:
  `ipcSpokenCommandBoundary.test.js` and `spokenCommandBoundaries.test.js`.
- **Capture ownership:** cancellation can arrive at every await, including target
  capture, provider configuration, prepared media, native device open and worklet
  initialization. Recheck the attempt after each boundary and dispose late media.
  Preparation-only cancellation must abandon an entered start without stopping an
  established recording. Silent streaming recycling must use streaming cancellation
  and retain its safety deadline until cancellation completes. Regressions:
  `captureStartCancellation.test.js` and `captureIdleRecycle.test.js`.
- **Persistence and cleanup:** acknowledge encrypted key updates only after ordered
  persistence, including clears and reset across manager instances. A missing
  keyring entry does not prove a fresh install: recover the existing backup before
  generating a key and preserve an unreadable backup. Conversion rejection must
  follow child close before deleting temporary audio on Windows. A bridge that
  fails after listen must close before main drops its reference. Regressions:
  `secretPersistence.test.js` and `auditResourceCleanup.test.js` use synthetic data
  and isolated resources, not the user's keys, microphone or active listener.
- **Validation limits:** run database tests with the installed Electron ABI and
  `REQUIRE_DB_TESTS=1`; rebuilding SQLite for plain Node can break the running app.
  Automated tests establish these code paths, not live speech or provider proof.

## Garbled commands must not become Discord contacts, October 11, 2026

- **Cue:** dictation says "<name> is not in your approved contacts" for a name
  such as "switch" or "open", or a command is refused though no Discord contact
  was meant.
- **Cause and fix:** `command` followed by any single word was treated as a
  Discord contact (`SPOKEN_CONTACT_ALIAS_PATTERN`), so a garbled "switch to
  Notepad" such as "switch totepad" or "switch tod code" became a message to a
  contact named "switch". The same match fired inside ordinary speech ("did you
  capture that last command, Claude?"). `spokenCommands.js` now reserves the app's
  own control words (`SPOKEN_RESERVED_CONTROL_WORDS`) and returns
  `unrecognizedCommand`, which `useAudioRecording.js` speaks as "I didn't catch
  that target" and discards. A trailing `command <name>` after a noun-introducing
  word ("that last command") is not a command. Real renderings from the logs were
  added to both alias tables: dex (Codex), nopad, note pad, totepad (Notepad),
  clot, claw, cl code (Claude Code). `switch totepad` is spelled out as
  `switch to totepad` because the main process splits on "to ".
- **Evidence:** over the October 11 debug logs, 11 target commands worked and 10
  were refused as unknown contacts ("switch" four times, "open", "claude", "cla",
  "cl code", "dex", "nopad"). Replaying those transcripts through the old parser
  produced the contact path; after the change they select their targets or are
  declined. Nine new tests in `spokenCommands.test.js` include a source check
  that `ipcHandlers.js` knows every alias. The full plain-Node suite, typecheck,
  lint and Prettier passed. Not a live voice test; the running app was not
  restarted.
- **Next time:** keep parser output aligned with `AUTO_SUBMIT_TARGETS` in
  `ipcHandlers.js`; a repair can emit an existing canonical target instead of
  adding a garbled alias to both tables. Tests check that the destination exists.
  Read the debug log's `textPreview` before changing a pattern, because the
  recognizer's actual words differ from what was said. On October 24, Jacob
  confirmed that `command switch tod code` means Claude Code. A parser-only
  fix passed 54 tests, but the 01:10:47 UTC live log showed cleanup rewriting
  it to `command switch to code`; the final handler preferred that over the
  raw preview and selected Codex. Pass `result.rawText` into the final handler:
  raw recognition selects the command, while cleanup can improve the body of
  a matching command. Preserve this boundary with the full transcription
  callback test, not just a parser test or a mocked successful IPC reply.
  Claude selection also lacked Codex's immediate composer-focus step; both
  now use the existing guarded provider-specific native focus routine. All
  126 focused checks, typecheck and renderer build passed. A native probe
  selected the real Claude Code tab and confirmed `Message input` keyboard
  focus without sending. After the normal `npm.cmd run dev` restart, the real
  01:20:48 UTC spoken test reproduced the same raw/cleanup disagreement but
  selected Claude Code and confirmed composer focus. The following status
  command reported `vscode-claude-code`; a second spoken switch also passed.
  Playback preparation is not independent evidence of headset audibility.
  Partial words such as "cla", broader fuzzy matching and recognizer word
  boosting remain separate issues.

## Paste target lookups must not race a clock, October 11, 2026

- **Cue:** dictation fails with "The selected chat editor is unavailable" while
  that editor is open, or a plain target such as Notepad is skipped and the text
  lands in whatever window had focus. Both happen only when dictation starts
  outside the target.
- **Cause and fix:** `_findWindowsTargetWindowsByExe` started PowerShell for
  every paste, read the path of every running process and was killed after one
  second. With about 470 processes it needed about 1.17 seconds, so it returned
  no windows every time and the paste fell back to the captured foreground
  window. An empty answer also means "that app is not running", so nothing told
  the two apart and nothing was logged. The fast-paste helper now answers
  `--find-windows` and `--window-info` (capability `window-lookup-v1`) in about
  12 ms. Without that capability the PowerShell fallback asks for the target
  processes by name, about 300 ms, inside a five-second budget. A lookup that
  fails or times out is logged as `Windows target lookup failed`.
- **Evidence:** the October 11 evening debug log shows the target set to Claude
  Code at 19:33:02 local and two `Paste failed` entries after it; successful
  pastes in that session took 2.1 to 2.8 seconds. Replaying the old script with
  the app's own spawn arguments took 1,159 to 1,193 ms and was killed in five of
  five runs under the old limit. `test/helpers/clipboardWindowsLookup.test.js`
  failed nine tests before the change and passes twelve, including the built
  helper compared with the real PowerShell fallback. A read-only run of the real
  routing decision with the Claude Code target and no captured editor window
  found the editor in 42 ms natively and 341 ms through PowerShell. This is not
  a live voice test; the running app was not restarted.
- **Next time:** time a helper script with the app's own spawn arguments before
  trusting its timeout, and search the debug log for
  `Windows target lookup failed`. Prebuilt helpers come from upstream and lack
  `window-lookup-v1`; `scripts/build-windows-fast-paste.js` compiles locally to
  add it and finds Visual Studio through `vswhere` when `cl` is not on PATH.

## Filesystem watcher fixture teardown, October 9, 2026

- **Cue:** the full Electron-as-Node suite stalls in the Cursor filesystem
  watcher test while the same three tests pass under Node.
- **Cause and fix:** the fixture registered recursive temporary-directory removal
  before closing its watcher. Under Electron 41 on Windows that order reproduced
  a failed test followed by a busy hang. Keep cleanup in one callback: stop the
  watcher first, then remove its synthetic directory. Use an optional watcher
  reference so early setup failure still cleans up safely.
- **Evidence:** `test/helpers/cursorReadbackWatcher.test.js`; the original
  isolated Electron probe timed out, a detached cleanup-order copy passed, and the
  final test file passed all three tests under Electron-as-Node. This is fixture
  lifecycle evidence, not a change or live test of the application's watcher.
- **Next time:** inspect watcher and directory teardown order before assuming a
  stuck Electron test spawned a GUI or rebuilding SQLite for a different ABI.
  Run required database tests with the installed Electron ABI rather than
  replacing the native module while the voice app is in use.

The ZIP fallback fixtures had a separate teardown race: their archive input
streams were still open when synchronous recursive removal ran immediately after
extraction completion or rejection. `test/helpers/extractArchive.test.js` now
awaits bounded asynchronous temporary-directory removal. The original Electron
fixtures reproduced two cleanup failures; a detached cleanup-only change and the
final test file passed all five tests. Extraction assertions and product archive
code are unchanged. Prefer awaited cleanup while stream close callbacks can
still be pending, and keep any retries bounded to the synthetic fixture directory.

## Launch checkout dependency drift, October 3, 2026

- **Cue:** OpenWhispr is closed or its renderer cannot load after source integration;
  Vite reports an unresolved `remark-gfm` import in `MarkdownRenderer.tsx`.
- **Cause and fix:** the canonical checkout's installed dependencies did not match
  its current manifests: `remark-gfm` and `emojibase-data` were missing, with older
  Tiptap and Electron versions. `npm.cmd install --no-audit --no-fund` synchronized
  the installation without changing either manifest. Check required runtime
  binaries separately when npm reports skipped lifecycle scripts; the existing
  Electron and FFmpeg installers completed successfully during this recovery.
- **Evidence:** `npm.cmd ls --depth=0` and `npm.cmd run build:renderer` passed after
  repair, the authenticated local `/v1/health` returned `ok: true`,
  and the normal development launch logged `Microphone capture prepared` and
  `Recording started with microphone`. These establish startup/capture recovery;
  spoken-command recognition and physical readback still require a real voice test.
- **Next time:** validate dependencies and the renderer in the actual launch
  checkout after integrating source. Passing checks in a separate checkout does
  not synchronize the canonical installation. Verify the renderer is available
  before launching development Electron, and preserve the existing audio profile.

## Cross-platform Windows fixtures, October 3, 2026

Ubuntu CI exposed two tests that assumed Windows: Discord contact selection and
the Piper-unavailable response. Production correctly refused the unsupported
platform before those Windows results. Scope the Windows fixture explicitly and
restore the platform descriptor after each test. Retain its full DM/duplicate and
Piper/no-SAPI assertions, then separately assert Linux/macOS refusal with no
process, contact or paste effects. The old tests reproduce both CI failures under
Linux platform simulation; all fourteen affected tests pass under Windows and
Linux simulation after repair. Simulation is not a full Linux runner result.

## Recovery, durable receipts and test effects, October 3, 2026

- **Cue:** safety-stopped speech disappears while a completion is awaiting a reply.
  Handle forced-stop history/clipboard recovery before availability interception.
  `test/helpers/useAudioRecordingForceStop.test.js` exercises the actual hook
  with Busy and unclear utterances; neither triggers a notification effect.
- **Cue:** a Relay reply returns after restart or the unread badge drops twice.
  Archive before consuming pending state, dedupe durable source IDs, and write
  an acknowledgment receipt before unlinking archive copies. Count the logical
  acknowledgment once even if Windows refuses cleanup. Recovery fault injection
  in `relayRecoveryBoundary.test.js` and `readbackArchive.test.js` verifies these
  boundaries; it does not prove power-loss durability or live Relay delivery.
- **Cue:** test runs open real browser tabs on Windows. An Electron shell mock
  does not intercept `externalUrlOpener` launching Explorer. Mock the actual
  effect boundary and assert the URL request. `oauthLoopbackFlow.test.js` now
  refuses process-launching helper imports. Next time audit callers after an
  effect implementation changes, before running the suite on an active desktop.
- **Cue:** formatting breaks source-backed callback tests. Extract named callback
  AST ranges (`test/helpers/harness/functionSource.js`) rather than dependency
  array whitespace. Keep all behavioral assertions; never make a missing seam
  silently skip its checks.

## Packaged files and external executables, October 3, 2026

Explicit builder file lists must include local startup dependencies such as
`src/forkUpdatePolicy.js`; `test/scripts/packagedUpdater.test.js` loads the
builder-selected files in an isolated process. External PowerShell cannot read
inside `app.asar`, so its notification script must be unpacked and addressed by
its actual filesystem path. Verify the assembled archive and unpacked helper,
not only source-mode tests. Keep upstream update replacement disabled.

## Authorize notifications at the effect boundary, October 3, 2026

An admission-time Away/contact check becomes stale while queued or navigating.
The controller now supplies synchronous current authority to each transport stage;
the PowerShell helper asks for short-lived operation/stage-bound grants before
effects. Recheck foreground, modifiers and exact draft immediately before Enter,
after expensive UI enumeration. Distinguish literal permission denial from grant
timeout and protocol failure; hold uncertain sends without automatic retries.
Do not retain the clipboard serializer during the call's ring delay. Evidence:
`test/helpers/notificationAuthorityIntegration.test.js` composes real controller,
transport, queue and extracted production PowerShell functions with synthetic
effects. These tests do not make OS input atomic or prove live Discord behavior.

## Reconcile Relay effects by durable correlation, October 2, 2026

- **Cause:** a mailbox append can succeed while its helper receipt is lost. Dropping
  pending request/answer references then loses the eventual reply. A failed initial
  intent save also left an in-memory record that a retry could mistake for durable.
- **Fix:** persist intent transactionally before effects; classify only proven
  pre-spawn failure as not sent. Preserve uncertain references, reconcile canonical
  `client_ref` records without resending, and retain newer questions when settling
  an answer to an older question. Explicit target switches disarm questions without
  deleting them.
- **Integration:** preserve Relay recovery metadata through inbox/archive loading;
  admit Relay to the shared notification observer and suppress renderer speech on
  `remoteDelivery`. Explicit Replay uses its separate channel.
- **Evidence:** 21 Relay helper tests, seven actual target/IPC/broadcast/inbox/archive/
  notification/renderer composition tests, and the real Relay target-switch IPC
  regression pass in the isolated reconciliation candidate. No live voice, cloud
  Relay check-in, Discord delivery, or candidate activation is established by them.
- **Next time:** inject append-then-lost-receipt and save-before-effect failures;
  test metadata through the entire response path and a newer-question race.

## Preserve recovery metadata through response normalization, October 1, 2026 UTC

- **Cue:** a reply recovered after restart unexpectedly enters automatic speech.
- **Cause and fix:** the Orchestrator target and IPC emitter supplied
  `recovered=true`, but `windowBroadcast` replaced their payload with a new
  `HandsFreeSession` item that dropped it. Preserve the boolean in that item and
  in `ReadbackArchive` parsing. The renderer's existing automatic-readback guard
  then works; explicit replay continues through its separate dispatch path.
- **Evidence:** `test/helpers/orchestratorReadbackRecovery.test.js` reproduced
  the pre-fix loss and now passes seven checks using actual target, IPC,
  broadcast, inbox/archive and renderer callbacks. The related 62-test suite
  passed. Gateway, windows and speech boundaries were synthetic; no live
  playback or restart was performed.
- **Next time:** test event metadata through the full caller/normalizer/consumer
  chain, including durable loading and explicit replay. Separate module tests
  can pass while a connecting layer silently removes safety metadata.

## Orukeet preview succeeds but final transcription is empty, September 30, 2026

- **Cue:** the local backend says `No audio detected` despite an audible waveform
  and recognizable preview. Check the actual selected model; the generic
  Parakeet backend label also covers Orukeet.
- **Evidence and bounded change:** the same recorded Cobalt waveform became
  empty when six or more seconds of leading silence were added. In staging,
  `src/helpers/parakeetServer.js` now trims long near-silent starts only for
  offline `orukeet-v0.1.0`, keeping 500ms before the first audible frame and
  preserving internal pauses and trailing audio. Five regression cases in
  `test/helpers/parakeetServer.test.js` cover preservation and model isolation;
  114 focused checks and seven local recorded-audio replays passed.
- **Limit:** the first subsequent live phone attempt still returned empty text;
  the next transcribed and pasted Cobalt into the Codex Question field, confirmed
  by the user. Intermittent transcription failure remains unresolved, and the
  upstream integration gate remains open. A replay pass is not live reliability.
- **Next time:** compare the exact preview and final waveform, duration, model
  and decode result before blaming microphone routing. Repeating identical
  input cannot reliably recover deterministic empty decodes. The current
  `No audio detected` branch does not save failed audio, so arrange a bounded
  local diagnostic capture before another controlled failure. Never use an
  incomplete preview as a final transcript or silently enable cloud fallback.

## Cursor editor routing and first reply, September 29, 2026

- **Cue:** selecting Cursor launched its separate Agents window; the voice
  draft stayed on the clipboard. After an editor pane was opened manually,
  the draft landed correctly but the first completed reply was silent.
- **Cause and fix:** the safe composer adapter needs Cursor's editor pane,
  whose input exposes `aislash-editor-input` through Windows accessibility.
  Launch Cursor with `--classic`, open the editor's Agent pane only after
  verifying the editor window, and keep paste blocked until that exact input
  takes focus. The JSONL watcher previously treated an existing session's
  first append as historical content; prime old sessions at startup and read
  new session files from their beginning. Ignore subagent transcript endings.
- **Evidence:** the live first paste failed closed, then a manually opened
  OpenWhispr editor accepted the voice draft. The Cursor transcript held a
  successful final turn, but the staging inbox had no Cursor item. Focused
  routing, reader, and actual Windows filesystem watcher tests pass; the
  corrected readback still needs a fresh spoken Cursor turn after restart.
- **Next time:** test both a closed app and an already open Agents window,
  then verify a fresh completed reply enters the correct inbox conversation
  and is heard. A successful paste alone does not prove response readback.

## Silent capture versus optional cloud configuration, September 12, 2026

- **Cue:** missed hands-free dictation with `stt-config fetch error` and repeated
  `Always-listening re-arming dictation` messages in a local/BYOK build.
- **Cause and fix:** startup probes optional managed-cloud configuration even
  for local recording. A missing endpoint used to throw and log an error on
  every re-arm. `cloudConfigRequest.js` now returns `success: false` with
  `code: NO_API` without an error stack; configured request failures still log.
  This does not repair absent microphone input. Re-arming after the idle timeout
  is a capture cycle, not evidence that Electron restarted.
- **Evidence:** focused `cloudConfigRequest.test.js` and `sttConfigPolicy.test.js`
  checks cover unavailable cloud configuration, real failures, and nonblocking
  local startup. During diagnosis, locally decoded incident recordings had zero
  PCM peak/RMS, while later local-model transcriptions contained nonzero audio
  and completed. The user then confirmed the microphone had been muted. No app
  restart or live voice fix is claimed.
- **Next time:** correlate process start time, timestamped logs, history status,
  and decoded audio amplitude before attributing a missed send to a nearby
  error. A live, unmuted browser track or incoming audio chunks do not prove
  speech reached the app. Read active Windows logs with shared read/write
  access; a cached zero-byte directory listing can be misleading.

## Forced-stop recovery and panel-audit verification, September 10, 2026

- **Cue:** a push-to-talk capture hits its safety ceiling while the trigger keys
  are still held, or a reviewer claims a safeguard is missing in a supplied
  excerpt.
- **Cause and fix:** any paste/route/assistant/selection action after a forced
  stop injects into held keys, so the renderer arms `forceStoppedRef` only for
  reasons `timeout`/`reset`, recovers to history plus clipboard before any side
  effect, and clears the flag only on an admitted new capture. The explicit
  `force-stop-dictation` IPC keeps reason `manual` and must not arm recovery —
  a reviewer's "Mac never arms recovery" claim was refuted by reading the
  immediate caller (`windowManager` safety timeout passes `"timeout"`).
- **Evidence:** `src/hooks/useAudioRecording.js`,
  `test/helpers/handsFreeForceStopRecovery.test.js`, `windowManager.js`
  compound-push safety timeout; September 10 panel run, 306/306 focused tests.
- **Next time:** check the immediate caller and receiver before accepting a
  missing-safeguard finding; an omitted source range is unknown, not absent.

## vm-extracted closure tests need every free identifier, September 10, 2026

- **Cue:** a test that extracts a closure from source with string anchors and
  runs it via `vm.runInNewContext` fails with `ReferenceError` on an
  identifier unrelated to the tested behavior.
- **Cause and fix:** a fresh vm context has JS builtins but no Node/browser
  globals (`performance`, timers, `navigator`) and none of the component's
  outer-scope refs; every free identifier the extracted body touches must be
  mocked. Scan the extracted region for host globals before running, and keep
  the mock context in one builder so later paths reuse it.
- **Evidence:** `test/helpers/handsFreeForceStopRecovery.test.js` needed
  `demoKindRef` and `performance` added to its completion harness; failures
  surfaced only on the non-forced delivery path.
- **Next time:** treat anchor-based extraction as fragile by design — verify
  the anchors still match after each hook edit, and run the extraction tests
  in the same change that edits the hook.

## Long answers and helper-agent readback, September 10, 2026

- **Cue:** a long answer ends early, listening resumes, or a helper summary is
  spoken before the main answer. Inspect text length at preparation and speech
  boundaries before diagnosing a microphone restart or timeout.
- **Cause and fix:** response preparation and the speech engine independently
  clipped at 2,500 characters. Preserve ordinary answers up to the existing
  12,000-character inbox/archive bound, announce any remainder beyond it, and
  play bounded chunks sequentially as one cancellable queue entry. The Piper
  deadline now uses generated WAV duration after a separate synthesis deadline.
  Internal memory citations are stripped only as standalone metadata blocks.
- **Helper identity:** a Codex helper rollout contains its own first header,
  followed by copied parent headers. Filter positive subagent identity using
  that first physical header; later metadata must not replace it. Header reads
  must handle partial writes and larger headers without replaying historical
  completions or exceeding the per-poll byte budget.
- **Evidence:** incident logs recorded helper/main readbacks of 2,302/2,502
  characters at 23:52:38/23:53:39 UTC, followed by normal readback-complete re-arm.
  The matching session completions were 2,658/4,960 raw characters. Regression
  coverage is in `responseReadbackText.test.js`, `speechTextSanitizer.test.js`,
  `speechFeedbackPlayback.test.js`, `codexReadbackWatcher.test.js`, and
  `incrementalJsonlReader.test.js` under `test/helpers/`. The combined affected
  suite passed 158 checks; this includes synthetic WAV parsing in PowerShell,
  not real Piper/headset playback. Typecheck passed. The user-approved September
  10 18:55 MDT restart loaded the changes; the new watcher, authenticated local
  bridge health, and microphone capture were verified. Live long-answer listening
  remains unverified.
- **Next time:** test an answer past the old length limit with a sentinel ending,
  cancellation between chunks, and a helper completion followed by the root
  completion. Verify source identity independently of the copied conversation.

### Optional helper summaries

- A helper's copied parent history receives fresh outer event timestamps. Use
  the immutable first header plus original `started_at`/`completed_at` task
  times and the actual turn ID; outer timestamps alone do not prove ownership.
  Ambiguous creation-second completions stay silent. Test history appended
  after the watcher first sees a partially written fork.
- Keep helper role/name/session identity through the inbox and saved archive.
  Losing it during replay would select the lead voice. Snapshot Piper settings
  per speech request; never switch the process-wide voice between speakers.
- A new voice toggle must survive generic environment saves too. The environment
  manager rebuilds its file from `PERSISTED_KEYS`; include helper/Piper keys and
  test an unrelated preference save followed by restart. Direct helper setting
  writes must use that manager's shared queue as well, or an older generic rename
  can restore the previous value after the toggle reports success. Preserve
  unknown/multiline assignments, publish the live value after rename, and abort
  on environment read errors other than a missing file.
- Evidence: 209 combined affected checks, typecheck, and renderer build passed.
  After the September 10 19:15 MDT activation, one real helper summary reached
  Piper audio generation/playback and microphone re-arm without a speech error.
  This verifies the running process path, not what the user heard in the headset.

## Window state while targeting an editor, September 6, 2026

October 1, 2026 follow-up: a live paste popup was traced to
`_focusWindowsVsCodeChatComposer` returning `target_not_foreground`, while editor
enumeration and target identity succeeded. The old preserved fork used the same
bare `SetForegroundWindow` call; an upstream removal of autofocus was not proven.
The chat helper now uses bounded foreground input-thread attachment, following
the existing native fast-paste helper, and detaches in `finally` before UIA or
input. Minimized-only restoration remains. The subsequent chat paste bypasses
blind nircmd input and checks the exact composer runtime ID, foreground HWND and
physical modifiers immediately before Ctrl+V; only a complete paste receipt
allows Enter. Global keyboard input still cannot make focus checks atomic.

The Question IPC also still called removed `getWinTargetHwnd()` after
SelectionManager changed to `getWinTarget()`. Tests now compose the actual
SelectionManager with the question route, including pending capture and two
editor windows, instead of mocking the obsolete method. Next time, inspect the
inner focus error and actual selection interface before changing STT or cleanup.
Evidence: 72 focused clipboard tests passed, including generated PowerShell
against synthetic desktop state; a live focus-only probe reached Codex. The
staging app was gracefully restarted. Full spoken background-to-chat delivery
was still pending when this note was written.

When a voice send shrinks a maximized or snapped VS Code window, inspect the focus
helper before changing window-manager settings. `SW_RESTORE` changes those layouts
to normal size too. `clipboard.js` now checks `IsIconic` before restoring, then uses
the existing foreground/composer checks. The actual PowerShell activation block
was exercised with synthetic Win32 states in `clipboardWindowsTarget.test.js`:
maximized/snapped states failed before the fix and passed after; minimized targets
still restore and every state still receives foreground activation. Preserve this
guard in future focus paths. This is regression evidence, not a live voice test.

## Verified audit lessons — September 6, 2026

- **Soft pause is not an acknowledgment.** Sharing one cancellation generation
  made paused/readback-off replies report `skipped`, which could delete saved
  unread copies. Per-channel cancellation tokens preserve these attempts as
  pending for Replay; explicit Skip/interruption still discard. Evidence:
  `test/helpers/pushedReadback.test.js` reproduces all three old failures and
  checks the archive boundary. Preserve the disposition across asynchronous
  completion and rapid off/on changes.
- **Meeting Stop has two flush boundaries.** Keep session-scoped chunk/segment
  acceptance until renderer worklets and main transcription finish flushing.
  Persist a refreshed final snapshot, including retractions, and serialize late
  diarization read/merge/write with periodic/final saves. Reading first and only
  queuing the write permits stale text to overwrite a new tail. Evidence:
  `test/stores/meetingRecordingPersistence.test.js` and
  `test/helpers/meetingTranscriptPersistence.test.js`, including independent
  adversarial review. A resolved `updateNote` with `success: false` is not saved.
- **App-frame identity and navigation must work together.** Limit sensitive
  hands-free IPC to intended main frames and keep those frames on the exact app
  document. Prefix URL checks and unrestricted `file://` acceptance are unsafe;
  packaged builds also have no development URL. Evidence:
  `test/helpers/handsFreeIpc.test.js` and `test/helpers/appNavigation.test.js`.
- **Decode streamed text across byte boundaries.** Per-chunk `Buffer.toString()`
  corrupted local API Unicode, and string length did not enforce a byte limit.
  `StringDecoder`, byte counting, and byte-length token comparison fix the
  reproduced cases in `test/helpers/cliBridgeRequests.test.js`. Abort handlers
  must settle pending body reads without executing their mutations.

These are source/fixture/browser findings, not live voice or meeting sign-off.

## Maintained guidance

- **Streaming contact text is not a complete message.** A preview containing
  `command switch to` previously became a message to a contact named "switch";
  contact bodies also stopped capture after their first word. Reserve unfinished
  control prefixes, wait for the normal commit through contact bodies, and treat
  repeated selection-only commands as an empty body. Evidence:
  `spokenCommands.test.js` and `spokenCommandCapture.test.js` exercise the actual
  preview/final callbacks, including the reported repeated-contact transcript.
- **Held question routes need actionable paste errors.** A failed question-field
  selection deliberately blocks ordinary paste. An unconditional accessibility
  diagnosis in `AudioManager.safePaste` obscured the route's real recovery
  instructions. Preserve the specific error, log the failure reason, and direct
  the user to `command switch to Codex` when returning to chat. Evidence:
  `audioManagerPasteErrors.test.js` and `clipboardCodexQuestion.test.js`.
- **An on-screen answer ends its automatic question route.** A failed question
  probe kept blocking dictation after the user answered in the Codex UI. The
  async tool receipt arrives before the answer. Match the later user answer
  event to the owning session, call ID and prompt, including the client's
  trailing newline. Preserve the hold while the question is pending. The two
  recorded Outlook question replies exercise this distinction.

- [User manual](USER_MANUAL.md): operating instructions and Home/Away/Discord
  setup; use it before treating intended behavior as a new bug.
- [Current handoff](../CLAUDE_HANDOFF.md): working-tree status, validation limits,
  and safe next checks for both Codex and Claude Code.

- [Hands-free maintenance](../.agents/skills/openwhispr-hands-free-maintenance/SKILL.md):
  missed command keywords, paste versus send, readback interruption, target
  routing, and measurement of local speech timing. Its known-issue section
  distinguishes an open recognition problem from verified operating guidance.
- [Lean skill authoring](../.agents/skills/lean-skill-authoring/SKILL.md):
  capture a useful failure pattern without accumulating broad rules; keep
  Codex and Claude skill copies synchronized.

## Recording a new lesson

Add an entry only for verified knowledge not already covered by the guidance
above. Include the symptom, established cause and fix, repository-relative
evidence, date checked, and the next-time diagnostic or prevention step.
Update an existing entry when the behavior changes. Keep untested hypotheses
in a separate, clearly labeled open-issue section, outside the verified lessons.

The portable `project-lessons` skill describes this workflow for both agents.
This document and the project skill instructions remain usable without a
global skill installation.

## Verified lessons — 2026-09-04

- **Model tests must isolate the cache boundary, not only Electron home.**
  On Windows, `modelDirUtils.getCacheRoot()` honors `USERPROFILE` or an explicit
  cache override before the mocked Electron home. Model fixtures consequently
  attempted writes to real installed weights; sandbox protection blocked them.
  The Gemma drafter, local reasoning chain, and model download-status tests now
  stub `getCacheRoot` and assert the model directory before initialization.
  Evidence: all 17 tests in `test/helpers/gemmaMtpDrafter.test.js`,
  `localReasoningBridgeChain.test.js`, and `modelManagerBridgeDownloadStatus.test.js`
  pass. Next time, validate the resolved path before any fixture write/delete;
  do not bypass a model-cache permission failure by elevating the test runner.

- **Pending readback needs its own ordered, cancellable lifecycle.**
  `isRecording` includes both silent listening and real speech. Incoming replies
  must preserve an utterance, including speech detected before the auto-stop
  poll. Only proven-silent always-listening may be cancelled; streaming uses
  streaming cancellation. New replies enqueue without invalidating earlier
  ones. A Discord watcher must own its lifecycle token before its first await
  and recheck it after capture. Evidence: `test/helpers/pushedReadback.test.js`
  and `test/helpers/discordReadbackLifecycle.test.js` cover active speech,
  startup, FIFO delivery, interruption, errors, and stop/start races. Next time,
  test delayed capture and overlapping replies, not just author filtering.

- **JSONL notification does not mean a whole event was written.**
  Codex readback previously advanced past incomplete JSON and lost the reply.
  Advance the offset only through the last newline so the tail can be reread;
  keep historical first-observation baselines intact. Evidence:
  `test/helpers/codexReadbackWatcher.test.js` covers split writes, independent
  files, malformed lines, truncation, and no historical replay. Next time,
  include partial-write tests for file watchers.

- **Inbox controls cross renderer boundaries and need attempt identities.**
  The control panel and dictation renderer do not share React refs. Main owns
  session inbox state; the dictation renderer retains the microphone-aware FIFO.
  A replay has a new attempt number so completion of an earlier skipped attempt
  cannot mark the replay as read. Check the current contact again before speaking,
  not only when its message arrives. Evidence: `handsFreeSession.test.js`,
  `handsFreeIpc.test.js`, and `pushedReadback.test.js`. Next time, test selection
  changes and permission revocation while messages are waiting or playing.

These checks use synthetic audio/IPC/filesystem boundaries; they do not replace
a live microphone, Piper, and approved-contact Discord test after restart.

## Long-session safeguards — 2026-09-04

- **Cap active inbox state independently of completed history.** A 100-entry
  completed-history limit did not bound pending replies or conversation metadata.
  `handsFreeSession` now holds 500 active entries, saves overflow locally, and prunes
  unused conversation records. Durable replies are only removed when read/skipped;
  loading and renderer reload must not acknowledge or auto-speak them. Evidence:
  `handsFreeSession.test.js`, `readbackArchive.test.js`, `handsFreeIpc.test.js`.
- **Read JSONL by byte range, not whole-file string slices.** Offsets alone did not
  reduce allocations when the watcher still called `readFileSync` for the entire
  growing transcript. The shared bounded reader retains split UTF-8 bytes until
  a newline, skips historical tails, and limits per-poll work/file state. Evidence:
  `incrementalJsonlReader.test.js`, both readback watcher tests. Next time, test
  actual bytes read, not only final emitted text.
- **Auto-start must handle false/rejected starts as well as busy snapshots.**
  The re-arm callback previously awaited a start without checking its result.
  Retries now cover that boundary and use cancellation generations. Evidence:
  `alwaysListeningRestart.test.js`. The original transient device/policy condition
  on the user's startup remains unconfirmed; the missing retry is reproduced.
- **A runaway-recording guard must not use the normal stop/send path.** Background
  noise can continuously satisfy speech detection and defeat idle recycling.
  The independent duration/byte guard replaces recorder finalization, preserves
  the final audio chunk, disconnects streaming, and saves local recovery parts.
  Failed recovery remains in memory and blocks restart instead of losing audio.
  Evidence: `captureSafety.test.js`, `recordingRecovery.test.js`. Next time, assert
  no transcription/send, final-chunk retention, disk failure, and no automatic rearm.

These are application safeguards, not a diagnosis or fix for Windows blue screens.
Long-duration live recording and hardware stability remain separate checks.

## September 5: several VS Code windows break paste routing

- **Cue:** opening the separate Agents window causes Codex/Claude paste failures.
- **Cause and fix:** `Process.MainWindowHandle` exposes one window per process,
  and the configured-target resolver ignored the captured recording window.
  Enumerate top-level windows, retain the eligible captured handle, and search
  other editor windows only after the selected composer cannot be focused.
  Reject terminal/editor inputs explicitly; a provider word in a workspace title
  is not composer evidence. Keep both paste and Enter on the verified window.
  Do not click an already active provider tab: activity-bar clicks toggle panes.
- **Evidence:** `src/helpers/clipboard.js` and
  `test/helpers/clipboardWindowsTarget.test.js`; on September 5, live focus-only
  checks found editor and Agents windows sharing a process, rejected the generic
  Agents input, and focused the actual Codex and Claude composers. Automated
  routing tests passed. After the approved September 5 restart, the user confirmed
  dictated text reached Codex with the problematic idle agent window open.
  Claude remains focus-tested only.
- **Next time:** inspect actual window handles and input classes before changing
  timing or disabling composer checks. Keep window captions outside the matcher
  context and distinguish a successful focus probe from a real paste.

## Verified lesson — 2026-09-30

- **Cue:** a reply is visible in an approved Discord DM, but the readback inbox
  stays empty. **Cause and fix:** Discord's accessibility author label can append
  `Server Tag` metadata, so strip that suffix before comparing with the approved
  contact name. The PowerShell capture also produced `Author`/`Text`/`Key`
  fields while the JavaScript watcher read lowercase names; normalize the
  capture object at that boundary. **Evidence:**
  `src/helpers/responseReadback.js` and
  `test/helpers/discordReadbackWatcher.test.js` (3 focused checks passed).
  A direct post-fix capture returned approved messages with valid keys; after
  the staging restart, one fresh reply reached the Discord inbox, was marked
  read, and the user heard it. **Next time:** inspect the live UIA author label
  and serialized message keys before changing poll timing. Keep historical
  messages baselined and require a new reply for live readback proof.

## Discord call answer detection (verified October 1, 2026)

An answered call remained unknown because `In a call (...)` accessibility groups
were presence badges without participant children. The actual voice list exposes
account handles, including a `, Muted` suffix, and can mark its focus label
offscreen while the containing participant row/avatar are visible. Match only
approved identity forms inside the current voice list, validate the active voice
target and connection, and allow an offscreen label only with its visible avatar.
Keep hidden rows, ambiguous/extra participants and unknown suffixes unverified.
Do not bind a call token to a changing presence badge. Evidence:
`src/helpers/windows-discord-notification.ps1`,
`test/helpers/discordNotificationTransport.test.js`
(thirteen actual-PowerShell desktop-tree cases), 42 focused tests passing, a live
`answered` receipt followed by greeting playback/mic re-arm, and user confirmation
of hearing the greeting. Full-result readback and DM delivery are separate gates.
Next time, capture the live accessibility hierarchy and exact participant label
before changing polling or treating local `Voice Connected` as remote-answer proof.

Follow-up source regression: a single `answered` observation previously ended
all connection checks. Queued greetings and result playback could outlive that
observation. The controller now pins the connection token, confirms before
greeting/result, checks renderer admission, and monitors through speech and the
availability wait. A coalesced, bounded call guard cancels its speech and falls
back to the full message on unknown/lost/replaced calls; teardown releases hung
checks and late observations cannot revive them. Visible `Stop Ringing` outside
the participant list and whitespace around ringing labels also suppress an
answer, and a deafened approved peer takes the message route. Tests exercise the
actual native detector, controller and renderer IPC. The original live test had
no answer timestamp, so premature playback remains unproven; a new bounded call
timeline supports the next explicitly approved listening/timing test. The UI
runtime token is not a Discord server-issued call ID, and polling cannot prove
the remote audio path or eliminate the interval between observations.

The follow-up user confirmed hearing the greeting after answering, but with a
noticeable delay, and supplied a screenshot of the posted hearing-check DM.
The matching delivery ledger recorded one verified receipt. Native status reads
took about 3.6 seconds: repeated cross-process property reads plus a duplicate
initial scan added latency before speech. Fresh `CacheRequest` property batches
per enumeration reduced three read-only samples to 1.50/1.12/1.12 seconds while
returning the same state. Do not reuse a snapshot across observations or cache
the final input guards. While the microphone is stopping, use only the active
lease/policy check; retain a fresh same-call gate once output owns the audio turn,
immediately before playback. Unit checks and native timing measurements do not
replace a new hearing/timing check for that optimization.

After an awaited final call check, re-read the microphone, processing, streaming,
and start/stop state before speaking. The output reservation only prevents
automatic rearming; manual capture can start during that await. Independent
review reproduced overlap in the actual hook harness. The final state check and
regression now preserve that capture and decline speech for message fallback.

## Open issues, not verified fixes

- **Background noise can hold final readback behind an active capture.** See the
  [deferred readback issue](../CLAUDE_HANDOFF.md#deferred-issue-background-noise-holds-final-readback)
  for the September 4 callback reproduction, live-evidence limits, and user
  decision to defer a broader repair. Preserve the speech-protection guard and
  mute-to-send timing; an empty preview is not proof that no speech was captured.

- **Keep missing audio state pending.** Both null-state exits in pushed readback
  previously returned undefined; the queue interpreted that as skipped and could
  remove an unread durable copy. Two behavioral failures reproduced both sites.
  Return pending and test explicit Replay after manager recovery.
- **A recovery copy is not a saved note.** Track exact snapshot tokens, retain the
  pre-failure note revision, and compare/write within one transaction. An unknown
  baseline must never be replaced with today's note to authorize older text.
  Distinguish primary-save success from journal cleanup and memory-only retention.
- **Verify storage acknowledgements.** Model-generated filesystem code can ignore
  partial writes or return an empty successful inventory after truncation. Loop
  until all bytes are written; bound descriptor reads and directory enumeration;
  make incomplete inventories visible and retain protected files.

## Idle release must account for admitted requests (October 2, 2026)

When releasing an apparently idle shared worker, an empty pending-response map is
not sufficient: a request may already have entered but still await worker startup.
The upstream ONNX release patch could detach its port in that microtask gap. Track
admitted requests before the first await and bind an idle probe to both the worker
identity and the activity generation. The independent fake-worker harness reproduced
the defect against upstream acc806b2 and passed seven admission schedules after the
fix; lifecycle regressions also cover a completed intervening load and worker exit.
See `test/helpers/onnxWorkerClientLifecycle.test.js`. Preserve this guard when porting
future lifecycle updates. These deterministic checks do not prove live model latency.

Package checks must inspect both ASAR and extraResources. The old explicit `.env`
extraResource was harmless only in a checkout without that ignored file; a build
from the canonical checkout could copy private settings. It is removed and covered
by `test/scripts/packagedUpdater.test.js`; runtime profile settings remain local.

## Compare Windows handles by identity (October 2, 2026)

The native capture helper prints HWNDs with pointer-width zero padding (`%p`),
while editor enumeration emits unpadded hexadecimal IDs. Comparing their raw
strings could select the first other editor, even when that editor had a valid
Codex composer; Question selection could also reject its intended window. Use one
strict nonzero hexadecimal normalizer for comparison and native helper boundaries,
without converting full 64-bit identities to JavaScript Number. New composed chat
and Question regressions fail against the previous source and pass with the fix.
Preserve composer, foreground, modifier, no-retry and Question no-Enter guards.
This source defect does not establish the cause of intermittent live paste errors
or manually typed text reappearing after submission.

## Relay retry receipts must bind content (October 2-3, 2026)

A stable correlation reference identifies an operation, but does not establish
that a retry has the same payload. Reconciliation used to accept an original
mailbox message after a changed-content request/answer retry, even masking the
receiver's conflict rejection. Compare canonical sender, destination, reference,
kind, trimmed subject/body and reply target before clearing durable intent or
settling a question. Preserve uncertain state when any field differs. Six new
actual-module regressions fail against the old source and pass after the repair;
the composed Relay/archive/notification suite passes 145 tests. Keep matching
recovery free of a second send and test conflicts through both unknown-outcome
reconciliation and the receiver-error catch path. Synthetic proof does not
establish real cloud or spoken delivery.

## Linux privacy checks must use the platform's actual accessibility API (October 3, 2026)

The Linux text monitor failed its real GitHub compile because a privacy guard
used nonexistent `ATSPI_STATE_PROTECTED`. AT-SPI identifies password fields by
`ATSPI_ROLE_PASSWORD_TEXT`; use a checked role lookup and deny lookup failures,
invalid/unknown roles, password fields and terminals while retaining selection
checks. The corrected source passes the actual Linux compile/link/binary workflow.
When porting native privacy guards, check primary platform headers and run the
platform compiler; JavaScript tests and Windows validation cannot establish Linux
API compatibility or live field behavior.

## Discord availability priority and confirmed message delivery (October 3, 2026)

**October 8 regression check:** When pushed readback does not execute in a
test, initialize its queue ref to `null` and inject the real
`createPriorityReadbackQueue`; a truthy legacy array bypasses the scheduler.
Queue activity must report transitions, and the idle transition must carry the
finished item's generation. Otherwise empty initialization/duplicate idle
notifications can schedule rearm, and old work can rearm after cancellation.
`pushedReadback.test.js`, `priorityReadbackQueue.test.js`,
`alwaysListeningRestart.test.js` and `relayReadbackIntegration.test.js` passed
43 targeted synthetic checks, including the actual rearm callback with fake
timers. Verified-send fixtures require `receiptVerified: true`; retain the
production uncertain-delivery guard. These checks do not establish live audio.

A hardcoded availability question can still wait behind an ordinary renderer
readback. Give the verified call conversation priority, defer the original
readback with its existing cancellation token, and hold ordinary playback while
rearming the mic for the answer. Await the stop IPC before starting the greeting;
do not change renderer generations or discard active dictation to gain priority.

Treat every DM part as sent only after a verified visible receipt in the exact
approved channel. A copied draft or a bare `success: true` is insufficient; an
unconfirmed submission remains uncertain without automatic retry. Preserve
existing drafts, sender pinning, foreground checks and user-controlled hangup.

Read-only Windows evidence also found a cold Discord accessibility tree with
seven elements. Requesting its root MSAA object exposed 629 controls. Initialize
that accessibility path before inspecting UIA. Display-name window/composer
labels drifted while the saved channel still matched visible messages; bind
the single composer to verified channel IDs and the configured sender instead.
Focused controller, transport, priority queue and actual renderer tests verify
these paths. Live phone audio and recipient delivery need separate confirmation.
The initial sender check failed, then passed after the user prepared the configured
account. Keep that pin; a readiness failure is not permission to weaken it.

The user-approved October 3 live call exposed a separate audio limit: Piper
completed the greeting but the user did not hear it. The Remote API found the
Voicemeeter virtual input's B1 return disabled; enabling that one bus was verified.
The final approved October 4 test subsequently confirmed the greeting after
answering and noticeably faster. App-detected answer to local Piper readiness
improved from 10.414 to 3.095 seconds in two observed calls; physical answer-to-ear
timing was not measured.

Native message tests exposed asynchronous composer updates and visible UIA text
that Discord ignored on Enter. Use a real guarded paste event, wait up to one
second for the exact full draft, then acquire a fresh submission grant. Preserve
all clipboard formats and restore only the sequence owned by the paste; never
overwrite a newer user copy. An Enter with no verified receipt remains uncertain
even if text is still visible in the composer. Do not replay it. Extracted native
tests cover these guards. The follow-up hearing-check question was later confirmed
posted by both the user's screenshot and the matching verified receipt. This
proves actual message submission; a live missed-call fallback was not separately
exercised. The original uncertain test remains unreplayed.

## Call greeting latency and PowerShell stdin timeouts (November 14, 2026)

**Cause:** Each one-shot status read started Windows PowerShell 5.1 again:
180-500 ms for process start, about 50-60 ms for assemblies, 65-73 ms for inline
C# `Add-Type`, 70-100 ms for window lookup/warm/`FromHandle`, a fixed 150 ms sleep,
then FindAll and about twelve `Where-Object` passes. Cold greeting preparation
added work after answer detection. Separately, `[Console]::In.ReadLineAsync()`
completed synchronously, so `.Wait(timeout)` could not enforce a timeout.
The helper's existing 2-second `Authorize` timeout had never worked.

**Evidence:** Live read-only measurements on the same Discord tree showed
one-shot reads of 725-1,156 ms (median 750 ms). Observer startup took about
0.76 seconds off the critical path; subsequent reads took 28-100 ms (median
30 ms). A real-PowerShell stdin probe blocked for 3.5 seconds until input arrived;
a `StreamReader` over `[Console]::OpenStandardInput()` honored the timeout.
Real-PowerShell regressions cover both the helper and armed Piper script.
These measurements do not establish live phone timing. The estimate, not a live
measurement, is roughly 4-5 seconds down to about 1 second from detected answer
to first sample, assuming 100-200 ms reads in the larger call view and before
Discord's audio transport.

**Fix:** Start one read-only `observe` PowerShell process per call while the DM
opens. Reset state and perform a fresh FindAll on every request; never reuse a
snapshot. Keep reads under the shared desktop/clipboard lock and fall back to
one-shot reads on observer failure. Request timeouts return `unavailable`, as
one-shot timeouts do. Poll ringing at 250 ms only while the observer is alive,
otherwise 750 ms. Keep it for answered-call conversation checks and release it
when the call flow ends. It never invokes controls, focus, keys or clipboard,
and exits on EOF, `exit`, a 120-second idle timeout, a 2,000-request cap or a
changed Discord window. Prepare Piper's greeting and compile the player while
ringing, but play only after an exact `play` line from the matching gated request.
Match text, executable, voice, output device, volume and parent; mismatches use
the cold path. Discard preparation at call-flow end, runtime stop or a 90-second
TTL; `stopSpeech` does not touch it. All helper stdin reads and the armed Piper
script now use a shared standard-input `StreamReader` within each process.

**Next time:** Measure startup and repeated fresh reads separately. Exercise
stdin timeouts in real Windows PowerShell 5.1, including when no input arrives.
Preserve approved-participant proof, `confirm_answer`, the fresh playback gate,
monitoring, token pinning and sender/channel checks when reducing latency.
Active dictation still finishes before the greeting; changing that requires the
user's decision. The November 14 live test refused at `verify_sender` on a
26-element Discord tree, and the HEAD helper failed identically. No call or DM
was sent. Verify live audibility and timing with one approved call once Discord
shows its normal view.

## Always-listening retries must exclude normal audio waits (October 9, 2026)

Waiting for spoken readback or an existing start/stop transition is not a failed
microphone restart. Preserve the rearm attempt count while those guards are held;
increment it only for an actual unavailable state or failed start. Otherwise a
long reply can exhaust recovery before the next microphone start is attempted,
leaving the listener off after a temporary start failure. Two actual-callback
regressions fail before this correction and pass after it; the focused restart,
watchdog and readback checks pass 48 tests. Typecheck, renderer build and scoped
lint also pass. The running development app automatically recycled a silent
capture at 120 seconds and rearmed 900 ms later after the patch loaded. This does
not prove the cause of the user's earlier intermittent stop or physical speech
acceptance. Preserve the separate 30-minute / 64 MiB safety pause and never
discard an unmeasurable capture on the assumption that it is silent. Log idle age
from the value computed before clearing the capture timer, which resets its
start timestamp.

## Optional cleanup warm-up must yield to real work (October 21, 2026)

Start local cleanup preparation only after dictation owns its capture, without
awaiting it. Use the resolved cleanup scope and policy, and skip active inference
or a different resident model. Reserve server startup before asynchronous teardown
and recheck model, drafter and context after another startup finishes. A failed
optional warm-up must not consume a waiting real request's normal startup attempt.
On completion, synchronize the bridge's model ID to the loaded model path even
when another request is still checking its files; otherwise a stale ID can route
that request to the newly warmed model. Keep optional setting resolution inside
the warm-up error boundary so a selector failure cannot tear down capture.
Keep the idle timer disarmed until all overlapping inference requests finish.
Actual-module regressions reproduce the startup races and pass after correction;
they do not establish live microphone timing or faster end-to-end dictation.

## Paste helpers must settle once across error, close and timeout (October 21, 2026)

A child process can emit `error` and later `close`. Guard every completion path
with one settled state: otherwise a late success can restore the clipboard after
the caller was told the paste failed. Regression tests reproduce that restoration
and verify that late receipts neither restore nor retry an uncertain paste.
Skip the 700 ms tab settling wait only for an already-selected pane; keep target,
foreground, composer identity and modifier guards. Log bounded stage/reason codes
and elapsed time to distinguish protective refusals without recording UI text.
The removed wait is source-derived, not a measured end-to-end speedup. An
unavailable nircmd status does not establish that the native fast-paste helper is
missing; inspect that helper's capabilities separately.

## Keep worker spawning from zooming the main blob (November 7, 2026)

When spawning a worker makes the main blob shrink, the shared camera is fitting
the worker orbit. Keep the main camera at its speech-driven distance and fit only
the worker bodies into the current view. Calculate that fit from their present
positions, including the visible activity column, so they stay legible without
reserving space for an entire future orbit. Give each worker its own smoothly
changing orbit clock: fast while emerging or idle, slow while speaking. On
2026-11-07, 28 focused orbit checks and a synthetic browser playback confirmed
fixed camera distance and visible worker rendering; actual user playback remains
to be checked after reopening the visualizer. The fixed main camera still
applies. The present-position fit and the slowed speaker were superseded on
November 12, 2026 by whole-lane framing and a speaker that stops.

## Helper isolation includes the camera, and control writes must leave the renderer immediately (October 21, 2026)

Zeroing the main blob's speech uniforms is insufficient when a shared camera
still follows helper amplitude. Keep the main body's uniforms and camera fit
independent of helper audio through playback and merge; reset that isolation
when main speech begins. Native frame samples verified a constant camera and
zero main pulse while helper amplitude varied. Include panel offsets in framing
checks: opening the left console initially clipped the daughter on the right.

Visualizer control persistence uses validated partial writes to the app's user
data, independent of the sandbox's temporary browser partition. Do not leave a
later edit waiting behind an earlier renderer acknowledgement: closing that
window can destroy the queued edit before it reaches the main process. Dispatch
native patches immediately and order visible save status by request identity.
Verify separate-process restoration, damaged-file defaults and pending-ack edits.

## VS Code Team mix shows balanced and asks to restart OpenWhispr (November 7, 2026)

- **Cause and fix:** The VS Code setting loaded the current checkout's visualizer page, but the installed 0.1.8 extension still embedded a bridge manifest without the three Team mix methods. The page fell back to balanced and disabled Save. Package and install extension 0.1.9 with the matching manifest, then reload the VS Code window. The missing-bridge message now names the extension when its local Open VR method identifies the VS Code shim.
- **Evidence:** The installed 0.1.8 manifest probe failed for `getTeamMix`, `listTeamMixRuns`, and `saveTeamMix`; the 0.1.9 installed manifest has all three. The live loopback `getTeamMix` read returned the saved `code` preset, and 58 focused tests passed. Actual VS Code UI save after reload still needs observation.
- **Next time:** When a source-backed visualizer page shows a new control but its VS Code bridge lacks the method, compare the installed extension's `api-manifest.json` with the checkout before restarting OpenWhispr. Rebuild, reinstall, and reload the extension for the new manifest.

Keep silent Codex activity on a separate bounded display channel with explicit
public message phases; never loosen the completed-answer speech gate to obtain
progress text. The actual current rollout uses `phase: commentary/final_answer`.

## Claude Code activity records need both outer-type and block checks (October 21, 2026)

The VS Code extension's transcript uses `entrypoint: claude-vscode` and
`isSidechain: false` on display records. A `user` record can contain a legitimate
`tool_result`, while an `api-request-blob` can contain copied assistant content
and private thinking. For a silent mirror, validate the filename/session UUID,
outer record type, role and individual content block; accept user tool results
only after a tracked same-session tool call. Never flatten arbitrary messages
or replay request blobs. Preserve EOF baselines and invalidate pending tool
identities on replacement, truncation or cache eviction. Tests in
`claudeActivity.test.js` and `claudeActivityWatcher.test.js`, plus native fixture
appends through `fs.watch` and the sandboxed visualizer, verified these cases.
That fixture proof does not establish a live capture from the user's running
Claude task. No Claude hook, settings change or process control is needed.

## Hosting the visualizer outside its window: sequences, webview audio and Node timeouts (October 21, 2026)

The visualizer page drops any packet whose `sequence` is not newer than the last one, and the
app's sequences restart at 0 on every launch. A host that outlives the app (the VS Code extension
in `tools/vscode-voice-visualizer`) must give the page its own ever-increasing numbers per channel,
and ignore an older snapshot from the same app run so a delayed call reply cannot roll the page
back (`FeedState`). Verified by unit tests and by keeping an Electron and a VS Code tab open across
a simulated app restart.

A VS Code webview starts its AudioContext `suspended` (measured in VS Code 1.143 with the installed
.vsix), even though both webview iframes delegate `autoplay`; the app's own Electron window does
not. A suspended context analyses nothing, and the page waits on `resume()`. The shim shows a
one-click hint and resumes every context on the first click or key; pending `resume()` promises
then complete, so the clip already playing continues. Test it with a DevTools `Runtime.evaluate`
`userGesture: true` against the webview target, not with synthetic events alone.

Assigning an identical string to `webview.html` does not reload the page; append a changing
comment to force a reload. In Node, `server.requestTimeout` is only enforced by the connection
check, which runs every 30 s by default, so set `connectionsCheckingInterval` with it. A raw `net`
test client must read (a `data` listener or `resume()`), or it never sees the server's 408 and
close. On Windows `fs.renameSync` replaces an existing file but fails with `EPERM` while another
process holds the destination open; retry briefly, then write in place. An independent reviewer
had the right risk but the wrong cause for that last one, which only an experiment showed.

## Long-readback captions drifting behind Piper, October 23, 2026

- **Cue:** flying captions fall progressively behind long readbacks, especially
  with Claude's Ryan voice. The old greedy planner let an unvoiced comma consume
  the pause ending a later sentence, shifting subsequent captions by seconds.
- **Fix:** use Piper's zero-PCM sentence padding when its count agrees with text
  sentence boundaries. Match weaker punctuation only inside those intervals;
  use bounded estimates when padding cannot be matched. Word timing inside a
  sentence remains estimated, rather than forced alignment.
- **Evidence:** `readbackSubtitleTiming.test.js` reproduces the old 2.8-second
  sentence start being placed at 8 seconds. A local synthetic 16-sentence passage
  synthesized with both real voices at normal settings reduced maximum sentence
  start error from about 3 seconds (Lessac) / 8.7 seconds (Ryan) to below 0.10
  seconds for both. All 189 focused tests and 16 muted native-renderer cases
  passed, including 96 kHz resampling; these are not headset listening proof.
- **Next time:** compare the same text and real WAVs across voices, and measure
  known sentence boundaries. Rebuild the shared page and package/install the
  VS Code extension too; editing the generator alone does not update its panel.

## Floating menu spacing must survive speech camera zoom (October 23, 2026)

Dashboard targets initially overlapped when opened during speech because their
ellipse radius followed the already-zoomed camera's smaller projected blob.
Keep surface anchors attached only during the transition, derive minimum settled
spacing from button dimensions, and freeze click targets independently of later
camera/deformation changes. `visualizerDashboardOrbit.test.js` reproduces the
overlap at camera distance 20; muted native main/helper playback checks in
`output/playwright/dashboard-orbit/native-result.json` verify opening during
playback with zero overlaps. Next time, check both opening during speech and
speech starting after the menu is open; idle screenshots exercise neither case.
## Clarification speech and verified automatic answer focus (October 24, 2026)

- **Cue:** a structured Codex question appears in chat but never speaks locally.
  The watcher already parsed it; `notificationOnly` made `windowBroadcast` drop
  local delivery unless remote notification claimed it. Remove that flag only
  for verified fresh public-root question events, preserving history/helper
  exclusion, stable source-event deduplication, and remote-delivery suppression.
- **Focus:** prepare the exact answer field while the inbox item is
  `reading`, then focus it only after successful uninterrupted speech. Bind the
  prompt hash, native field/card identity, captured window, real foreground
  HWND, conversation filter, target signature, preference generation, and attempt.
  `SelectionManager.getWinTarget()` is a saved dictation capture; it does not
  detect ordinary OS window changes. Revalidate actual foreground before focus.
- **Live correction:** UIA placeholder/accessibility text made an empty editor
  appear nonempty. Do not infer user draft content from that signal. Focus is
  read-only; automatic answer paste goes to the verified field's end before
  Ctrl+V, preserving existing text. The user requested automatic submission:
  verify changed editor text against the expected answer before Enter, then
  confirm the exact question leaves. Keep manual routes fill-only. A failed eligible
  preparation holds the question route rather than falling into ordinary chat.
- **Cancellation:** renderer tokens alone cannot cancel a main-process focus
  already awaiting native automation. Immediately mark the question pending or
  skipped on pause, interruption, and priority preemption; recheck cancellation
  after focus resolves so a late callback cannot overwrite that status with read.
- **Native transport:** expanded UIA receipt checks exceed Windows' encoded
  argument limit. Stream the trusted packaged PowerShell helper through stdin
  with a short bootstrap containing only validated identifiers and hashes.
  Never embed dictated answers or prompts in shell code or diagnostic output.
- **Evidence:** `codexReadbackWatcher.test.js`, `pushedReadback.test.js`,
  `automaticQuestionFocus.test.js`, and `questionPreferences.test.js` exercise
  production callbacks and native fixtures. Live speech and the exact question
  field paste were exercised separately after the development app restart.
  The final Alpha voice test also verified automatic submission. Final checks:
  179 focused passes and 5,723 full-suite passes; 265 skipped and one TODO.
