# Liquid code voice visualizer

On Windows 11, **Controls → Movement → Spotify equalizer** defaults on. **Show equalizer in** selects desktop, VS Code or both. Both receive synchronized settings even paused. Local Spotify Desktop drives 32 Vesper glyph columns. **Equalizer style** offers Prism pillars, Orbit rings and Cracktro using those bands. Pause, silence or readback restores the blob. Browser previews and remote playback lack local audio.

Build `npm.cmd run compile:spotify` with Visual Studio C++ Build Tools and Windows 11 SDK. WASAPI targets only Spotify’s process tree. Only 32 band levels leave the helper. No microphone, recordings or system fallback. Disable or close the last view to stop. Run `npm.cmd run test:spotify` for synthetic tones. After extension sync run Electron fixtures `test/fixtures/spotifyEqualizer.cjs` and `test/fixtures/spotifyPair.cjs` for both muted views and bridge.

Restart OpenWhispr after building `spotify-duck.exe` to load its independent playback hook. Speech fades local Spotify sessions to 25%. Last reply or pipe closure restores previous levels unless manually overridden. `npm.cmd run compile:spotify -- --duck-only` rebuilds ducking while spectrum runs.

From the root run `node ui/readback-avatar/build.cjs`, then open `Open Avatar Preview.cmd` or `preview.html` in Chrome/Edge. Choose sample audio or WAV/MP3 in **Controls**. Escape closes controls. Captions and silent activity stay visible.

- Vesper green, Halcyon blue, Nyx violet, Aurelia amber. Adjust flow, deformation, **Response**, **Spikes**, character size and idle motion. Zero protrusions keep the form rounded. Reduced motion softens rises and falls. Drag temporarily rotates.
- Palette, sliders, idle motion, Controls and activity visibility persist in user-data `visualizer-controls.json`. Corruption restores defaults. Save errors appear in Controls. Preview uses browser storage.
- **Dashboards** lifts stable shortcuts off the surface. Tab activates keyboard navigation immediately. Narrow views use two arcs, short views a scrolling grid. Reduced motion skips flight. Press **Dashboards**, **Visualizer** or Escape to close.
- Visible shortcuts refresh every ten seconds. Working/review counts follow the named run, Memory the project, OpenWhispr voice questions. Usage shows lowest saved allowance across models/shared pools. Hover or focus for provider and timestamp. Missing readings never disable links.
- Click a helper, select **Workers** or Tab then Enter. Use **Previous**, **Next**, Escape without affecting conversation or speech. Matched jobs can show model, progress and elapsed time. Otherwise show known details only.

**Speech.** The preserved analyser maps level, voiced energy and highs to pulse, folds and ripples. A translucent rim surrounds 480 tapered tips, with little whole-body swelling and zero resting displacement. Linear amplitude flashes a red nucleus and halo with fast attack/release independent of spikes. Six precessing rings trail red particles. Rings follow idle motion and fade with the nucleus.

**Captions.** Estimate timing from decoded Piper PCM, weighted text, punctuation and pauses on the playback clock. Target a 130 ms lead without forced alignment, extra models or playback. Each grapheme leaves a temporary gap on the visible speaker surface and curves into a 32 px caption, two lines per page. Never reveal future text. Reduced motion preserves timing without flight. Stop or completion clears letters.

**Workers.** A 1.1-second sleeve stretches and separates each helper. Queue simultaneous arrivals. Each helper orbits in its own lane every five to seven seconds. Speaking stops that worker and shared rocking while others continue. The main body rests. After 60 idle seconds reverse division. Speech never expires. Reinvoking cancels recall and resets timing after speech. Reduced motion skips emergence and orbits.

Frame full lanes with deformation allowance, ignoring individual syllables. Tune `WORKER_ORBIT` values `turn`, `tilt`, `roll` and `rock` in `worker-orbits.js`, then rebuild. Reuse worker bodies and palettes, isolate uniforms and glyph gaps, share immutable buffers/textures and skip invisible inner draws. Resources persist by identity until reload, close or VR **Reset workers**.

**Activity.** Blue **Codex** follows or pins a main conversation. Show public progress, finals, tool status and readable output. Buffer 200 entries, show 80. Limit replies to 12,000 characters, tools to 2,000, since updates resend visible entries. Fly only the first 24 letters from the main blob in under half a second. Switching resets display. Scroll up to pause, **Back to live** resumes.

Orange **Claude** watches VS Code extension transcripts read-only from initial EOF. Show appended assistant text, tool names and matched readable output. Exclude CLI runs, subagents, signatures and prior history. Leave hooks, settings, processes and final speech untouched. Clawd comes from extension 2.1.306 `resources/clawd.svg`.

## Source and build

- `liquid.js` owns deformation, atlas, controls and animation. Match CPU projection in `surface-sampler.js` for shortcuts and subtitles.
- `liquid-mesh.js` maps source-code characters independently of vertices. Keep latitude spacing, Vesper brightness and center-depth occlusion for whole glyphs. Compensate for camera retreat. `spike-cells.json` defines 480 spherical Voronoi regions.
- `liquid-template.html` and `build-liquid.cjs` embed original player, analyser and clips. `node build.cjs` generates preview and bundled page. Preview uses CDN Three.js r128/fonts. `build-live.cjs` bundles offline without clips. `liquid-preservation-checks.json` stays local.
- `live-audio.js` seeks muted PCM by native timestamps. `subtitle-timing.js` and `subtitle-flight.js` schedule and project letters. `speaker-state.js` and `speaker-visuals.js` manage worker bodies.
- `control-state.js` bridges settings. `dashboard-tabs.js` and `dashboard-orbit.js` handle actions and animation. `activity-console.js` handles silent history and flights. `clawd.svg` identifies Claude Code.

Build both pages with `node ui/readback-avatar/build-vr.cjs`. Run `node tools/vscode-voice-visualizer/scripts/sync-page.js` before extension packaging.

## Separate VR prototype

With OpenWhispr running, use `npm.cmd run vr`. Open its private link in Chrome/Edge within five minutes. Choose **Enter VR**. WebXR reuses scene/shaders, controls, dashboards and worker reset. Spatial skill attachment and remaining Hands Free switches are pending. Verify stereo, hands, controllers, audibility and frame times on Dream Air. See [VR development](../../docs/VR_DEVELOPMENT.md).

## OpenWhispr integration

Startup opens the visualizer. **Hands Free → Voice visualizer** refocuses it. **Controls → Open dashboard** returns to app. Native Piper keeps audible device routing. Closing never stops speech. Reopening seeks the current WAV. Cancellation clears captions and speech effects, retaining workers. SAPI lacks amplitude display.

Brain, Orchestrator, Usage, Tasks, Contributions, Experiments and System map open within the control panel. Workspace shares the app-managed service or existing CLI viewer. Reports render on demand. Team mix uses Orchestrator settings. Rebuild page then packaged renderer after edits.

## Verification and scope

Four silent desktop consoles have independent selection, Clear, follow and saved visibility. Short columns scroll vertically, narrow ones horizontally. Baseline existing history. Exclude prompts, reasoning, arguments, raw tool objects and private binary fields. Antigravity reads root VS Code databases (1.10.0 schema), Grok current CLI `updates.jsonl` bound to `summary.json` only. Restart app and reopen after updates. VR retains Codex and Claude only.

```powershell
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/readbackVisualizer.test.js test/helpers/readbackSubtitleTiming.test.js test/helpers/readbackSpeakerState.test.js test/helpers/speechFeedbackPlayback.test.js
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/persistentWorkerOrbits.test.js test/helpers/helperVisualizerIdentity.test.js test/helpers/vrVisualizerBuild.test.js test/helpers/webxrVisualizer.test.js test/helpers/vrVisualizerHost.test.js
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/visualizerSettings.test.js test/helpers/visualizerControls.test.js test/helpers/codexActivity.test.js test/helpers/codexReadbackWatcher.test.js test/helpers/incrementalJsonlReader.test.js
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/claudeActivity.test.js test/helpers/claudeActivityWatcher.test.js
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/workspaceDashboards.test.js test/helpers/visualizerDashboards.test.js test/helpers/visualizerLink.test.js test/helpers/visualizerLinkDrift.test.js "test/vscode-visualizer/*.test.js"
```

Fixtures cover IPC, playback, cancellation, timing, persistence and public activity. Build checks syntax, analyser and resting geometry. Verify live microphone/headset separately. Keep tests with source and generated previews, reports and `output/` screenshots local. Preserve `original/preview.html` for player, styles and clips, and `liquid-rounded.html` for resting flow, surface, offsets and rotation. Sample speech makes no current test claims.
