# Troubleshooting

For this Windows fork check [recovery](docs/USER_MANUAL.md#recovery-and-troubleshooting), [Home/Away audio](docs/USER_MANUAL.md#home-and-away-audio) and [pending live checks](CLAUDE_HANDOFF.md).

## Quick Diagnostics

Compare `uname -m` with `node -p "process.arch"`. Check `which whisper` or `which whisper-cpp`, then `ffmpeg -version`.

## Common Issues

### Architecture Mismatch (Apple Silicon)

If x86_64 Node crashes on arm64, reinstall native Node and run `npm ci` with the existing lockfile. Rebuild.

### Microphone Permission Issues

- macOS — System Settings → Privacy & Security → Microphone. Enable OpenWhispr or use **Grant Access** or **Open Microphone Privacy**.
- Windows — **Open Privacy Settings**. Allow microphone access for apps and OpenWhispr.
- Linux — select input with `pavucontrol`.

### Empty Transcriptions

For blank history or “you”, check permission, active input and sound level. Try another hotkey, then onboarding. Back up a suspected stale `~/.cache/whisper` before resetting it.

### FFmpeg Not Found

Run `npm ci` for source installs or reinstall the packaged app. Check Defender quarantine.

### Electron Failed to Install Correctly

Check Node 24 (`node -v`) and installation scripts (`npm config set ignore-scripts false` for a trusted checkout). Run `npm rebuild electron`. If needed unset `ELECTRON_SKIP_BINARY_DOWNLOAD` and run `npm install`.

### whisper.cpp Issues

Use the bundled binary or `npm run download:whisper-cpp` from source. Alternatives include `brew install whisper-cpp` or a [Linux build](https://github.com/ggml-org/whisper.cpp). Back up `~/.cache/openwhispr/whisper-models` before clearing damaged models. Cloud processing sends audio off device.

CUDA/Vulkan startup failure triggers CPU retry and a notice. Disable GPU in the transcription model picker if needed.

### Wayland Clipboard Issues (Linux)

XWayland paste may appear successful while native apps receive nothing. Install `wl-clipboard` and restart.

| Distribution | Clipboard | PipeWire |
| --- | --- | --- |
| Debian/Ubuntu | `sudo apt install wl-clipboard` | `sudo apt install pipewire libpipewire-0.3-0` |
| Fedora/RHEL | `sudo dnf install wl-clipboard` | `sudo dnf install pipewire pipewire-libs` |
| Arch | `sudo pacman -S wl-clipboard` | `sudo pacman -S pipewire` |

Clipboard order is `wl-copy` → `navigator.clipboard` → X11. Use `wtype` on wlroots/Sway, then `hyprctl dispatch sendshortcut` on Hyprland. `ydotool` needs `ydotoold`. GNOME/KDE use the RemoteDesktop portal. Revoking `~/.cache/openwhispr/portal-paste-token` prompts again. Paste manually if automation fails.

### Linux System Audio PipeWire Issues

For mic-only meetings, install PipeWire above, start its user service, sign out and back in, restart OpenWhispr and transcribe again. It monitors the default sink without a screen picker.

### Meeting Transcription Issues

Enable detection, check the Realtime API key and confirm Zoom, Teams or FaceTime is running. Start manually from the overlay during Focus/DND. On macOS enable Screen Recording, restart and check Google Calendar integration.

On Windows 10 2004+, `windows-system-audio-helper.exe` uses WASAPI process loopback across outputs without a prompt. Failure or silent capture despite active output meters triggers Chromium fallback on the default output only. Look for `Windows system audio helper captured only silence, switching to renderer loopback`. “Continuing with microphone only” means system capture failed. Check helper logs.

### Voice Assistant Issues

Verify **Settings → AI Models → Chat**, key and hotkey. Invoke by hotkey or pill. The Voice Assistant toggle gates selection edits. Auto-paste requires stable writable focus. Otherwise the field stays untouched and the answer appears on the pill and clipboard. For local models check download and llama-server. Reduce model size for Metal memory errors.

### Windows-Specific Issues

- Invisible window? Check tray, `OpenWhispr.exe --log-level=debug`, then `OpenWhispr.exe --disable-gpu`.
- Check permissions, quarantine and cloud firewall rules. Parakeet’s `sherpa-onnx-ws-win32-x64` uses `127.0.0.1` but binds all interfaces. Cancel the network prompt for local use. All-users installs block outside access. Per-user or portable installs may prompt once.
- A full reset deletes settings and history. Back up both folders before uninstalling. Only for an intentional reset, run these after uninstall, then reinstall.

```batch
rd /s /q "%APPDATA%\OpenWhispr"
rd /s /q "%LOCALAPPDATA%\OpenWhispr"
```

## Enable Debug Mode

See [DEBUG.md](DEBUG.md). Windows logs live in `%APPDATA%\OpenWhispr\logs\`.

## Getting Help

[Report issues](https://github.com/OpenWhispr/openwhispr/issues) with OS, version, reproduction steps, diagnostics and redacted logs.
