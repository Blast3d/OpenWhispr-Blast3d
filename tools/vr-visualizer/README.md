# OpenWhispr VR browser host

Start the OpenWhispr development app. From the repository root run

```powershell
npm.cmd run vr:edge
```

[Open VR in Edge.cmd](<Open VR in Edge.cmd>) also runs `npm.cmd run vr:edge`, which builds the WebXR scene, starts a loopback host on a free port and opens external Edge. For manual Chrome/Edge launch use `npm.cmd run vr`.

- `--edge` bypasses default and embedded browsers on Windows. `--open` chooses the Windows default. Pick at most one.
- `--quiet` prints port and launch-file path only.
- `--no-build` uses existing page and binaries.

Keep the full link private. Ignored `output/vr-visualizer/<instance>/` restricts access to the Windows account (POSIX directory 0700, file 0600). Pair once within five minutes. VS Code’s embedded browser or unsupported contexts offer **Open in Microsoft Edge** before pairing.

Valid saved pairing in that browser profile and origin takes priority even after link expiry. Pairing removes the fragment before opening `/world`. That path carries no credentials. Relaunch for expired sessions, new profiles or stopped hosts. Select **Enter VR** explicitly. Ctrl+C stops the host. No driver change, runtime switch or duplicate Piper playback.

## Record video with sound

Select **Record VR** in VR or on PC. A red indicator and timer show capture. **Stop recording** saves the named H.264/AAC MP4 in `output/vr-recordings/`. VR exit, page closure, 15-second heartbeat loss or 30 minutes ends capture.

Capture the SteamVR left eye, application playback including OpenWhispr, and default Windows mic. Mute and routing persist. Separate process loopback preserves meeting settings. Missing tools, mic, headset or audio capture raise errors. Windows Visual Studio C++ Build Tools rebuild changed helpers. Force with `npm.cmd run vr:recorder:build`.

**Host contract.** In `host.cjs`, `createHost({pageDir, linkFile, client})` exposes `start()`, `getLaunchInfo()`, `stop()`. Log port/path only. Recreate after stopping. Reuse VS Code feed sequencing and bounded discovery/HTTP reads.

Protocol v2 sends both fixed headers with `credentials: 'omit'`. Browser-readable token and proof share bounded origin-scoped localStorage. These are not independent factors. Cookies cannot authenticate. Pairing expires after 30 idle minutes or eight hours total and never transfers to another host instance. Logout invalidates pairing. Check exact Host, origin and session. Fixed methods/assets only. Desktop bearer stays server-side. Desktop link rejects Origin with unchanged CORS. Send mutations once. Controls retain current-intent reconnect.

See [VR development](../../docs/VR_DEVELOPMENT.md) for menu, workers, dashboards, rain, history and gameplay. Workspace explorer allows UTF-8 ≤256 KiB, excluding credentials, generated, dependencies and state. Firefox targets verified HWND/PID only, ≤1280 px and eight requests/second. Hiding stops capture without closing Firefox.

```powershell
node --test test/helpers/vrVisualizerHost.test.js
```

HTTP/source fixtures never launch VR. Earlier integrated checks passed 94, skipped one. Isolated Chromium showed playing and 99 caption characters. Verify Edge/headset readback, input, panels and performance live.
