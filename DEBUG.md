# Debug Mode

Start with [recovery](docs/USER_MANUAL.md#recovery-and-troubleshooting) and the [handoff](CLAUDE_HANDOFF.md).

## Enable Debug Logging

### Option 1: Command Line

```bash
# macOS
/Applications/OpenWhispr.app/Contents/MacOS/OpenWhispr --log-level=debug

# Windows
OpenWhispr.exe --log-level=debug
```

### Option 2: Environment File

Set `OPENWHISPR_LOG_LEVEL=debug` in `.env` and restart.

## Log File Locations

Find `.env` and `logs/debug-*.log` under your platform’s folder.

- macOS — `~/Library/Application Support/OpenWhispr/`
- Windows — `%APPDATA%\OpenWhispr\`
- Linux — `~/.config/OpenWhispr/`

## What Gets Logged

Check FFmpeg, recording levels, Whisper, IPC, agent streams, meeting detection, Realtime sessions, calendar sync, playback and retention.

## Common Issues

### "No Audio Detected"

`maxLevel < 0.01` means quiet input. Check the mic for `Audio appears to be silent`, paths for `FFmpeg not available`.

### Transcription Fails

Inspect `Whisper stderr:`, nonzero exit codes and invalid JSON (`Failed to parse Whisper output`).

### Permission Issues

Check `Microphone Access Denied` and FFmpeg’s `isExecutable: false`.

## Sharing Logs

Reproduce once. Redact speech, replies, paths and settings. Share only relevant excerpts. Never publish contacts, credentials or `.env`.

## Disable Debug Mode

Remove `--log-level=debug` and `OPENWHISPR_LOG_LEVEL`.
