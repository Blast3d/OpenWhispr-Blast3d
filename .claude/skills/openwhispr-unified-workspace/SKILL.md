---
name: openwhispr-unified-workspace
description: "Guides debugging and changes to OpenWhispr control-panel rendering, docking, capture, and input across its three surfaces (desktop ?panel=true, docked WebContentsView, and VS Code openwhispr.controlPanel tab). Not for: hosted API or CLI use (openwhispr-integrations), hands-free STT/TTS tuning (openwhispr-hands-free-maintenance), activity watcher readback (openwhispr-agent-watchers), or VR (pimax-pcvr-development)."
---

# OpenWhispr Unified Workspace

Keep all three surfaces attached to the same main-process behavior:
- Desktop Control Panel: `?panel=true`.
- Docked `WebContentsView`: `src/helpers/workspaceDashboards.js`.
- VS Code tab: `openwhispr.controlPanel` (`tools/vscode-voice-visualizer/src/controlPanelTab.js` host, `tools/vscode-voice-visualizer/webview/controlPanel.js` webview).

## Lifecycle & Input Invariants
- Windows docking moves the view to a hidden, never-shown `BaseWindow` host when the desktop panel is hidden or minimized; keep its content size synced on resize and never require showing the desktop panel to dock.
- Guard `isDestroyed()` on `owner`, `ownerContents`, `controlPanelWindow`, `keyboardContents`, and `dragContents` before removing listeners or routing input.
- In `src/helpers/controlPanelSurface.js`, clear `dragContents` on `onDetach`, the 10-second idle timer, and failed `pointer/down` `sendCommand` — never inside `releaseInput()` (mid-drag wheel switches rely on preserving `dragContents`).
- On `render-process-gone`, call `clearDockedViewport` alongside `invalidate()` so replacement renderers re-apply Chromium device emulation.
- Keep `controlPanelTab.js` frame deduplication keyed on `(instance, data, width, height)` and keep `sendInputs()` single-loop owned through `finally` across `reset()` and `reconnect()`.

## Loopback Auth (`src/helpers/visualizerLink.js`)
- Bind only to `127.0.0.1` (ports `8220–8239`) and reject requests carrying `Origin` headers.
- Keep separate 256-bit Bearer tokens for `visualizer-link.json` and `control-panel-link.json`; never log or expose token contents.

## Focused Verification
- Capture, dragging, crash recovery: `test/helpers/controlPanelSurface.test.js`.
- Dock hosting & hidden `BaseWindow`: `test/helpers/workspaceDashboards.test.js`.
- Shared Electron rendering: `test/helpers/workspaceControlPanelRendering.test.js`.
- VS Code extension transport & webview: `test/vscode-visualizer/controlPanelTab.test.js`, `test/vscode-visualizer/controlPanelWebview.test.js`.

Report which surfaces were exercised and which remain unverified. Preserve unrelated dirty `feat/unified-workspace` changes.
