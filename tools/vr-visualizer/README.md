# OpenWhispr VR browser host

This separate PCVR entry uses the generated Three.js VR world and the same
OpenWhispr scene, shader and readback source as the desktop visualizer. It does
not embed a desktop window or stream a video of the desktop view.

Start the normal OpenWhispr development app, then run from the repository root:

```powershell
npm.cmd run vr:edge
```

The command builds the VR page, starts a loopback-only host on an available
port, and directly opens external Microsoft Edge through its fixed executable.
[Open VR in Edge.cmd](<Open VR in Edge.cmd>) runs the same command. Use
`npm.cmd run vr` to print a private launch link for manual Chrome/Edge opening
within five minutes.
The page exchanges that one-time link for a local pairing, removes the fragment,
then opens `/world`. A valid saved pairing can be refreshed or reopened in the
same browser without another link. The launcher checks a saved pairing before
trying to spend a bootstrap link again.
Enter VR from the world's explicit button when the browser/runtime supports it.
The earlier world appearance/recenter/pointer checks do not verify the latest
launch, panel and readback changes in the user's headset.

The latest reported launch opened VS Code's embedded browser. Use external Edge
for the headset. Embedded viewers and contexts without immersive VR support are
gated before pairing and offer **Open in Microsoft Edge** with the original full
address. A different browser profile still needs fresh pairing; `/world` alone
does not carry credentials. Earlier captures with other browser labels remain
historical evidence, not confirmation of this corrected launch route.

Options:

- `--no-build`: use the already generated VR page.
- `--quiet`: print the host port and private launch-file location without the URL.
- `--edge`: open the private link in external Microsoft Edge on Windows, bypassing
  the system default/embedded browser. This is what `npm.cmd run vr:edge` uses.
- `--open`: explicitly open the launch URL in the Windows default browser.
  Choose `--edge` or `--open`, not both. Without either flag launch is manual.
  A VR session is never started automatically.

Launch information is written beneath ignored `output/vr-visualizer/<instance>/`.
The new directory is restricted to the current Windows account (or mode 0700 on
POSIX); the file uses mode 0600. The link is private and expires after five minutes.
After host shutdown or session expiry, run the launcher again for a fresh link.
The five-minute limit applies to creating a pairing; an already valid saved
pairing can reopen its original address after that limit.
Stop the host with Ctrl+C. Recording starts only when you select **Record VR**.
No second audible Piper stream, headset runtime switch, driver modification or
LAN listener is introduced.

## Record video with sound

Select **Record VR** in the spatial menu or on the PC companion page. The button
changes to **Stop recording**, with a red recording indicator and elapsed time.
The recording includes the SteamVR left-eye view, all application playback audio
(including OpenWhispr), and the Windows default recording microphone. Your
microphone's Windows mute and routing still apply. Select **Stop recording** to
save an H.264/AAC MP4 under `output/vr-recordings/`; the UI shows its filename.
Leaving VR or closing the page stops the capture. A disconnected page has a
15-second heartbeat grace period. Each recording has a 30-minute maximum.

The normal Windows launcher builds the native helpers when their source changes,
using the installed Visual Studio C++ Build Tools. For a manual rebuild, run
`npm.cmd run vr:recorder:build`. `--no-build` uses the current generated page and
binaries. Missing tools, unavailable microphone/headset or failed audio capture
produce an error rather than a silently video-only recording. Recording uses a
separate process-loopback instance; meeting capture settings stay independent.

`createHost({pageDir, linkFile, client})` in `host.cjs` exposes `start()`, `stop()`
and `getLaunchInfo()` for development and HTTP fixtures. `start()` returns private
launch data; callers should print only the port/path when logging. An instance
is single-lifecycle: create a new host after stopping it.

The Node host reuses the VS Code feed lifecycle and sequence remapping, with
bounded discovery/HTTP reads. The desktop app's bearer remains server-side.
Protocol v2 uses a separate session token and proof in bounded origin-scoped
localStorage. Every private request supplies both fixed headers with
`credentials: 'omit'`; cookies are neither required nor accepted as authentication.
Both values are browser-readable, so they are not independent factors and do not
retain the former HttpOnly credential separation. The desktop app's bearer is
never stored there. The server still enforces its 30-minute idle and eight-hour
absolute limits, and logout invalidates the pairing. Another host instance does
not accept an old pairing.
All APIs enforce exact Host, same-origin request context and session checks.
Only fixed existing visualizer methods and assets are exposed. The existing
desktop link continues to reject browser Origin headers and has no CORS change.
Mutations are sent once and are never blindly replayed by this host or bridge.
Existing visualizer controls retain their own current-intent reconnect behavior.

The world has four menu pages: visualizer controls, dashboards, World and panels,
and Play and browser. Close keeps a Menu handle for reopening, with a companion toggle beside
Enter VR. World and panels exposes code-rain on/off/density, independent read-only
Codex/Claude history and a clickable Project explorer. Hide all panels leaves
the reopen handle. Explorer listings/UTF-8 reads are workspace-confined, exclude
named credential/generated/dependency/state paths, and cap files at 256 KiB.
See [VR development](../../docs/VR_DEVELOPMENT.md) for controls and source limits.

Play and browser provides a live Firefox panel with grip movement/resizing and
Dock/Undock, plus a fixed-plane Space Invaders mode controlled by right-hand
movement and trigger. Firefox capture is bounded to 1280 pixels wide and eight
requests per second. It operates only on the verified Firefox HWND/PID; closing
the surface releases capture without closing Firefox. Actual background input
and HMD performance remain experimental acceptance checks.

Checks:

```powershell
node --test test/helpers/vrVisualizerHost.test.js
```

These are HTTP/source fixtures, not browser automation or proof of headset
rendering. They do not launch a browser or enter VR.
The integrated focused check recorded 94 passes, zero failures and one environment
skip. A separate real Chromium run observed playing voice state and a 99-character
caption; actual user Edge/headset readback remains unverified.
