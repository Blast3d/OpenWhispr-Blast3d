# OpenWhispr Voice Visualizer for VS Code

Follow Piper, captions, Codex, Claude Code, Antigravity and Grok beside chat. **Dashboards → OpenWhispr** opens live Hands Free, history and settings in another tab. Click to type. Native dialogs stay on desktop.

Minimize the desktop panel or send it to tray for **Fill pane**. Otherwise scroll, **Fit entire panel** or choose **Actual size**.

### Open a task pack with your voice

With 0.2.10, matching app and voice commands enabled, say **Clanker open video skills**, **Clanker open Blender skills** or **Clanker open coding skills**. Approve links if prompted. **Mission Control → Workshop → Task tools** also filters the catalog without sending plans.

### Show the Spotify equalizer in VS Code

In Windows **Visualizer → Controls → Movement**, enable **Spotify equalizer**, set **Show equalizer in** to **Desktop and VS Code** or **VS Code only**. **Desktop only** retains the editor blob. Both views sync including Dashboards. Music visuals resume after speech. Reopen stale tabs.

### Keep Mission Control on a second monitor

Open **Mission Control** and select only its Control Panel tab. **Float Control Panel in New Window**, then drag to monitor two. Dock to group one or drag between groups. Reopening finds it.

**Open VR** reuses available hosts without Electron feed. Requires Windows Node.js and checkout. **Enter VR** in Edge.

**Dashboards** opens Brain, Tasks, Orchestrator and OpenWhispr docked, plus Usage, Contributions, Experiments and System map. Arrows switch views. Tab enters shortcuts. Close via **Dashboards**, **Visualizer** or Escape. Short panels scroll. Reduced motion skips flights. Speech continues.

## Requirements

Run this checkout with `src/helpers/visualizerLink.js` started by `main.js`. VS Code 1.95+ or Cursor runs the extension locally even under Remote/WSL.

## Install

```powershell
Set-Location tools\vscode-voice-visualizer
npm.cmd run package
if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
$extension = Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json
$package = Join-Path dist "$($extension.name)-$($extension.version).vsix"
code.cmd --install-extension $package
```

Package includes the page. Cursor uses `cursor --install-extension`. Finish dictation before reloading for updates. Remove with `code.cmd --uninstall-extension local-openwhispr.openwhispr-voice-visualizer`.

## Use

Command Palette

- **OpenWhispr: Open Voice Visualizer** uses `viewColumn`. **OpenWhispr: Open Voice Visualizer to the Side** opens beside the editor.
- **OpenWhispr: Show Voice Visualizer in the Side Bar** enables and focuses it.
- **OpenWhispr: Open Control Panel**, **OpenWhispr: Float Control Panel in New Window**, **OpenWhispr: Dock Control Panel in Main Window** and **OpenWhispr: Open VR** match above.
- **OpenWhispr: Reconnect Voice Visualizer** rereads the link. **OpenWhispr: Voice Visualizer Diagnostics** reports connection, files and page state.

**One click per tab.** Click inside new/restored tabs for current and future clips. Activation survives tab changes and app restarts until tab closure or editor reload. Placement persists. Float via **View → Move Editor into New Window** or drag to Secondary Side Bar. Status bar shows connection.

| Setting | Default and choices |
| --- | --- |
| `openwhisprVisualizer.openOnStartup` | `false`. Enable background opening |
| `openwhisprVisualizer.viewColumn` | `active`, alternatively `beside`, `one`, `two`, `three` |
| `openwhisprVisualizer.sideBarView` | `false` |
| `openwhisprVisualizer.linkFile` | Empty uses `~/.openwhispr/visualizer-link.json` |
| `openwhisprVisualizer.pagePath` | Empty uses bundled `src/public/readback-visualizer/` |
| `openwhisprVisualizer.projectRoot` | User-only. Empty infers checkout from source page, development extension or `~/openwhispr` |

## How it works

```
OpenWhispr main process           VS Code extension host                 webview tab
VisualizerLink (127.0.0.1) --HTTP--> FeedClient -> FeedState -> BridgeHost --postMessage--> shim -> page
```

- Bind `127.0.0.1` only. Save port (8220–8239), random bearer and instance ID. Require token and `Host` exactly `127.0.0.1:<port>`. Reject `Origin`. Allow saved settings, activity selection/clear and fixed dashboard selectors only. No webview executables, paths or URLs.
- Long-poll `/v1/changes`. Fetch each WAV once. `FeedState` keeps page sequences increasing across restarts. Shim maps `reconnected` to `openwhispr-visualizer-reconnected`. Refresh playback, controls and activity in place. Retry unsaved controls.
- `webviewHtml.js` inlines Three.js and font with `connect-src 'none'`. Inject `webview/shim.js` first for `postMessage`. It builds `window.openWhisprVisualizer` from `api-manifest.json`. The host intercepts argument-free `openVR()` before FeedClient. Update manifest and link together when `test/helpers/visualizerLinkDrift.test.js` detects preload changes.
- Separate `control-panel-link.json` stays outside webviews. Forward pointer/keyboard to the live renderer. Since 0.2.9, acknowledge PNG paints for region updates. Older versions allow JPEG. Idle screens slow, hidden/closed tabs stop updates and desktop bounds restore on show.

## After changing the visualizer

Run `node ui/readback-avatar/build.cjs`. Repackage with `npm run package` or set application `pagePath` to the checkout’s `src/public/readback-visualizer` (`<repo>\src\public\readback-visualizer`). Reopen **Voice Visualizer** or run **Developer: Reload Webviews**. Bridge changes require repackaging and reinstall.

## Troubleshooting

- Disconnected? Start updated OpenWhispr. Both tabs retry automatically. **Reconnect** forces retry.
- No speech motion? Click once. Check **Diagnostics** for `audioContexts: ["running"]` and last clip in `delivered.playback`.
- Missing page? `npm run sync-page` then repackage, or set `pagePath`.

## Tests

From the repository root

```powershell
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/visualizerLink.test.js test/helpers/visualizerLinkDrift.test.js "test/vscode-visualizer/*.test.js"
```
