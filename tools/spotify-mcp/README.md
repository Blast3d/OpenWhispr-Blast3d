# Spotify playback from OpenWhispr

PowerShell at repo root

```powershell
$spotifyEnv = Join-Path $env:LOCALAPPDATA 'OpenWhispr\spotify-mcp-venv'
py -3.13 -m venv $spotifyEnv
$spotifyPython = Join-Path $spotifyEnv 'Scripts\python.exe'
& $spotifyPython -m pip install -r tools/spotify-mcp/requirements.txt
& $spotifyPython -I -X utf8 tools/spotify-mcp/server.py --voice status
```

Select a track in one Spotify Desktop session. Say **Clanker** then resume Spotify, pause Spotify, next track on Spotify, previous track on Spotify or “what is playing on Spotify?” `Clanker pause` pauses dictation.

Optional Codex MCP (tokenless stdio, separate from Orchestrator)

```powershell
$spotifyServer = (Resolve-Path tools/spotify-mcp/server.py).Path
codex mcp add spotify -- $spotifyPython $spotifyServer
```

New chat — `Clanker switch to codex`. Submit without Clanker. Inspect `codex mcp get spotify` or remove `codex mcp remove spotify`.
