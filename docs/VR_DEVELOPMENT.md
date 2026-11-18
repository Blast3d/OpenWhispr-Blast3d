# OpenWhispr VR development

The current prototype is a separate WebXR world derived from the desktop
visualizer's Three.js r128 scene. The blob is rendered as scene geometry at
world scale, alongside a floor reference, reusable worker bodies, spatial
captions and a controller-operated menu. It is not a captured desktop window.
OpenWhispr remains the speech, readback, settings and dashboard core.

The accepted visual target is the existing code blob. The Unreal spike was not
selected because it did not reproduce that look. No claim that either engine
is faster on the Dream Air has been established by a headset measurement.

## Start a test session

1. Start the canonical desktop app with `npm.cmd run dev` and leave it running.
2. In another terminal at the repository root, run:

   ```powershell
   npm.cmd run vr:edge
   ```

3. Use the external Microsoft Edge window opened by that command. The fixed
   `msedge.exe` launcher avoids default-browser and embedded-editor routing.
   [Open VR in Edge.cmd](<../tools/vr-visualizer/Open VR in Edge.cmd>) runs the same
   command. For manual launch, `npm.cmd run vr` prints a private link valid for
   **five minutes**. Initial pairing is single-use; saved valid pairing can reload
   or reopen in the same browser without consuming the link again.
4. Choose **Enter VR**. Entry requires the browser to report immersive VR support
   and an available headset/runtime. It is never started automatically. If VR is
   unavailable, the page keeps its desktop preview and shows the status.
5. Choose **Exit VR** to return to the preview. Stop the separate host with Ctrl+C.

Jacob's latest correction identifies **VS Code's embedded browser** as the launch
destination; the earlier Firefox attribution is superseded. An embedded viewer
or browser without immersive VR support is gated before consuming the pairing
link and offers **Open in Microsoft Edge**. A new browser profile needs fresh
pairing. The page distinguishes a missing API, insecure context, unavailable
headset and failed session stage. Opening `/world` alone does not transfer pairing.

The launch file is under ignored `output/vr-visualizer/<instance>/`, restricted
to the local account. Keep its URL private. If the link is expired/used or the
host was stopped, restart the launcher for a fresh one. See the
[host README](../tools/vr-visualizer/README.md) for `--edge`, `--quiet`,
`--no-build` and explicit default-browser `--open` options.

The default target remains Jacob's Dream Air **SLAM**, inside-out tracking,
Pimax EVO/OpenPort and SBoys3 driver. These are distinct layers from the active
OpenXR runtime and browser WebXR support. This launcher does not switch runtimes,
edit drivers or start microphone recording until **Record VR** is selected.

## Current controls and workers

Use a controller ray and select press/release to operate the spatial menu.
Thumbstick left/right changes between **Visualizer controls**, **Dashboards**,
**World and panels**, and **Play and browser**.
The controls include the four existing palettes, Flow, Deformation, Voice
response, Speech protrusions, Character size, Idle motion and **Reset workers**.
They use the existing visualizer controls and save path. Dashboard actions keep
their existing application/browser destinations. Input loss or session visibility
changes cancel an unfinished interaction.

**Close** hides the menu; its small **Menu** handle remains available to reopen
it. The PC companion control beside Enter VR can also show/hide the menu.
World and panels controls environmental code rain on/off and density, and
independent Codex, Claude activity and Project explorer panels. **Hide all panels**
closes those panels and the menu while retaining the Menu handle.

Codex and Claude panels are read-only activity/history views, each with its own
Older, Newer and Latest controls. The Project explorer opens folders and source
files by controller selection, with separate file-list/source scrolling and
directory paging. It reads UTF-8 text up to **256 KiB**, confined to the launched
workspace. Named credential files, `.env` files, generated/dependency/state
directories and targets outside that workspace are excluded. It does not edit
files or execute their content.

Point at a panel and hold the controller **grip** to move and rotate it. Grip
the same panel with the second controller and move your hands apart/together
to resize it uniformly, from 55% to 220% of its initial size. Release either
grip to continue moving with the remaining hand. Trigger presses keep operating
buttons; beginning a grip cancels pending trigger/slider actions. Tracking loss,
disconnect, recenter, a hidden panel, or session visibility/exit cancels the grab
at its last valid pose. Placement lasts for the page session. The integration
uses WebXR squeeze events and tracked grip space; actual Pimax button behavior
still requires a controller check in the headset.

Code rain now surrounds the recentered viewer in a 3–12 m annulus, including
the rear and overhead area, with emerald/crimson letters and glyph-shaped glow.
Its fixed pool holds 8,192 glyphs and keeps partial density spread around all
directions. It shares the existing atlas and voice energy, with no scene-wide
bloom pass; motion follows Idle motion and reduced motion stays static.

Spatial letter flights use a separate fixed 192-glyph pool. New activity sends
letters toward its own Codex/Claude panel; initial history and changed sessions
do not replay. Subtitle flights follow the existing pre-arrival reveal plan
and reserved character slots, including reflow. They leave the active speaker's
surface and land on the spatial caption without changing speech/text timing.
The desktop overlay and approved blob shaders remain unchanged.

The Claude activity header uses the desktop's small Clawd shape and color,
with a gentle animation that pauses for hidden panels, Idle motion off, and
reduced motion.

**Play and browser** opens a live Firefox window panel. Grip it to move/resize;
select **Dock** to lock its placement and **Undock** to move it again. The panel
aspect-fits the captured Firefox client area, with ray clicks and scroll/key
buttons forwarded only to that verified Firefox window. Hiding the panel stops
capture and leaves Firefox open. Frames are limited to 1280 pixels wide and
eight requests per second; actual rate depends on capture time. This is an
experimental desktop-window surface, not an iframe. Native background input,
startup focus behavior, and headset interaction still require live acceptance.

Choose **Space Invaders mode** to use the actual code blob as the player. The
right controller moves it in X/Y on the fixed board plane; the trigger shoots
upward. Movement is clamped to the board and never follows controller Z.
Invaders descend and fire back; the game tracks lives, score and successive
waves. Aim at menu/panel controls or lose tracking to pause. The Menu handle
reopens **Play and browser**, where **Return to visualizer** exits and **Restart
Space Invaders** starts again. Speech and the shared blob effects continue;
the game adds no sound or audio context.

**Recenter** is available in the floating menu and next to Enter VR on the PC
page. Look in the direction you want the blob to appear, then select Recenter.
It aligns the world with your horizontal facing direction and eye height while
keeping the floor upright. It does not change headset calibration. The control
waits for valid tracking and cancels an unfinished slider drag.

The controller ray draws over the menu with a small target dot just above the
surface. The dot disappears when the ray misses the menu or tracking is lost.

Each distinct helper identity emerges once, then stays visible, circling in its
own lane after speech and holding still while it speaks. After60idle seconds it returns through the existing1.1second
division animation; simultaneous returns share that corridor. Active speech never
expires, and another invocation cancels recall. Reduced motion hides a worker at
the deadline. Later clips reuse its body/palette/slot and can emerge again.
The shared desktop, Electron and VS Code source uses the same behavior. Reset
workers or reload/close the page to clear the bodies and retained resources.
GPU resources grow with distinct workers per page, not speech clips. Quiet
workers skip their invisible inner effects; speech still plays one at a time.

Native Piper remains the audible source with its existing device routing. The
browser receives a muted waveform copy and follows native timestamps/captions;
it does not add another audible readback stream.

## Source and boundaries

| Source | Purpose |
|---|---|
| `examples/readback-avatar/build-vr.cjs` | Derives the separate VR page and checks desktop/VR shader fingerprints. |
| `examples/readback-avatar/vr-runtime.js` | WebXR lifecycle, world scale, per-eye rendering and spatial menu. |
| `examples/readback-avatar/worker-orbits.js` | Deformation bounds, separated flight lanes and clear emergence paths. |
| `examples/readback-avatar/vr-code-rain.js`, `vr-panels.js` | Fixed-pool environmental glyphs and independent read-only world panels. |
| `tools/vr-visualizer/host.cjs` | Loopback host with fixed assets/methods and a separate browser session. |
| `tools/vr-visualizer/browser-bridge.js` | Existing visualizer events, settings and actions through that session. |
| `tools/vr-visualizer/open-edge.cjs`, `workspace-files.cjs` | Direct Edge launch and bounded workspace file access. |
| `src/public/readback-visualizer-vr/` | Generated world page and locally bundled Three.js/font. |

The exact desktop `SHAPE`, `VERT` and `FRAG` shader sources are reused; the build
fails if their fingerprints differ. Mutable worker uniforms and glyph gaps are
separate while immutable buffers and textures are shared. VR renders each eye's
occlusion target separately; it does not reuse desktop screen-space depth for
both eyes. The desktop app's bearer stays server-side. Its existing loopback
bridge still rejects browser origins; no LAN listener or CORS expansion is used.

Skills are instruction files, not executable settings. A spatial skill attachment
picker and the remaining Electron Hands Free switches are **not implemented**
in this prototype. Hand tracking is requested only as an optional session feature;
that is not proof of exposed hand joints, usable gestures or controller-free input.

## Verification

From the repository root:

```powershell
npm.cmd run vr:build
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/persistentWorkerOrbits.test.js test/helpers/readbackSpeakerState.test.js test/helpers/helperVisualizerIdentity.test.js test/helpers/vrVisualizerBuild.test.js test/helpers/webxrVisualizer.test.js test/helpers/vrVisualizerHost.test.js test/helpers/vrCodeRain.test.js test/helpers/vrPanels.test.js test/helpers/vrWorkspaceFiles.test.js
```

These exercise source/build contracts, identities, sampled deformation/separation,
session/input fixtures and HTTP guards. Synthetic previews and mocked XR sessions
do not prove real stereo rendering, comfortable scale, controller/hand behavior,
headset audibility, frame time or long-session performance. Validate those on the
Dream Air through the actual EVO/OpenPort/SBoys3/runtime/browser chain before
calling the headset path verified.

On October 24, Jacob entered the world in Edge using keyboard activation of
**Enter VR** and confirmed that the appearance matched his intent. A native
SteamVR left-eye compositor capture also showed the actual code blob, floor and
spatial menu while Edge retained scene focus. Live voice reaction and captions
were still failing; the menu now exposes bounded readback/audio status to trace
that connection. Controller feel, hand input and performance remain unverified.

A fresh launch briefly worked, but later requests failed with `401 cookie_missing`.
Earlier notes attributed the browser handoff to Firefox; Jacob later identified
the VS Code embedded browser. Original dated captures and logs retain their
recorded labels and are not fresh proof of the corrected launch destination.
The launcher now opens external Edge directly, and its browser-capability gate
prevents an embedded/unsupported context from spending a new bootstrap.
Protocol v2 removes that cookie dependency: the browser sends its own paired
token and proof explicitly, with the same strict local host/origin checks and
server expiry. Saved pairing is local to that browser and host origin. Reopening
an already-used launch URL first checks that saved pairing. Keep the complete
initial URL when opening directly in Edge; a different browser profile still
needs pairing. The latest focused check recorded **94 passes, zero failures and
one environment skip**. An isolated real Chromium run observed voice state
`playing` and a 99-character caption. That verifies a separate browser test,
not the user's Edge/headset session. Native readback is valid, but actual headset
voice reaction and captions still need the user's confirmation before being
reported fixed.

## Record the headset with sound

**Record VR** is available on every spatial menu page and beside the PC's Enter
VR button. Enter VR first, select Record VR, then select **Stop recording** to
save. A red REC indicator and elapsed time remain visible in the menu; the PC
page mirrors the same state. Recordings include the full left-eye view at
1600 pixels wide and 24 fps, system/app playback audio, and the Windows default
recording microphone, mixed into an H.264/AAC MP4 in `output/vr-recordings/`.
Muted or silent microphone inputs remain silent in the result; this is not
bypassed by recording. No audio is played a second time by the recorder.

The host owns one recording. Explicit stop, exit, logout, loss of the page's
15-second heartbeat and host shutdown finalize it through the same bounded
path. The maximum is 30 minutes. Saving can take several seconds. Recording
never starts from polling, opening the menu or entering VR. The local recording
API accepts fixed operations and no output paths, commands or executable flags.
It uses the existing origin/session/proof guards. Generated local files are not
served as public downloads.

Native source is under `tools/vr-visualizer/native/`; the normal launcher builds
changed helpers into ignored `output/vr-recorder-bin/` using the installed C++
Build Tools. `npm.cmd run vr:recorder:build` rebuilds them explicitly. The Node
backend is `tools/vr-visualizer/recorder.cjs`. It captures playback through a
separate instance of the existing WASAPI process-loopback source, excluding only
the recorder host's tree so OpenWhispr's Piper is included. A shared-mode WASAPI
helper captures the microphone separately. Timestamped intermediates are aligned,
mixed and encoded with the existing bundled FFmpeg; native Piper/readback and
browser analyser timing are unchanged.

## Take a screenshot yourself

SteamVR's default controller shortcut is **System + Trigger** on the same
controller: hold the button that opens the SteamVR dashboard and squeeze the
trigger. Look for the screenshot notification, then use **Steam → View →
Screenshots**. Controller mappings and application support can vary; this shortcut
has not been live-tested in this prototype. The actual capture above used the
SteamVR compositor API. See the [official controller instructions](https://www.vive.com/mea-en/support/vive-pro-hmd/category_howto/how-can-i-capture-screenshots-in-vr.html).

Primary API references are in the
[Pimax PCVR skill index](../.agents/skills/pimax-pcvr-development/references/official-docs.md).
The implementation targets the bundled revision rather than upgrading Three.js.
