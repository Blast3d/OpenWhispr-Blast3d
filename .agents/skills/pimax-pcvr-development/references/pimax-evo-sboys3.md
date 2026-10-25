# Pimax EVO, OpenPort, and SBoys3 integration

## Jacob's reported setup

Confirmed by the user on October 24, 2026: Dream Air SLAM, inside-out tracking,
Pimax EVO, developer-mode Pimax OpenPort enabled, and the SBoys3 third-party
CustomHeadsetOpenVR driver. He also refers to "Hub" for developer access;
identify that app's actual name/path/version before using a Hub-specific API.
No installed versions, local driver directories, or live settings were
independently inspected in this documentation update.

Pimax describes EVO as its own separate experimental client. SBoys3's driver
is community-developed, and Pimax documents the OpenPort integration route.
Treat OpenPort as a display-pipeline/plugin capability, not evidence of an
open network listener or a general headset REST API.

## Primary documentation

| Source | Use |
|---|---|
| [Pimax EVO introduction](https://store.pimax.com/blogs/blogs/introducing-pimax-play-evo) | EVO's relationship to mainline Pimax Play, experimental features, and OpenPort purpose. Its initial headset-support list is dated. |
| [Pimax's SBoys3 setup guide](https://store.pimax.com/blogs/blogs/sboys3-native-steamvr-driver-setup-guide) | The EVO OpenPort/import/launch route and driver setting descriptions. Check UI steps against the installed build. |
| [SBoys3 repository and README](https://github.com/sboys3/CustomHeadsetOpenVR) | Maintainer instructions, configuration, build constraints, and available source. |
| [Driver releases](https://github.com/sboys3/CustomHeadsetOpenVR/releases) | Version-specific compatibility and changes. The 1.3.0 release notes explicitly add Pimax SLAM support through EVO. This is not Jacob's verified installed version. |

## Source interfaces inspected

Quick source inspection used commit
[`4f2582674a4500814425e460c5e40f3a06843e48`](https://github.com/sboys3/CustomHeadsetOpenVR/tree/4f2582674a4500814425e460c5e40f3a06843e48).
Recheck against the installed release before implementation; these are source
contracts and integration candidates, not an implemented OpenWhispr adapter.

| Source at that snapshot | Integration evidence |
|---|---|
| [Config.h](https://github.com/sboys3/CustomHeadsetOpenVR/blob/4f2582674a4500814425e460c5e40f3a06843e48/CustomHeadsetOpenVR/src/Config/Config.h) | Native configuration definitions and defaults; read these before mapping driver sliders/toggles. |
| [GUI JSON types](https://github.com/sboys3/CustomHeadsetOpenVR/blob/4f2582674a4500814425e460c5e40f3a06843e48/CustomHeadsetGUI/src/app/services/JsonFileDefines.ts) | `Settings`, `DriverInfo`, headset identifiers, and fields for resolution, FOV, eye/hand tracking, and passthrough. |
| [GUI service directory](https://github.com/sboys3/CustomHeadsetOpenVR/tree/4f2582674a4500814425e460c5e40f3a06843e48/CustomHeadsetGUI/src/app/services) | `paths.service.ts`, `JsonSettingServiceBase.ts`, `driver-setting.service.ts`, and `driver-info.service.ts` show path resolution, file watching, settings saves, and status consumption. |
| [GUI Tauri bindings](https://github.com/sboys3/CustomHeadsetOpenVR/blob/4f2582674a4500814425e460c5e40f3a06843e48/CustomHeadsetGUI/src-tauri/src/lib.rs) and [command implementations](https://github.com/sboys3/CustomHeadsetOpenVR/blob/4f2582674a4500814425e460c5e40f3a06843e48/CustomHeadsetGUI/src-tauri/src/js_api.rs) | Internal GUI commands for platform/process checks, launching, and compositor restart. They require the GUI's Tauri host and are not exported HTTP endpoints. |
| [Pimax launcher](https://github.com/sboys3/CustomHeadsetOpenVR/blob/4f2582674a4500814425e460c5e40f3a06843e48/CustomHeadsetGUI/src/app/services/pimax-launcher.service.ts) | Distinct OpenPort/SteamVR and legacy launch paths. Do not copy the legacy repeated `pi_server.exe` termination sequence into OpenWhispr. |
| [SLAM driver](https://github.com/sboys3/CustomHeadsetOpenVR/blob/4f2582674a4500814425e460c5e40f3a06843e48/CustomHeadsetOpenVR/src/Headsets/PimaxSlam.cpp) | SLAM headset/controller poses and OpenVR input mapping. The inspected controller driver reports an Oculus Touch profile; bind actual reported profiles rather than physical product names. |
| [Native helper sources](https://github.com/sboys3/CustomHeadsetOpenVR/tree/4f2582674a4500814425e460c5e40f3a06843e48/CustomHeadsetOpenVR/src/Helpers) | Locate `PimaxCommon`, `PimaxHandTracking`, `PimaxCamera`, and `EyeTrackingOutput` when tracing native capabilities; inspect their implementation before claiming an exposed API. |
| [Pinned third-party dependencies](https://github.com/sboys3/CustomHeadsetOpenVR/blob/4f2582674a4500814425e460c5e40f3a06843e48/.gitmodules) | Includes Valve OpenVR and `mbucchia/PVR`. Follow the exact submodule revision for native SDK integration; this is not proof of a supported public EVO SDK. |

## Candidate file integration

The GUI resolves `settings.json`, `info.json`, `gui-settings.json`,
`diagnostic.json`, and a `Distortion` directory. The Windows neutral build uses
`%APPDATA%\CustomHeadset`; its Pimax-vendor build uses
`%APPDATA%\Pimax\CustomHeadset`. These are source-derived candidates, not
verified local locations. Determine the active build before reading/writing.

Start a future adapter with read-only capability/status discovery.
`info.json` includes `driverVersion`, `connectedHeadset`, `defaultSettings`,
resolution information, and optionally `steamvrRoot`. Check freshness and
runtime state; a file left on disk does not prove an active headset session.

The GUI watches configuration files and merges defaults when reading.
Its types include `dreamAir` settings and optional SLAM hand-tracking,
passthrough, and recenter controls. These are driver settings, separate from
OpenWhispr's settings. Before enabling edits from VR, match the installed
schema, preserve unrelated/unknown keys and custom profiles, avoid competing
writes with the GUI, and verify actual application of each setting. A file
save alone does not prove a runtime setting changed or a restart is unnecessary.

No public REST/WebSocket control API was established by this quick inspection.
For any proposed EVO/Hub API, find its maintained documentation or exact source
contract first; do not invent endpoints or infer one from the word OpenPort.
For a native integration, separate application OpenXR/OpenVR APIs from driver
and PVR implementation details. Check what survives the full
EVO/OpenPort -> SBoys3 -> SteamVR -> OpenXR/WebXR path, especially hand input.

Documentation work does not require launching, upgrading, registering, or
restarting drivers, switching runtimes, or changing the user's working setup.

## Current application entry

The October 24, 2026 prototype uses the existing PC runtime/browser path from
a separate WebXR world; it does not call an invented EVO/Hub service or modify
SBoys3 configuration. Start it with `npm.cmd run vr`, open the printed private
link within five minutes, then choose Enter VR manually. See
`docs/VR_DEVELOPMENT.md` in the repository root for the actual source map and
acceptance checks. No Dream Air headset, controller, hand-input or performance
result is implied by its source/build/HTTP tests.
