# Official VR documentation and OpenWhispr source map

Index assembled on October 24, 2026. Follow current official documentation and
the installed versions when using it. These are online entry points, not an
offline mirror or a claim that every page has been loaded into an agent.

For Jacob's default **EVO + enabled OpenPort + SBoys3 driver** setup, also load
[Pimax EVO and SBoys3 integration](pimax-evo-sboys3.md). It contains the
maintainer source map and distinguishes real interfaces from unverified APIs.

## Pimax Dream Air and Windows PC VR

| Source | Read for |
|---|---|
| [Dream Air setup](https://support.pimax.com/en/support/solutions/articles/60001644603-how-to-set-up-our-dream-air) | Headset connection and initial setup. |
| [Pimax support knowledge base](https://support.pimax.com/en/support/home) | Current device-specific setup, runtime and tracking guidance. |
| [Dream Air FAQ](https://store.pimax.com/blogs/blogs/faq-about-the-pimax-dream-air) | Pimax Play and PC VR compatibility context; check dates against newer support material. |
| [Dream Air editions](https://store.pimax.com/products/pimax-dream-air) | Lighthouse versus SLAM hardware/input differences. |

Jacob confirmed **Dream Air SLAM with inside-out tracking** on October 24,
2026; he does not use the Lighthouse/base-station edition. The edition page
lists integrated hand tracking for SLAM. Verify the actual software path;
do not infer browser hand input from this listing.
Avoid applying an older Crystal-specific PimaxXR setup guide to Dream Air
without checking current Dream Air/EVO/OpenPort and driver instructions.

## Complete OpenXR documentation

| Source | Read for |
|---|---|
| [Khronos OpenXR registry](https://registry.khronos.org/OpenXR/) | Full documentation entry point: specifications, extension variants, API references, loader design, headers, changelogs, and conformance resources. |
| [OpenXR 1.1 core plus all published extensions](https://registry.khronos.org/OpenXR/specs/1.1/html/xrspec.html) | Normative API contracts and extension requirements. The page is large; use the registry's reference pages or source chapters if a fetch exceeds tool limits. |
| [Individual API and extension reference pages](https://registry.khronos.org/OpenXR/specs/1.1/man/html/) | Focused function, structure, result-code, and extension lookups. |
| [OpenXR specification source](https://github.com/KhronosGroup/OpenXR-Docs) | Versioned specification chapters, extension definitions, and history. |
| [OpenXR SDK](https://github.com/KhronosGroup/OpenXR-SDK) | Generated headers, loader, releases, and build integration. |
| [OpenXR SDK source](https://github.com/KhronosGroup/OpenXR-SDK-Source) | Loader source, validation layers, and examples such as `hello_xr`. |
| [Khronos OpenXR tutorial](https://openxr-tutorial.com/) | Application lifecycle, graphics integration, spaces, rendering, and actions. |

Relevant lookup terms: instance/session lifecycle, reference spaces, predicted
display time, swapchains, composition layers, action sets, suggested bindings,
interaction profiles, haptics, and extension enumeration. For hand/eye input,
look up the exact exposed extension, such as `XR_EXT_hand_tracking` or
`XR_EXT_eye_gaze_interaction`; listing it here does not establish Pimax support.

## SteamVR and OpenVR

| Source | Read for |
|---|---|
| [Valve VR developer documentation](https://partner.steamgames.com/doc/features/steamvr) | SteamVR application integration and platform entry points. |
| [SteamVR Input](https://partner.steamgames.com/doc/features/steamvr/input) | Action bindings, controller input and skeletal input when using that stack. |
| [Valve OpenVR SDK](https://github.com/ValveSoftware/openvr) | Native OpenVR SDK and runtime interfaces when explicitly required. |
| [OpenVR API documentation](https://github.com/ValveSoftware/openvr/wiki/API-Documentation) | OpenVR-specific contracts; do not substitute them for OpenXR contracts. |

Determine which runtime is active and whether the chosen browser/plugin can
use it. Do not require SteamVR in every OpenXR design or silently switch the
machine's runtime as a documentation-preparation step.

## WebXR, Three.js, and spatial input

| Source | Read for |
|---|---|
| [WebXR Device API](https://immersive-web.github.io/webxr/) | Sessions, reference spaces, input sources, poses, security, and lifecycle. |
| [WebXR Hand Input](https://immersive-web.github.io/webxr-hand-input/) | Optional articulated hands and joint poses. |
| [WebXR input profiles](https://github.com/immersive-web/webxr-input-profiles) | Controller profiles, motion-controller library and model assets. |
| [Immersive Web samples](https://github.com/immersive-web/webxr-samples) | Primary sample code and feature demonstrations. |
| [Three.js documentation](https://threejs.org/docs/) | `WebXRManager`, `WebGLRenderer.setAnimationLoop`, `Raycaster`, and WebXR addons. |
| [Three.js source and releases](https://github.com/mrdoob/three.js) | Match `VRButton`, `XRControllerModelFactory`, `XRHandModelFactory`, and interaction examples to the actual revision. |

The current prototype remains on bundled **Three.js r128**. Its compatibility
references are the pinned
[WebXRManager source](https://github.com/mrdoob/three.js/blob/r128/src/renderers/webxr/WebXRManager.js)
and [VRButton lifecycle example](https://github.com/mrdoob/three.js/blob/r128/examples/jsm/webxr/VRButton.js),
alongside the normative WebXR specification. Do not copy newer addon imports
into this build without a separately reviewed version change.

Check controller target-ray versus grip space, select/squeeze events, gamepad
axes, and input loss. Keep hand tracking optional so lack of it does not block
controller-based menu use. A flat desktop overlay is not automatically visible
or interactive inside immersive VR; plan spatial rendering and hit targets.

For any selected plugin or engine, fetch its official versioned docs before
using it, including input support and dependencies. Examples, only if selected:
[Unity OpenXR](https://docs.unity3d.com/Packages/com.unity.xr.openxr@latest/),
[Unity XR Interaction Toolkit](https://docs.unity3d.com/Packages/com.unity.xr.interaction.toolkit@latest/),
and [Epic's OpenXR documentation](https://dev.epicgames.com/documentation/en-us/unreal-engine/openxr-in-unreal-engine).
These are discovery links, not dependencies of this project. Resolve the
installed version rather than building against an unspecified `latest`.

## Existing OpenWhispr integration points

Paths are relative to the repository root; inspect current contents before use.

| Need | Existing source |
|---|---|
| Hands Free dashboard and visualizer/settings entry buttons | `src/components/HandsFreeDashboard.tsx` |
| Hands free and Read back switches | `src/components/SettingsPage.tsx`, section marked `Hands free and Read back` |
| Shared Electron settings and setters | `src/stores/settingsStore.ts` |
| Helper readback controls | `src/components/settings/HelperReadbackSettings.tsx` |
| Visualizer controls and HTML source | `examples/readback-avatar/liquid-template.html` |
| Scene, audio, controls and menu modules | `examples/readback-avatar/`; follow `README.md` and the current builder's imports |
| Bundled app view (generated) and Three.js library | `src/public/readback-visualizer/` |
| Electron visualizer IPC and settings | `src/helpers/readbackVisualizer.js`, `readbackVisualizerPreload.js`, `visualizerSettings.js` |
| Authenticated external-client bridge | `src/helpers/visualizerLink.js`, `tools/vscode-voice-visualizer/README.md` |
| Separate code-derived WebXR build and runtime | `examples/readback-avatar/build-vr.cjs`, `vr-runtime.js` |
| World effects and independent panels | `examples/readback-avatar/vr-code-rain.js`, `vr-panels.js` |
| Local VR browser host and session adapter | `tools/vr-visualizer/host.cjs`, `browser-bridge.js`, `run.cjs` |
| Direct external Edge launch and project file reader | `tools/vr-visualizer/open-edge.cjs`, `Open VR in Edge.cmd`, `workspace-files.cjs` |
| VR startup, implemented controls and validation limits | `docs/VR_DEVELOPMENT.md` |
| Existing skills and Claude mirrors | `.agents/skills/`, `.claude/skills/` |

## Current implementation, October 24, 2026

`npm.cmd run vr:edge` builds a separate WebXR world from the desktop code blob's
exact Three.js r128 scene/shader sources and opens external Microsoft Edge through
fixed `msedge.exe`. The companion `tools/vr-visualizer/Open VR in Edge.cmd` runs
the same command. `npm.cmd run vr` retains manual five-minute private-link
launch in Chrome/Edge. Explicitly choose Enter VR in the external window. The desktop
app remains the speech/settings core through a separate authenticated loopback
browser adapter; the app bearer is not delivered to the page.

The latest user correction identifies VS Code's embedded browser as the launch
destination; earlier Firefox attribution is superseded without relabeling old
captures. The launcher gates embedded/no-immersive contexts before spending a
new bootstrap. Copying `/world` alone between browser contexts does not transfer pairing.
Protocol v2 keeps a bounded saved pairing per browser/host origin, validates it
before consuming another bootstrap, and sends explicit headers without cookies.

The prototype includes controller-operated visualizer sliders/palettes, idle
motion, dashboard actions and worker reset. Its third page, **World and panels**,
adds code rain on/off/density, independent read-only Codex/Claude history and a
clickable/scrolled Project explorer. Reads are confined to the launched workspace,
apply named credential/generated/dependency/state exclusions and accept UTF-8
files up to 256 KiB. Closing the menu or hiding all panels leaves a Menu reopen
handle and the companion toggle. Stable worker identities persist in
separate orbits across desktop and VR source, without an idle-expiry timer.
Recenter aligns the world to tracked head position/yaw and eye height; the
controller ray and target dot remain visible over the spatial menu. Verify those
interactions in the headset after changing them.
The full Electron Hands Free menu and spatial skill attachment picker remain
future work. Optional hand-tracking negotiation, automated tests and desktop
preview do not establish headset/hand/controller behavior or frame-time performance.
The latest focused check recorded 94 passes/no failures/one environment skip;
an isolated real Chromium run reached voice `playing` with 99 caption characters.
That does not verify the user's Edge/headset readback, which remains outstanding.
Use `docs/VR_DEVELOPMENT.md` for the current test procedure and limits.
