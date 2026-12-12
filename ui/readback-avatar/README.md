# Liquid code voice visualizer

On Windows 11, **Controls → Movement → Spotify equalizer** is on by default.
**Show equalizer in** selects the desktop, VS Code, or both. The same sequenced
spectrum carries the saved music controls to both views even while paused.
Run `test/fixtures/spotifyPair.cjs` with Electron after syncing the extension
page to check the two muted renderers and the editor bridge together.
When Spotify Desktop plays locally, the body morphs into 32 columns of small
Vesper glyphs. **Equalizer style** also offers Prism glass pillars, Orbit light
rings and a Cracktro demo. Each uses the same 32 live bands. Pausing, silence
and voice readback bring back the usual body and palette.
The browser preview and playback on another device do not provide local audio.

Run `npm.cmd run compile:spotify` with Visual Studio C++ Build Tools and a
Windows 11 SDK. The local WASAPI helper targets the Spotify process tree.
Only 32 band levels per frame leave the helper. It never opens the microphone,
saves audio or falls back to the whole computer's audio. Close the last view
or turn off the control to stop it. Run `npm.cmd run test:spotify` for the
synthetic tone checks. Build both pages and sync the extension as described
below. The Electron fixture is `test/fixtures/spotifyEqualizer.cjs`.

The build also produces `spotify-duck.exe`. Restart OpenWhispr after building
to load the speech playback hook. Independently of the visualizer, this helper
fades local Spotify sessions to 25% during speech and restores their previous
levels after the last reply or on pipe closure. A manual mixer change takes
precedence. Use `npm.cmd run compile:spotify -- --duck-only` to rebuild only
this helper while the spectrum executable is in use.

Run `node ui/readback-avatar/build.cjs` from the project root to generate
the previews and bundled app page. Then double-click `Open Avatar Preview.cmd`,
or open `preview.html` in Chrome or Edge.
`preview.html` now opens the liquid version too. Choose a sample voice clip or
load a WAV/MP3 from the bottom **Controls** button. The avatar fills the window;
subtitles and a silent activity console remain visible with the controls closed. Escape
closes the controls. At rest, the code follows the original slow swirl.
Speech lifts broad folds and brings up 480 tapered tips on the same surface.
A translucent rim catches the light as the folds turn. The camera pulls back
gently so the letters stay together. Raise **Spikes** for longer tips or set
it to zero to keep the rounded shape. **Response** controls how strongly the
voice moves the surface. Reduced motion softens the response and slows the
rise and fall of the tips.

Keep the CPU projection in `surface-sampler.js` aligned with the shader in
`liquid.js` so subtitles and dashboard shortcuts emerge from the visible
surface. Run `node ui/readback-avatar/build-vr.cjs` for both app pages and
`node tools/vscode-voice-visualizer/scripts/sync-page.js` before packaging
the VS Code extension.

Press **Dashboards** to lift dashboard shortcuts from the liquid surface into
steady clickable positions around the blob. They stop following its deformation
once open. Press **Dashboards** again, **Visualizer**, or Escape to fold them
back. Tab makes the targets ready immediately for keyboard navigation. Narrow
windows use two arcs; very short windows use a scrollable grid. Reduced motion
skips the flying transition. In the app and VS Code, each shortcut keeps its
destination inside the OpenWhispr control panel.

Click an orbiting helper or choose **Workers** to inspect its assignment.
Tab to a helper and press Enter, use **Previous** or **Next** and press
Escape to return. This leaves readback and the selected conversation alone.
Workers with a matching Orchestrator job can show the saved model, progress
and elapsed time. Voice helpers without a matching task show only known details.

While **Dashboards** is visible, shortcuts refresh every ten seconds. The
heading names the run for working and review counts. The Memory count covers
its project, OpenWhispr shows voice questions and Usage shows the model or
shared model group with the lowest saved allowance. Hover or focus Usage for
the provider and reading time.
Unavailable readings leave the shortcut usable.

A bright red nucleus and soft red halo glow inside the code during speech.
Their size and brightness follow linear audio amplitude with a fast attack and
release, making individual syllables flash and expand the glow. Peak brightness
and halo strength are boosted independently of the unchanged spike animation.
The nucleus fades away between phrases and at rest.
Six thin, glowing circular orbits surround it on varied planes. They slowly
precess and brighten with speech like an atom. Small red particles race along
each orbit, leaving glowing trails that fade behind them.
The rings fade with the nucleus and follow the idle-motion control.

Subtitles assemble one grapheme at a time. Each flying character is drawn from
a different visible point on the deformed code surface, briefly leaving a gap
there, and follows a randomized curved path into the caption. Upcoming text is
not displayed. Long replies page through at most two lines; Stop and completion
clear both the caption and its flying letters. Reduced-motion mode keeps the
timed reveal without flying characters.

Caption timing is estimated locally from the decoded Piper waveform, weighted
text, and punctuation matched to detected pauses. Arrivals target a 130 ms lead
over the estimated speech positions. This follows the playback clock and pauses;
it is not phoneme/word forced alignment, because this Piper path supplies no word
timestamps. No extra model request or second audible playback is used.

Helper readback divides a smaller worker from the main globule over 1.1 seconds.
A connected sleeve stretches and pinches before separation. The worker stays
visible afterward and circles the main globule in its own lane, roughly once
every five to seven seconds. A worker eases to a halt while it speaks and eases
back into flight afterward; the others keep flying around it. After one idle minute
it returns through the existing division animation. Active speech never expires;
another invocation cancels recall and resets the idle minute after completion.
Later clips from the same worker reuse
its body and palette. Multiple workers remain out together, each in a separate
lane with a clear emergence path. Reduced motion skips emergence and
orbital movement. New workers arriving together queue their division animations.

Worker framing follows whole lanes, not momentary positions, so each worker's
size and place hold steady while it flies, and the main voice does not move the
workers. The lanes share one slow rocking, which pauses while a worker speaks.
Lane pace, tilt and rocking are the `turn`, `tilt`, `roll` and `rock` values of
`WORKER_ORBIT` in `worker-orbits.js`; rebuild after changing them.

The workers use the same code rain, deformation, spikes and inner effects.
The main body rests while a helper speaks, and flying letters come from that
helper's own surface. Mutable uniforms and glyph gaps belong to each worker;
immutable geometry buffers and textures are shared. Quiet workers skip invisible
inner-effect draws. Resources grow with distinct workers in the page, rather
than speech clips; recalled bodies retain their resources for reuse. Closing/reloading the page, or
the VR menu's **Reset workers**, clears them. Subtitles keep their existing
32 px waveform-based timing and curved flights. Framing makes room for the
workers and their deformation without following individual helper syllables.

Vesper starts with green digital rain. Halcyon, Nyx, and Aurelia offer blue,
violet, and amber. Flow speed, deformation, voice response, speech protrusions,
character size, and idle motion can be adjusted. Set Speech protrusions to zero
for a smooth speaking form. Drag the form to rotate it manually.

Palette, all five sliders, idle motion, and the open/closed state of Controls and
Codex and Claude panels are saved automatically across app restarts. The live app stores them
in `visualizer-controls.json` under its user-data directory; a damaged file falls
back to defaults. A save failure is shown in Controls. Standalone previews use
browser storage. Manual drag orientation is temporary.

The rounded blue **Codex** panel repeats new public Codex progress, final
text, tool status, and bounded readable terminal output without playing audio.
Its letters use the same glyph-plucking and curved flight as subtitles, sourced
from the main blob. Scroll upward to pause following; **Back to live** resumes it.
The conversation selector follows the latest active main conversation by default
or pins one conversation. Switching starts a fresh display; Clear removes the
current scrollback. Existing session history, user input, reasoning, and helper
transcripts are excluded. The native buffer holds at most 200 entries and the
panel shows the latest 80. Replies are limited to 12,000 characters so they read
whole; tool output stays limited to 2,000, because every update resends the
visible entries. Only the first 24 letters of a new entry fly in (under half a
second); the rest of its text appears at once. Tool arguments and arbitrary
structured payloads are not displayed. Nothing in this
panel feeds the speech queue; completed-reply readback keeps its existing rules.

The orange **Claude** panel follows the Claude Code extension in VS Code through
its local transcript files. It shows visible assistant text, tool names and
matched readable tool output with orange flying letters. Thinking, signatures,
tool arguments, ordinary user messages, CLI runs and subagent transcripts are
excluded. It has independent conversation selection, clear, scrollback and saved
visibility. Both panels stack on the left at desktop sizes and sit side by side
on narrow windows. The Clawd mascot is the SVG supplied in Anthropic's installed
Claude Code VS Code extension version 2.1.306 (`resources/clawd.svg`).

The watcher opens Claude transcript files read-only and never changes Claude's
hooks, settings, task or process. First observation establishes an EOF baseline;
subsequent appended records appear. It does not replay old transcripts or change
the existing Claude final-response Stop hook and speech behavior.

The resting flow, base surface, offsets, and rotation match the approved rounded
version saved in `liquid-rounded.html`. The build checks those source sections.
New protrusions have zero displacement at rest. Whole-body swelling during
speech is reduced so localized projections carry the voice response.

The surface consists of characters from the visualizer's JavaScript source.
There are no portrait textures. Characters retain the original latitude rows,
spacing, atlas, and Vesper rain formula. They are mapped to the continuous surface
independently of its mesh vertices, avoiding clumps at triangle seams. A matching
depth pass hides occluded characters by their centers, keeping visible letters
whole instead of clipping fragments out of them. Character size compensates for
the camera retreat during speech so the code remains readable.

## Source and build

- `liquid.js`: GPU deformation, code atlas, colors, controls, and animation.
- `liquid-mesh.js`: continuous mesh, character placement, and occlusion geometry.
- `spike-cells.json`: 480 spherical Voronoi regions with shared boundaries.
- `liquid-template.html`: preview layout.
- `build-liquid.cjs`: copies the original audio player/analyser and clips from
  `original/preview.html`, then embeds everything in the output HTML.
- `node build.cjs`: builds the interactive preview and bundled control-panel visualizer.
- `liquid-preservation-checks.json`: generated syntax and audio analyser results
  from the latest build; kept local by Git ignore rules.
- `build-live.cjs`: builds the bundled OpenWhispr window without demo clips.
- `live-audio.js`: feeds live Piper PCM into the original analyser through a
  muted connection, using native playback timestamps to seek to the current point.
- `subtitle-timing.js`: builds the pause-aware letter timeline from decoded PCM.
- `subtitle-flight.js`: projects source glyphs, animates curved flights, and pages
  the progressively assembled caption.
- `speaker-state.js` and `speaker-visuals.js`: persistent worker identity, emergence,
  and shared-effect bodies with independent uniforms and subtitle glyph gaps.
- `worker-orbits.js`: separated flight lanes, emergence paths, lane framing extents and deformation bounds.
- `control-state.js`: loads and saves visualizer controls through the isolated bridge.
- `dashboard-tabs.js`: menu controls and the existing dashboard launch actions.
- `dashboard-orbit.js`: surface anchors, lift/fold transitions and stable clickable positions.
- `surface-sampler.js`: shared CPU surface positions for dashboard anchors and flying subtitles.
- `activity-console.js`: bounded silent scrollback, conversation selection, and glyph flights.
- `clawd.svg`: Anthropic's Clawd graphic identifying the Claude Code activity panel.

The original analyser is unchanged. Its voice level controls the pulse,
voiced energy affects deformation, and high-frequency energy adds fine ripples.
Vesper uses the original falling-code brightness formula on the new geometry.
The standalone preview loads Three.js r128 and fonts from CDNs, as the original
did. The live app bundles both locally and makes no external requests.

## Separate VR prototype

Run `npm.cmd run vr` from the repository root after starting OpenWhispr. This
builds a separate WebXR entry from the exact desktop Three.js r128 scene and
shader sources, then prints a private launch link. Open it manually in Chrome
or Edge within five minutes and choose **Enter VR** when supported by the active
PC runtime. It places scene objects and a controller-operated menu inside a
world; it does not display a video or desktop theater of the visualizer.

The menu exposes existing visualizer controls, dashboard actions and worker
reset. The scene follows native Piper through a muted audio copy, keeping the
desktop app as the audible source. Hands, headset rendering, controller behavior
and frame-time performance still need real Dream Air validation. Skill attachment
and the remaining Electron Hands Free switches are not implemented in this menu.
See [VR development](../../docs/VR_DEVELOPMENT.md) for startup, limits and tests.

## OpenWhispr integration

The voice visualizer opens automatically on app startup. **Hands Free → Voice
visualizer** opens or focuses the same window. **Controls → Open dashboard**
returns to the app. Closing the visualizer does not stop speech; reopening it
during a Piper clip resumes visualization at the current playback position.

The floating **Dashboards** menu opens Brain, Orchestrator, Usage, Tasks, Contributions,
Experiments, and System map inside the OpenWhispr control panel. The Workspace sidebar entry opens the same local service. Team mix uses the Orchestrator’s settings page.

OpenWhispr owns the workspace service while it is in use. If a CLI viewer is already listening, the app can share that service. Usage and contribution reports render when opened.

Native Piper playback remains the audible source and retains its device routing.
The visualizer receives a muted copy of each generated WAV, its actual playback
start timestamp, and caption text. Stop, cancellation and completion clear the
active caption/speech animation; retained worker bodies remain. SAPI fallback
does not currently provide amplitude visualization.
Run `node ui/readback-avatar/build.cjs` from the project root after editing
the visualizer, then build the renderer for packaged output.

## Verification and scope

The desktop activity column has separate Codex, Claude Code, Antigravity and Grok
consoles. Each has its own session selector, Clear, live-follow button and saved
visibility toggle. Short windows scroll the column; narrow windows scroll the
consoles horizontally. Public replies and displayed tool progress are silent.
Existing conversation history is baselined when a watcher starts.

Antigravity uses the installed VS Code extension's local conversation databases
(schema verified against extension 1.10.0), restricted to root VS Code sessions.
Grok uses current CLI `updates.jsonl` records with bound `summary.json` session
metadata. Legacy Grok session formats are not replayed. Thinking records, user
prompts, arbitrary raw tool objects and private binary fields are excluded.
Restart OpenWhispr and reopen the visualizer after updating the app and extension.
The two new consoles are desktop panels; the existing spatial VR panels remain
Codex and Claude Code.

Run the maintained regressions from the project root:

```powershell
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/readbackVisualizer.test.js test/helpers/readbackSubtitleTiming.test.js test/helpers/readbackSpeakerState.test.js test/helpers/speechFeedbackPlayback.test.js
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/persistentWorkerOrbits.test.js test/helpers/helperVisualizerIdentity.test.js test/helpers/vrVisualizerBuild.test.js test/helpers/webxrVisualizer.test.js test/helpers/vrVisualizerHost.test.js
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/visualizerSettings.test.js test/helpers/visualizerControls.test.js test/helpers/codexActivity.test.js test/helpers/codexReadbackWatcher.test.js test/helpers/incrementalJsonlReader.test.js
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/claudeActivity.test.js test/helpers/claudeActivityWatcher.test.js
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/workspaceDashboards.test.js test/helpers/visualizerDashboards.test.js test/helpers/visualizerLink.test.js test/helpers/visualizerLinkDrift.test.js "test/vscode-visualizer/*.test.js"
```

These cover window/IPC boundaries, cancellation, playback recovery, subtitle
timing, speech playback, saved controls and public-only activity projection. The build separately checks JavaScript syntax,
audio analyser preservation and the approved resting geometry. Automated checks
do not establish live microphone behavior or headset audibility.

Old screenshots, portrait studies and dated verification reports have been
removed from the source folder. New screenshots under `output/`, generated
preview pages and verification reports stay local through Git ignore rules.
Keep executable regression tests with the source they exercise.

`original/preview.html` remains an active build input for the original audio
player, styles and sample clips. `liquid-rounded.html` remains the resting-geometry
baseline. Neither should be removed without replacing its build dependency.
Spoken statements about tests and worker completion are original sample audio,
not reports about the current build.
