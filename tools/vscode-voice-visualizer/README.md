# OpenWhispr Voice Visualizer for VS Code

Docks the OpenWhispr "liquid code" voice visualizer inside VS Code (or Cursor) as an editor tab, so it
can sit in the same tab group as your Claude Code or Codex chat. It follows the running app live:
Piper readback (spikes, nucleus and flying subtitles), Codex, Claude Code, Antigravity and Grok activity, and your saved
controls. Choose **Dashboards → OpenWhispr** or run **OpenWhispr: Open Control Panel**
to use the full desktop control panel in a neighboring editor tab. Hands Free,
dictation history and settings all use the same running OpenWhispr session.
Click inside the panel to interact or type. **Fill pane** follows the editor
split. With the desktop panel minimized or in the tray, the active tab lays
out its controls at the new width. With the desktop panel visible, scroll to
reach its edges. Choose **Fit entire panel** for an overview or **Actual size**
for native-scale controls. Native file pickers and operating-system
permission prompts appear on the desktop. Closing the tab stops its frame updates.

### Show the Spotify equalizer in VS Code

On Windows, open **Visualizer → Controls → Movement**, enable **Spotify equalizer**
and set **Show equalizer in** to **Desktop and VS Code** or **VS Code only**.
**Desktop only** keeps the voice blob in the editor. Changing the setting in
either window applies to both, including the Dashboards view. Music resumes
visually after readback. If a tab predates an update to the page, close just
that tab and run **OpenWhispr: Open Voice Visualizer** to load the new controls.

### Keep Mission Control on a second monitor

1. Run **OpenWhispr: Open Control Panel** and select **Mission Control**.
2. Select only the Control Panel tab. Click **Float Control Panel in New Window**
   on the editor title bar. Drag the resulting VS Code window onto your second
   monitor and maximize or snap it there.
3. To bring it back, click **Dock Control Panel in Main Window** on the floating
   tab. This moves the tab into the first editor group. You can also drag it
   into any group.

The floating window follows the same OpenWhispr session. Opening the panel again
reveals it in its current group. Keep the desktop panel minimized or in the tray
and select **Fill pane** to let Mission Control adapt to the other monitor.

Press **Open VR** in the visualizer to open the VR world in Edge, then choose
**Enter VR** there. The Command Palette also has **OpenWhispr: Open VR**. The
shortcut reuses a running VR host when available and works independently of the
Electron feed. It needs the OpenWhispr checkout and installed Windows Node.js.

Press **Dashboards** to lift shortcuts from the blob into steady clickable
positions around it. Shortcuts cover Brain, Orchestrator, Usage, Tasks,
Contributions, Experiments, System map, and OpenWhispr. Tasks, Brain (Memory),
and Orchestrator open in the docked control panel. OpenWhispr reveals the same
tab. Press **Dashboards** again, **Visualizer**, or Escape to fold the
buttons back into the blob. Arrow keys move between the view buttons; Tab moves
into the shortcuts. Reduced motion skips the flying transition, and short panels
use a scrollable layout. Readback continues while the menu is open.

The page is the same bundled visualizer the app opens in its own window
(`src/public/readback-visualizer/`), unchanged. The extension only replaces the Electron preload
bridge with a `postMessage` bridge.

## Requirements

- OpenWhispr running from this repository, restarted after the visualizer link was added
  (`src/helpers/visualizerLink.js`, started from `main.js`). Without it the tab shows
  "The OpenWhispr connection is unavailable" and reconnects by itself once the app is up.
- VS Code 1.95 or newer, or Cursor. The extension runs on the local machine even in Remote/WSL windows.

## Install

```powershell
cd tools\vscode-voice-visualizer
npm run package                     # copies the built page into media/page and builds dist\*.vsix
code --install-extension dist\openwhispr-voice-visualizer-0.2.5.vsix
```

Use `cursor --install-extension` for Cursor. Reload the window afterwards. To uninstall:
`code --uninstall-extension local-openwhispr.openwhispr-voice-visualizer`.

## Use

| Command (Command Palette) | What it does |
| --- | --- |
| **OpenWhispr: Open Voice Visualizer** | Opens (or reveals) the tab in the group set by `viewColumn` |
| **OpenWhispr: Open Control Panel** | Opens or reveals the live OpenWhispr control panel beside the visualizer |
| **OpenWhispr: Float Control Panel in New Window** | Moves the selected Control Panel tab into a separate VS Code window |
| **OpenWhispr: Dock Control Panel in Main Window** | Returns the selected floating tab to the main window |
| **OpenWhispr: Open VR** | Opens the VR world in Edge; choose Enter VR in that page |
| **OpenWhispr: Open Voice Visualizer to the Side** | Opens it beside the current editor |
| **OpenWhispr: Show Voice Visualizer in the Side Bar** | Turns on the side-bar view and focuses it |
| **OpenWhispr: Reconnect Voice Visualizer** | Re-reads the link file and reconnects now |
| **OpenWhispr: Voice Visualizer Diagnostics** | Link state, page files, and what each open page reports |

**One click per tab.** VS Code does not let a webview start audio until you have clicked inside
it, so a freshly opened (or restored) tab shows *"Click once to let the visualizer follow readback
audio"*. Click anywhere in the tab once; the globule then follows every clip, including the one
already playing, until the tab is closed or VS Code reloads. Switching to other tabs does not
undo it, and neither does an OpenWhispr restart: a tab that could not reach the app refreshes its
state in place when the link returns instead of reloading, so it keeps the click.

Drag the tab next to your chat tabs; VS Code remembers where it was and restores it after a reload.
**View → Move Editor into New Window** floats it. The side-bar view can be dragged into the
Secondary Side Bar if your chats live there. A status bar item shows the connection while a
visualizer is open.

| Setting | Default | Meaning |
| --- | --- | --- |
| `openwhisprVisualizer.openOnStartup` | `false` | Open the tab when VS Code starts, without taking focus |
| `openwhisprVisualizer.viewColumn` | `active` | `active`, `beside`, `one`, `two` or `three` |
| `openwhisprVisualizer.sideBarView` | `false` | Show the side-bar view as well |
| `openwhisprVisualizer.linkFile` | empty | Link file path; empty means `~/.openwhispr/visualizer-link.json` |
| `openwhisprVisualizer.pagePath` | empty | Folder with the built page; empty means the copy bundled in the extension |
| `openwhisprVisualizer.projectRoot` | empty | Checkout for Open VR; inferred from the configured source page, development extension, or `~/openwhispr`. User settings only. |

## How it works

```
OpenWhispr main process           VS Code extension host                 webview tab
VisualizerLink (127.0.0.1) --HTTP--> FeedClient -> FeedState -> BridgeHost --postMessage--> shim -> page
```

- **Link.** On startup the app writes `~/.openwhispr/visualizer-link.json` (port, random bearer token,
  instance id) and listens on `127.0.0.1` only, ports 8220-8239. It refuses requests without the
  token, any request carrying an `Origin` header (browsers always send one), and any `Host` other than
  `127.0.0.1:<port>`, so web pages cannot reach it. It only reads the visualizer's state; the
  writable parts are the same as in the visualizer window (save controls, pick or clear an activity
  conversation, open the dashboard or a named workspace dashboard). Workspace
  launch commands run in the app and accept fixed selectors, with no arbitrary
  executable, path, or URL supplied by the webview.
- **Feed.** The extension long-polls `/v1/changes` and fetches each clip's WAV once. The app restarts
  its sequence numbers on every launch and the page ignores packets that are not newer, so
  `FeedState` gives the page its own ever-increasing numbers. The tab keeps working across app
  restarts without reloading. A page with a failed call (for example one opened before the app
  started) gets a `reconnected` message when the link connects; the shim turns it into the window
  event `openwhispr-visualizer-reconnected`, and the page reloads playback, saved controls and both
  activity panels in place and resends control changes that failed meanwhile.
- **Page.** At load, `webviewHtml.js` inlines Three.js and the font, replaces the page's
  Content-Security-Policy with one that still allows no network access (`connect-src 'none'`), and
  injects `webview/shim.js` before any page script. The shim builds `window.openWhisprVisualizer`
  from `api-manifest.json`, plus the local `openVR()` action. Open VR is intercepted
  by the extension host before FeedClient forwarding; it accepts no paths, URLs
  or arguments from the page.
- **Drift guard.** `test/helpers/visualizerLinkDrift.test.js` fails if the preload's bridge gains or
  loses a member without the link and `api-manifest.json` following. When that happens, update
  `src/helpers/visualizerLink.js` and `api-manifest.json` together.

The control-panel tab displays the desktop renderer's live image and sends its
pointer and keyboard events to that renderer. The extension host reads a separate
`control-panel-link.json` beside the visualizer link. It keeps that credential
out of both webviews. Start the updated version of OpenWhispr to make this link
available. The tab retries automatically when the app starts or reconnects.

## After changing the visualizer

For a local checkout used as the main app, set the application-level
`openwhisprVisualizer.pagePath` setting to that checkout's
`src/public/readback-visualizer` directory. The VS Code tab then reads the same
built page as the app, instead of a separate copy inside the installed extension.
After rebuilding, close and reopen **Voice Visualizer** to load the updated page;
the rest of VS Code can stay open. Changes to the extension's bridge code still
require packaging and installing the extension.

Rebuild the page (`node ui/readback-avatar/build.cjs`), then either repackage
(`npm run package`) or, while iterating, set `openwhisprVisualizer.pagePath` to
`<repo>\src\public\readback-visualizer` and run **Developer: Reload Webviews**.

## Troubleshooting

- **"OpenWhispr is not running..." / status bar shows a disconnect icon.** Restart OpenWhispr from
  this repository. **Reconnect** forces an immediate retry.
- **The globule does not react to speech.** Click inside the tab once (see *One click per tab*).
  **Diagnostics** should then show `audioContexts: ["running"]`; `delivered.playback` shows the last
  clip the page received, which separates "nothing arrived" from "audio still locked".
- **A blank or explanatory page.** The bundled page is missing. Run `npm run sync-page` and
  repackage, or set `pagePath`.

## Tests

```powershell
node --require ./test/helpers/harness/blockBrowserLaunch.cjs --import tsx --test test/helpers/visualizerLink.test.js test/helpers/visualizerLinkDrift.test.js "test/vscode-visualizer/*.test.js"
```

Run from the repository root.
