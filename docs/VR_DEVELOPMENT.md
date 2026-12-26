# OpenWhispr VR development

WebXR renders world-scale Three.js r128 geometry. OpenWhispr retains speech, settings and dashboards. Unreal missed the target look. Dream Air performance remains unmeasured.

## Start a test session

1. Keep `npm.cmd run dev` running. In another repository-root terminal run

   ```powershell
   npm.cmd run vr:edge
   ```

2. [Open VR in Edge.cmd](<../tools/vr-visualizer/Open VR in Edge.cmd>) also opens `msedge.exe`. Manual launch uses `npm.cmd run vr`. Keep the full URL and account-only `output/vr-visualizer/<instance>/` file private. Pair once within **five minutes**. Reuse valid pairing in the same profile and origin. Relaunch after expiry, shutdown or profile change. `/world` cannot pair.
3. Unsupported/embedded browsers offer **Open in Microsoft Edge** before pairing. Preview reports missing API, insecure context, unavailable headset or session failures. Choose **Enter VR**, then **Exit VR** for preview. Ctrl+C stops hosting.

See the [host README](../tools/vr-visualizer/README.md) for `--edge`, `--quiet`, `--no-build` and `--open`. Dream Air **SLAM** inside-out tracking, EVO/OpenPort, SBoys3, active OpenXR runtime and browser support require separate checks. Launch leaves drivers and runtime unchanged.

## Current controls and workers

Point, press and release Select. Misses or tracking loss hide the dot. Thumbstick left/right switches pages.

- **Visualizer controls** saves four palettes, Flow, Deformation, Voice response, Speech protrusions, Character size and Idle motion through the existing path. Use **Reset workers** to clear retained bodies.
- **Dashboards** preserves application/browser destinations.
- **World and panels** controls rain and independent read-only Codex/Claude histories (Older, Newer, Latest). Project explorer pages directories and scrolls files/source independently. Workspace UTF-8 only, **256 KiB** maximum. Exclude credential files, `.env`, generated, dependency and state directories. No edits or execution.
- **Play and browser** captures the verified Firefox client window only. Ray clicks, scroll and key buttons target that window. **Dock** locks placement, **Undock** releases it. Hiding stops capture while Firefox stays open. Aspect-fit limit 1280 px, eight requests/second. Verify background input, focus and headset controls live.

**Close** hides the menu. **Hide all panels** also closes panels. Reopen via **Menu** or PC toggle. Hold **grip** to move/rotate. Two grips scale 55–220% by separation. Release one to resume moving. Grip cancels pending trigger/slider actions. Tracking loss, disconnect, visibility changes or exit cancel interaction. Hiding or recentering ends grabs. Poses persist per page. Check WebXR squeeze/grip mapping live.

Look where you want the blob. **Recenter** (VR/PC) waits for tracking, cancels slider drags and aligns heading and eye height without tilting the floor or recalibrating.

In **Space Invaders mode**, right-controller X/Y moves the blob within the board. Trigger fires upward. Dodge enemy fire across scored waves with limited lives. Aiming at controls or losing tracking pauses play. **Menu** opens **Return to visualizer** and **Restart Space Invaders**. Speech and blob effects continue without extra audio.

Rain spans 3–12 m around and above the viewer. Its 8,192-glyph pool distributes partial density, sharing atlas and voice energy with local emerald/crimson glow. A separate 192-glyph pool sends new activity to its panel without replay and speaker letters to reserved, reflowable caption slots before speech. Turning idle motion off or enabling reduced motion freezes rain and Clawd animation. Hidden Claude panels pause Clawd.

Distinct workers emerge once, orbit separately and stop while speaking. After 60 idle seconds they return through a shared 1.1-second division corridor. Reduced motion hides them immediately at deadline. Active speech never expires. Reinvocation cancels recall and reuses body, palette and slot. Quiet workers skip inner effects. GPU use scales by identity until reset, reload or close. Speech is serialized. Only native Piper sounds. Muted browser analysis follows native timestamps and captions.

## Source and boundaries

- `ui/readback-avatar/build-vr.cjs` checks shaders. `ui/readback-avatar/vr-runtime.js` handles WebXR and menu. `ui/readback-avatar/worker-orbits.js` bounds lanes and deformation. `ui/readback-avatar/vr-code-rain.js` and `vr-panels.js` supply glyphs and panels.
- `tools/vr-visualizer/host.cjs` serves fixed assets/methods. `tools/vr-visualizer/browser-bridge.js` relays visualizer events and settings. `tools/vr-visualizer/open-edge.cjs` and `workspace-files.cjs` handle launch and file access.
- `src/public/readback-visualizer-vr/` bundles generated world, Three.js and font.

Build checks identical desktop `SHAPE`, `VERT` and `FRAG`. Share immutable buffers/textures, isolate worker uniforms/gaps and render per-eye occlusion. App bearer stays server-side. Desktop loopback rejects browser origins. No LAN or CORS expansion.

Spatial skill attachment and remaining Hands Free switches are pending. Skills provide instructions only. Optional hand requests cannot prove joints or gestures.

## Verification

```powershell
npm.cmd run vr:build
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/persistentWorkerOrbits.test.js test/helpers/readbackSpeakerState.test.js test/helpers/helperVisualizerIdentity.test.js test/helpers/vrVisualizerBuild.test.js test/helpers/webxrVisualizer.test.js test/helpers/vrVisualizerHost.test.js test/helpers/vrCodeRain.test.js test/helpers/vrPanels.test.js test/helpers/vrWorkspaceFiles.test.js
```

Fixtures exercise contracts, separation, input and HTTP guards. October 24 keyboard entry in Edge matched Jacob’s visual target. SteamVR left-eye capture showed blob, floor and menu. Voice reaction and captions failed. Inspect menu readback/audio status.

Jacob identified **VS Code's embedded browser**, superseding Firefox reports. After `401 cookie_missing`, protocol v2 sends explicit paired token and proof under strict origin, host and expiry checks. Saved pairing is checked first. Prior results were 94 passes, one environment skip. Isolated Chromium showed `playing` and 99 caption characters. Verify Edge voice, captions, stereo, scale, controllers, hands, audibility and sustained performance on Dream Air.

## Record the headset with sound

After entering VR select **Record VR** on any menu page or PC. Both show red REC and elapsed time. **Stop recording** saves a 1600-pixel-wide 24 fps left-eye H.264/AAC MP4 under `output/vr-recordings/` with system playback and default Windows mic. Mute persists. Only explicit selection starts capture.

One recording per host. Exit, logout, 15-second heartbeat loss, shutdown or 30-minute limit triggers finalization. Allow seconds to save. Origin/session/proof guards restrict operations. No supplied commands, flags, output paths or public downloads.

Windows C++ Build Tools rebuild changed `tools/vr-visualizer/native/` helpers into `output/vr-recorder-bin/`. Force with `npm.cmd run vr:recorder:build`. `tools/vr-visualizer/recorder.cjs` aligns separate WASAPI playback (excluding recorder tree, including Piper) and shared-mode microphone timestamps for bundled FFmpeg mixing without replay.

## Take a screenshot yourself

Hold **System + Trigger** on one controller. Check notification and **Steam → View → Screenshots**. Mappings vary. The prior capture used compositor API. Shortcut untested here. See [official controller instructions](https://www.vive.com/mea-en/support/vive-pro-hmd/category_howto/how-can-i-capture-screenshots-in-vr.html) and [Pimax PCVR skill index](../.agents/skills/pimax-pcvr-development/references/official-docs.md).
