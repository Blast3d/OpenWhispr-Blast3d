---
name: pimax-pcvr-development
description: "Guides VR and PCVR feature development for OpenWhispr on Jacob's Pimax Dream Air SLAM, Pimax EVO/OpenPort, and SBoys3 CustomHeadsetOpenVR driver (OpenXR, WebXR, SteamVR, headset input, in-headset 3D skill menus, VR buttons/sliders). Load current headset, API, driver, and plugin docs before coding. Not for: 2D desktop Control Panel (openwhispr-unified-workspace), hands-free STT (openwhispr-hands-free-maintenance), or authoring Agent Skills (lean-skill-authoring / self-skill-writing)."
---

# Pimax PC VR Development

Jacob uses a **Pimax Dream Air SLAM with a Windows PC**, confirmed October 24,
2026. It uses inside-out tracking; his setup does not use Lighthouse base
stations. Use this as the default development target rather than asking which
headset or tracking edition he uses again. Discover the actual controllers,
installed runtime, and software exposure of hand tracking when needed.

His reported software stack is **Pimax EVO with developer mode / Pimax
OpenPort enabled, plus SBoys3's CustomHeadsetOpenVR driver**. He also calls
the developer-access app "Hub"; its precise identity/version is unverified.
Preserve this stack as the integration target rather than substituting stock
Pimax Play instructions. Installed software versions and live enabled state
have not been independently checked.

## Load the documentation when VR work starts

Read [references/official-docs.md](references/official-docs.md). Open the current
Pimax setup/compatibility documentation and OpenXR registry, then fetch the
specific API and plugin pages needed for the requested feature. The registry
links the complete core and extension specifications; load relevant sections
or individual reference pages instead of putting the entire manual in context.

Also read [references/pimax-evo-sboys3.md](references/pimax-evo-sboys3.md) for
this default stack: it maps EVO/OpenPort documentation and the driver's actual
configuration, status, native SDK, and input interfaces. Follow the installed
driver version, not an older announcement's headset-support list. OpenPort is
a display/plugin integration mode; its name does not establish a TCP port or
public REST API. Internal Tauri commands are not cross-application APIs.

For library APIs, use Context7 when available and follow its primary-source
links; use the official site or maintainer repository when it lacks coverage.
Match documentation and examples to the installed library/SDK version. Record
the sources and versions that informed the implementation. If a source is
unavailable, identify that gap and use its official source repository or index.

WebXR is the browser API; OpenXR is the native API/runtime interface. SteamVR,
Pimax Play/EVO, and the SBoys3 OpenVR driver occupy different software layers.
An OpenVR driver is not itself an OpenXR runtime; check the active runtime and
browser path. Start by checking whether the existing Three.js visualizer can
serve the task through WebXR; choose a native OpenXR application or engine
plugin when requirements justify it. Do not assume Electron or a VS Code
webview exposes immersive WebXR because an ordinary browser can.

## Inspect the existing application first

Use the source map in the reference before adding controls or a new bridge.
Read current code and project guidance; preserve the working desktop view,
approved visual effects, readback audio, and caption timing. Modify visualizer
source modules/templates and use their builder rather than editing only the
generated bundled page. Verify the bundled Three.js revision before using
modern addons; a library upgrade is a separate implementation choice.

Keep the existing authenticated loopback bridge local. A PC VR browser runs
on the PC, so this target does not inherently require exposing it on the LAN.
Check the actual browser origin, authentication, and secure-context contract
before designing a browser adapter; do not weaken the bridge to make it connect.

## Carry forward the requested VR interface

These are **requested features, not an implemented menu**:

- Access the Electron Hands Free settings and visualizer controls inside VR
  as buttons, switches, and sliders backed by their existing state/actions.
- Show skills in a spatial menu with sideways scrolling. Support controller
  pointing/selecting and thumbstick scrolling; support hand pointing, pinch
  selection, and dragging when the complete input path exposes them.
- Give a selected skill a clear state. Inspect how skills are discovered and
  attached to agent requests before wiring a picker: a skill file supplies
  instructions; it is not itself an Electron setting or executable action.
- Keep targets steady during interaction, separate scrolling from activation,
  expose slider values, and retain controller input when hands are unavailable.

Share settings validation, persistence, and dependency rules with the desktop
controls. Reflect acknowledged backend state and save failures; avoid a second
VR-only copy that drifts from the Electron app.

## Check capabilities and validate the real path

For WebXR, check `navigator.xr` and `isSessionSupported('immersive-vr')`, and
test actual session entry. Treat hand tracking as optional; verify negotiated
session features and `XRInputSource.hand`. For native OpenXR, enumerate runtime
extensions and inspect system support and active interaction profiles before
using hand/eye tracking or vendor extensions. Headset hardware support does
not establish availability through a particular runtime, browser, or plugin.

Verify both-eye rendering, comfortable scale, input focus/loss, sideways scroll
without accidental selection, slider drag/release, persistence, and session
exit/re-entry. Keep speech playback single and synchronized. Automated tests
or an emulator establish only those checks; report headset rendering, input,
performance, and audible readback as unverified until tested on the Dream Air.
