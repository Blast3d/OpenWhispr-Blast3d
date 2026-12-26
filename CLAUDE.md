# OpenWhispr technical reference

Start with [AGENTS.md](AGENTS.md), [lead replies](docs/lead-responses.md), the [current handoff](CLAUDE_HANDOFF.md) and [user manual](docs/USER_MANUAL.md). Follow the [collaboration workflow](docs/AI_ORCHESTRATION.md) for startup and validation.

## Architecture Overview

### Core Technologies

Electron with context isolation, React 19, TypeScript, Vite, Tailwind v4, shadcn/ui and Radix. Local history uses better-sqlite3. Speech routes include whisper.cpp, Parakeet via sherpa-onnx and OpenAI. FFmpeg ships via ffmpeg-static. Check [package.json](package.json). **Use Node 24 (.nvmrc and CI) for lockfile changes.**

### Local Orchestrator workspace

[WorkspacePanel](src/components/WorkspacePanel.tsx) passes page, bounds and theme through `setWorkspaceView` to [WorkspaceDashboards](src/helpers/workspaceDashboards.js), which hosts a sandboxed WebContentsView on desktop and docked panels. [WorkspaceService](src/helpers/workspaceService.js) starts/reuses the Python viewer. Orchestrator owns routes, Brain and team policy. Verify [voice gateway](src/helpers/orchestratorTarget.js) admission and playback independently. See [setup and task plans](docs/USER_MANUAL.md#orchestrator-workspace).

### Key Architectural Decisions

URL routing shares React across the draggable always-on-top dictation overlay and normal Control Panel. Main owns IPC and SQLite. Preload isolates renderer access. For embeddings and fbank, `src/helpers/onnxWorkerClient.js` lazily starts `src/workers/onnxWorker.js` in an isolated utility process. Native failure rejects pending requests and triggers backoff. Stop on `will-quit`.

## File Structure and Responsibilities

### Main Process Files

`main.js` initializes managers. `preload.js` exposes `window.electronAPI`.

### Native Resources (resources/)

- `windows-key-listener.c` hooks keys. `windows-mic-listener.c` monitors WASAPI sessions.
- `windows-system-audio-helper.c` captures all render endpoints excluding OpenWhispr's process tree on Windows 10 2004+. Use Chromium display-media loopback on failure or mid-session `capture_silent` despite metered output. Windows/Linux stdout carries 24 kHz mono s16le, stderr carries JSON lines.
- `macos-mic-listener.swift` monitors CoreAudio process/device activity. `macos-globe-listener.swift` handles Fn/Globe. Compiled tools live in `bin/`.

### Helper Modules (src/helpers/)

**Desktop.** Start at `ipcHandlers.js`, `windowManager.js` and `windowConfig.js`. Helpers cover dragManager, menuManager, tray, debugLogger, devServerManager, clipboard, environment, database and audioManager. On macOS only dockManager owns Dock visibility. Report explicit panel transitions including tray, menu, deep link, activate and ready-to-show. Window show/hide can mean occlusion. Never let dictation hide resurrect the icon. Test dockPolicy.

**Startup.** `autoStart.js` handles settings and `syncAutoStartEntry()` during initializeCoreManagers. See platform rules below. After cleanup-app, autoStartPolicy removes `--hidden` and cold-start links for relaunch-app. Detached waiters reopen `$APPIMAGE` or `$PORTABLE_EXECUTABLE_FILE` from disk after temporary mounts disappear. Dev quits only. Defer to Squirrel for pending macOS updates.

**Hotkeys.** hotkeyManager owns dictation, voiceAgent, translation and meeting slots. Defaults are Globe on macOS and Control+Super elsewhere. Try F8/F9 fallback and report failures via IPC. Linux uses `@homebridge/dbus-native`. kdeShortcut detects KDE via XDG_CURRENT_DESKTOP, converts to Qt keys and uses KGlobalAccel setShortcut/doRegister and globalShortcutPressed. See GNOME and Hyprland below.

**Calendars.** googleCalendarManager and microsoftCalendarManager share oauthLoopbackFlow PKCE on ephemeral 127.0.0.1 and calendarSyncInterval with 30 s focus throttle. On 410 resync fully, pruning stale events but retaining note links.

- Google REST uses a 10 s socket timeout. Retire fixed-window syncToken after one day to maintain 31-day availability within 33-day lookahead.
- Microsoft Graph uses 38-day calendarView/delta, expiring after seven days. Backfill recurring stubs once per series via `GET /me/calendars/{calendarId}/events/{id}` for shared calendars. On failure shorten TTL to ten minutes.
- appleCalendarManager consumes EventKit snapshots from macos-calendar-listener. apple_calendars rows signal connection. In shared calendar_events, suppress Apple duplicates matching REST title and slot. Scope reminder reset keys by provider.

**CLI.** `cliBridge.js` binds 127.0.0.1 ports 8200–8219 with bearer in `~/.openwhispr/cli-bridge.json`. `POST /v1/transcribe` accepts a file path only. Call approveAudioPath before IPCHandlers.transcribeLocalFile. `GET /v1/transcribe/models` returns download state and default from localTranscriptionModels.js using prewarm settings.

### React Components (src/components/)

`src/App.jsx` handles dictation. ControlPanel hosts history, SettingsPage and TranscriptionModelPicker/LocalModelPicker. OnboardingFlow uses `onboarding/flow.ts` with onboardingSessionV2 and routes by auth, policy and mode. For returning pre-Gizmo users, postMigrationDetector checks `.bundle-migrated` in userData. PostMigrationOnboarding reuses PermissionsSection for mic, Accessibility and System Audio.

### React Hooks (src/hooks/)

- useAudioRecording controls capture. useAssistantPanel owns conversation and pending commands. useLiveTranscriptPanel buffers preview IPC and measures before reveal.
- useMainWindowSizeOwner prioritizes panel → menu → toast → pill → base and handles error handoff. useWindowResizeCompensation masks split native bounds updates.
- useMainProcessNotifications surfaces fallback/correction toasts. See useClipboard, useDialogs, useHotkey, useLocalStorage, usePermissions, useSettings and useWhisper for their respective APIs.

### Services

ReasoningService handles named commands. Implement InferenceProvider from `src/services/ai/inferenceProviders/types.ts` and register in adjacent index.ts. `settingsStore.ts` resolves provider/model fallbacks through `selectResolvedLLMConfig(state, scope)`. See `src/config/inferenceScopes.ts` for dictationCleanup, dictationAgent, noteFormatting and chatIntelligence.

### whisper.cpp Integration

`whisper.js` uses `resources/bin/whisper-cpp-{platform}-{arch}` with system fallback (`brew install whisper-cpp`). Hugging Face GGML downloads live in `~/.cache/openwhispr/whisper-models/`.

### NVIDIA Parakeet Integration (via sherpa-onnx)

`parakeet.js` manages models in `~/.cache/openwhispr/parakeet-models/`. `parakeetServer.js` runs sherpa-onnx. Prewarm via `LOCAL_TRANSCRIPTION_PROVIDER=nvidia`. Persist provider on start/stop. Windows download rewrites imports with `scripts/lib/pe-imports.js` to avoid old System32 DLL (#2054). afterPack requires `ow-onnxrt.dll` and rejects `onnxruntime.dll`.

| Registry model                      | Approximate size             | Behavior                                                                               |
| ----------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------- |
| `parakeet-tdt-0.6b-v3`              | 680 MB                       | 25 languages                                                                           |
| `parakeet-unified-en-0.6b`          | 631 MB                       | English                                                                                |
| `nemotron-speech-streaming-en-0.6b` | 632 MB                       | Online English                                                                         |
| `nemotron-3.5-asr-streaming-0.6b`   | 650 MB                       | Online, 15 languages, auto                                                             |
| `cohere-transcribe-03-2026`         | 1.7 GB download, 2.7 GB disk | Offline cohere, 14 languages, one per server start. Restart on change. Segment at 30 s |

`scripts/download-sherpa-onnx.js` supplies platform/arch binaries including sherpa-onnx-ws (offline default) and sherpa-onnx-online-ws (registry runtime online). Merge results in parakeetWsResult.js.

Online capture streams worklet PCM even with preview off. Stop commits clean flush without re-decoding. `finish()` extends on arriving results and flags truncation. Failed stream or unclean flush uses `transcribe-local-parakeet` full recording on one stream, splitting only very long files for memory. Online preview replaces via showTranscriptionPreview. Offline/fallback appends 1.5 s chunks via appendTranscriptionPreview. Test parakeetOnlineStream with mock websocket.

### Local Semantic Search (Qdrant + MiniLM)

Agent `search_notes` uses searchNotesTool.ts cloud → local semantic → FTS5. Manual search is separate. `db-semantic-search-notes` merges parallel FTS5 and cosine hits via reciprocal rank fusion (K=60, cosine threshold 0.3). After SQLite changes schedule _asyncVectorUpsert/_asyncVectorDelete via vectorIndex.js.

qdrantManager launches `resources/bin/qdrant-{platform}-{arch}` on ports 6333–6350. Under `~/.cache/openwhispr/` use qdrant-data or qdrant-data-dev. localEmbeddings uses 384-dimensional all-MiniLM-L6-v2 with `onnxruntime-node`. Check `embedding-models/all-MiniLM-L6-v2/model.onnx` (~22 MB). Restore missing downloads with `npm run download:qdrant` and `npm run download:embedding-model`.

### Build Scripts (scripts/)

- `download-*.js` covers whisper-cpp, llama-server, nircmd, Windows listeners, sherpa-onnx, qdrant, minilm and brand-fonts. `lib/download-utils.js` handles release lookup, retry, ZIP, platform/arch arguments and optional GITHUB_TOKEN.
- Use `build-globe-listener.js`, `build-macos-mic-listener.js` or `build-windows-key-listener.js` for local compilation. `run-electron.js` configures dev launch.

## Key Implementation Details

### 1. FFmpeg Integration

Use bundled `app.asar.unpacked/node_modules/ffmpeg-static/`.

### 2. Audio Recording Flow

Hotkey → MediaRecorder chunks → Blob → ArrayBuffer → IPC → temporary file → processing → delete. For offline Whisper, Parakeet/Orukeet and Cohere, pcmTap.js captures 16 kHz mono from mic open including pre-roll, capped at four minutes. Send WAV to avoid post-stop decode. Preserve WebM for history, long recordings and cloud.

### 3. Local Whisper Models (GGML format)

Tiny ~75 MB, base ~142 MB (balanced), small ~466 MB, medium ~1.5 GB, large ~3 GB and turbo ~1.6 GB.

### 4. Database Schema

```sql
CREATE TABLE transcriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
  original_text TEXT NOT NULL,
  processed_text TEXT,
  is_processed BOOLEAN DEFAULT 0,
  processing_method TEXT DEFAULT 'none',
  agent_name TEXT,
  error TEXT
);
```

### 5. Settings Storage

localStorage uses whisperModel, useLocalWhisper, language, agentName, reasoningModel, reasoningProvider, hotkey, hasCompletedOnboarding and customDictionary. Persist non-secret LOCAL_TRANSCRIPTION_PROVIDER and PARAKEET_MODEL via `saveAllKeysToEnvFile()`.

[EnvironmentManager](src/helpers/environment.js) loads SECRET_KEYS into process.env. [secretCrypto](src/helpers/secretCrypto.js) prefers keychain master key then Electron safeStorage. Keep `userData/secure-keys/` and profile `.env` out of logs and patches. Incomplete migration or unavailable encryption can leave plaintext secrets.

### 6. Language Support

Read `src/config/languageRegistry.json` via `src/utils/languageSupport.ts`. Check per-engine flags and auto detection. Pass Whisper language via `-l`.

### 7. Agent Naming System

Persist name in localStorage and database. ReasoningService detects “Hey [AgentName]”. stripAgentAddress removes the address before standalone assistant streaming. Selected text routes to in-place editing where configured.

### 8. Model Registry Architecture

Use [modelRegistryData.json](src/models/modelRegistryData.json) for cloudProviders, localProviders and capabilities. ModelRegistry.ts builds REASONING_PROVIDERS for pickers. providerDefaultModel.ts uses the first model when defaultModel is absent. Remap via `src/config/retiredCloudModels.ts`. modelManagerBridge.js downloads `{baseUrl}/{hfRepo}/resolve/main/{fileName}`. llama-server `--jinja` uses embedded GGUF templates.

### 9. API Integrations and Updates

OpenAI `https://api.openai.com/v1/responses` uses input and typed output arrays. Respect supportsTemperature restrictions for newer GPT, o-series and Claude. Anthropic uses main IPC for CORS, alias IDs and no thinking parameters. Direct renderer Gemini handles thinking and MAX_TOKENS, with 2,000 token minimum for 3.1 Pro. Check registry and authorization before selecting any model.

### 10. System Settings Integration

IPC open-microphone-settings and open-sound-input-settings use macOS `x-apple.systempreferences:` or Windows `ms-settings:privacy-microphone` and `ms-settings:sound`. open-accessibility-settings is macOS only. open-login-items-settings targets macOS Login Items or Windows `ms-settings:startupapps`. Linux MicPermissionWarning offers sound only. Use pavucontrol manually.

### 11. Debug Mode

`--log-level=debug` or `OPENWHISPR_LOG_LEVEL=debug` records audio, levels, FFmpeg and reasoning stages under app data. Packaged Windows suppresses terminal output unless `--console-logs` and needs debug to persist INFO.

### 12. Windows Push-to-Talk

windowsKeyManager starts windows-key-listener.exe (SetWindowsHookEx/WH_KEYBOARD_LL). Require every modifier before KEY_DOWN/KEY_UP → windows-key-listener:key-down/key-up. CommandOrControl/Ctrl, Option/Alt and Shift map to VK_CONTROL, VK_MENU and VK_SHIFT. Build workflow `.github/workflows/build-windows-key-listener.yml` publishes windows-key-listener-v* releases. Fall back to tap if unavailable.

### 13. Custom Dictionary

[DictionaryView](src/components/DictionaryView.tsx) uses useSettings. [Settings store](src/stores/settingsStore.ts) syncs customDictionary between localStorage and SQLite. audioManager supplies hints including whisperServer prompt. Verify actual recognition.

### 14. GNOME Wayland Global Hotkeys

Enable GlobalShortcutsPortal fallback. gnomeShortcut registers gsettings under `/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/openwhispr/`. dbus-send invokes Toggle at `com.openwhispr.App`, `/com/openwhispr/App`. Convert CommandOrControl+Shift+Space to `<Control><Shift>space` and backtick to grave. get-hotkey-mode-info returns isUsingGnome, isUsingHyprland and isUsingNativeShortcut. Native toggle hides activation mode and forces tap. Fall back to globalShortcut/X11 when available.

### 15. Hyprland Wayland Global Hotkeys

hyprlandShortcut detects HYPRLAND_INSTANCE_SIGNATURE then XDG_CURRENT_DESKTOP. Require hyprctl on PATH. Re-register ephemeral `hyprctl keyword bind "ALT, R, exec, dbus-send --session ..."` at startup. Remove via `hyprctl keyword unbind "ALT, R"`. Use GNOME's Toggle service. Convert Control+Super to `CTRL, Super_L` and CommandOrControl+Shift+Space to `CTRL SHIFT, space`. Tap only.

### 16. Meeting Detection (Event-Driven)

MeetingDetectionEngine combines MeetingProcessDetector, AudioActivityDetector and CalendarReminderScheduler. A running app alone never prompts. Use process context for aggregate audio and auto-end. macOS subscribes to workspace notifications. Windows/Linux poll every 30 s via shared processListCache (ps-list, five-second TTL).

- macOS excludes com.apple.CoreSpeech. CAPABILITY PID can prompt alone. AGGREGATE needs known meeting app to avoid playback false positives. Retry PID every 30 s. Log capability and propagate attributed. Missing binary pauses audio prompts. Restart crashes with 5–60 s backoff. Retain calendar and auto-end silence fallback.
- Windows IAudioSessionManager2 excludes current app and helper PIDs in JS. Linux uses `pactl subscribe`. Both can fall back to polling.
- Fire calendar reminders one minute early. Join via meetingJoinUrl.js opens link and starts note. Link imminent/current events. Gate independently with notifyCalendarReminders and notifyMeetingDetection.
- Use one protected always-on-top MeetingNotificationCard with translated detected, starting and underway variants. Replace older prompts. Suppress while recording and wait 2.5 s after dictation. Suppress detection throughout active meetings. REST sync backs off 2→4→8 min up to 30, resetting on success.

### 17. Voice Assistant Hotkey

Opt in under Settings → Hotkeys with cross-slot validation. Persist VOICE_AGENT_KEY/voiceAgentKey through update-voice-agent-hotkey and get-voice-agent-key. Use GNOME ToggleVoiceAgent, KDE KGlobalAccel or globalShortcut. `voiceAgent` toggles via sendToggleVoiceAgent → toggle-voice-agent → useAudioRecording → setVoiceAgentRequested(true). Reset on other starts. dictationRouting.js bypasses wake word and cleanup.

**Delivery.** Safely replace selection through dictationAgent when reachable. Otherwise quote selection in panel. For auto-paste, capture editable nonterminal caret without selection using native probes and opaque deliverySessionId. Verify again via paste-at-captured-target (assistantResponseDelivery.ts and selectionManager.js). On change, use panel and copy for manual paste if enabled. Cancelled and empty responses never paste or copy.

**Panel.** AssistantPanel.tsx attaches to protected pill. Esc cancels thinking or collapses. Copy confirms for six seconds. Empty stream settles as agentMode.chat.emptyResponse. Typed or spoken follow-ups stay in panel. Store in agent_conversations for Control Panel. Chat uses RAG, dictionary, notes, calendar, web and clipboard. Inject snippet triggers, fetch bodies via get_snippet and write update_dictionary/update_snippets through settings store. resolveChatStreamingInference uses dictationAgent/dictationAgentVision with panel fallback to chatIntelligence. Typed Control Panel/note/container chat uses chatIntelligence.

**Onboarding.** Optional hotkey and mail demo after Notes run headlessly via useOnboardingAssistantDemo with tools and screenshot. onboarding-demo-event emits processing → replying/tool → success.

**Screen Context** defaults off (voiceAgentScreenContext). Protect overlay and start beginScreenContextCapture asynchronously on keypress. screenContextCapture.js uses desktopCapturer on cursor display. macOS requires Screen Recording approval. Skip Wayland. Await consumeScreenContext up to three seconds. Encode original JPEG at ≤1568 px with quality 82→70→55 then resize to 1024 px. Drop above 1.5 MB. Require BYOK supportsImages and supportsVision at request time. Cloud chat attachment pending. Omission must not fail command.

Keep screenshot only in renderer memory for one request. Never persist, log or retain history. Log hasScreenContext only. IPC uses capture-screen-context, check-screen-recording-access, request-screen-recording-access, open-screen-recording-settings and screen-context-set-enabled. Run `node --test test/helpers/dictationRouting.test.js test/helpers/screenContextCapture.test.js`.

### 18. Meeting Transcription: Echo, Duplicate, and Segment Pipeline

- meetingEchoLeakDetector correlates mic/system across 0–500 ms in 5 ms steps for clean_local, suspected_render_bleed and double_talk. meetingMicGate uses RMS, peak and system lookback. IPC applies send/zero when streaming and send/skip locally.
- meetingMicHoldback holds risky mic finals, drops duplicates and retracts racing entries. IPC emits meeting-transcription-segment partial/final/retract. meetingSegmentReducer.ts sorts timestamps, retracts exact matches and keeps per-source partials. meetingRecordingStore.ts applies results. Keep mintSegmentId/decorateFinal free of store writes.
- Use `test/helpers/harness/pcmFixtures.js` (24 kHz), matching module tests, meetingRecordingStoreImports, openaiRealtimeStreaming, tinfoilRealtimeStreaming and realtimeTokenProviders. Change characterization pins deliberately, including session.update and disconnect commits.

## Development Guidelines

### Internationalization (i18n) — REQUIRED

Use react-i18next `useTranslation()`, feature keys and `{{variable}}` interpolation for every UI string. Update all `src/locales/{lang}/translation.json` files (ar, de, en, es, fr, it, ja, pt, ru, zh-CN, zh-TW). Preserve brands, technical terms, formats and shared fullPrompt. Translate cleanupPrompt, translatePrompt, dictionarySuffix and screenContextSuffix per locale. Update CURRENT_DEFAULT_PROMPT_HASHES in `src/config/retiredPrompts.js` on default prompt changes.

### Image and Icon Assets — REQUIRED

Import raster art from src/assets (onboarding-* prefix) and brand marks from src/assets/icons. Root-relative paths break packaged file URLs. Use `src/components/icons/` only. Extend nucleo-map.json and run `node scripts/sync-nucleo-icons.js`. Avoid direct lucide-react or machine-local imports.

Use lossless WebP for edges/alpha (`cwebp -lossless -z 9 -alpha_q 100 in.png -o out.webp`). Reserve lossy for photos. Author at exactly 2× CSS dimensions. Bake transparent corners once. Set CSS-sized width/height, `decoding="async"` and `draggable={false}`. Decorative art needs `alt="" aria-hidden="true"`. Describe unique information. Check JS for inlined `data:image/webp;base64,` below 4 KB.

Licensed Yowza Latin (--font-family-sans) and Yowza Soft (--font-family-display) stay uncommitted. download-brand-fonts.js fetches private OpenWhispr/brand-assets into ignored src/assets/fonts/yowza during predev:main/prebuild. src/brandFonts.ts falls back to Noto Sans unless release CI requires BRAND_FONTS_REQUIRED=1.

### Adding New Features

- IPC changes span ipcHandlers.js, preload.js and src/types/electron.ts. Settings span useSettings.ts and SettingsPage.tsx. Follow TypeScript src/components/ui patterns.
- Initialize new src/helpers managers in main.js. For sidecars add downloader and prebuild scripts. Spawn with `detached: process.platform !== "win32"`. Immediately call `sidecarPidFile.write(name, child.pid)`, clear via `sidecarPidFile.clear(name)` on close and add EXPECTED_BINARY_FRAGMENTS in sidecarReaper.js. Register once via `sidecarRegistry.register(name, () => manager.stop())` in registerSidecars() instead of another will-quit handler.

### Testing Checklist

Choose affected checks using the [validation ladder](docs/AI_ORCHESTRATION.md#validation-ladder). Isolate failure data and processes.

- [ ] Local/cloud, input devices, Whisper binary and models, names and uncommon dictionary words.
- [ ] Global hotkeys, clipboard, Windows compound keys, GNOME/Hyprland tap-only UI.
- [ ] Meeting detection mode, recording suppression and cooldown.
- [ ] Verify Qdrant startup. Search “financial forecast” against “quarterly revenue projections” via agent. Stop only isolated test Qdrant and verify FTS5 fallback.

### Common Issues and Solutions

- Check permissions, levels, executable FFmpeg, temporary files, engine and downloads. For meeting detection inspect event-driven/polling logs, macOS capability and `npm run compile:native`, Windows prebuild:win mic listener or Linux pactl (pulseaudio-utils/pipewire-pulse).
- Package unsigned via `npm run pack` with CSC_IDENTITY_AUTO_DISCOVERY=false. Use `npm run download:whisper-cpp` or `npm run download:whisper-cpp:all`. Keep Node 24 via `nvm exec 24 npm install` to preserve CI `npm ci` compatibility.

### Platform-Specific Notes

- **macOS.** AppleScript paste requires Accessibility. Grant microphone access. Sign with Apple Developer and notarize. Whisper supports arm64/x64. SMAppService registration may require Login Items approval. Use wasOpenedAtLogin for tray launch because openAsHidden is ineffective on 13+.
- **Windows.** NSIS, x64 Whisper, native guarded paste and PowerShell/nircmd where supported. Build key listener with Visual Studio Build Tools or MinGW-w64. Login Run entry uses AppUserModelId and `--hidden`. Match read/write args. Check executableWillLaunchAtLogin because openAtLogin misses Task Manager disablement. installer.nsh removes Run and StartupApproved values only on uninstall.
- **Linux.** AppImage and x64 Whisper. linuxAutostart writes `$XDG_CONFIG_HOME/autostart/open-whispr.desktop` using $APPIMAGE before mounted execPath. Compare full Exec including `--hidden`. Preserve Hidden=true and X-GNOME-Autostart-enabled=false. Repair moved binaries outside dev only. Respect startMinimized separately.
- **Linux paste.** X11/XWayland uses linux-fast-paste (XTest) then xdotool. Hyprland tries wtype before sendshortcut. Sway/wlroots uses wtype. GNOME/KDE uses RemoteDesktop portal keysyms. Fall back to uinput/ydotool with ydotoold and layout-safe Shift+Insert. Detect terminals for Ctrl+Shift+V. Otherwise copy with manual instructions.

## Performance Considerations

Budget model memory, 10 MB audio IPC and five-minute process timeouts. Clean temporary files. Share process cache and use event-driven detection with platform fallbacks.

## Security Considerations

Keep context isolation enabled. Expose minimum IPC. Validate caller, input and paths in main. Disable Node integration in embedded Workspace and restrict navigation to verified local origin. See [settings storage](#5-settings-storage).
