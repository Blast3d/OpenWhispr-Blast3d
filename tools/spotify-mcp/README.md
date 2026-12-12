# Spotify playback from OpenWhispr

Open Spotify Desktop on the Windows PC and select a track. In OpenWhispr say
`Clanker switch to codex`. With a Codex chat that has loaded the Spotify MCP,
dictate “What is playing on Spotify?”, “Pause Spotify”, “Resume Spotify”,
“Next track on Spotify”, or “Previous track on Spotify”. Submit the dictation
as usual. These are requests to the selected agent. OpenWhispr's own
`Clanker pause` pauses dictation.

The server controls the Windows media session owned by Spotify. Playback
uses the current track and queue. It runs on demand over stdio and needs no
Spotify account token. The OpenWhispr Codex target uses the local Codex MCP
configuration. The separate Orchestrator gateway has its own worker configuration.

To install from the OpenWhispr checkout in PowerShell with Python 3.13:

```powershell
$spotifyEnv = Join-Path $env:LOCALAPPDATA 'OpenWhispr\spotify-mcp-venv'
py -3.13 -m venv $spotifyEnv
$spotifyPython = Join-Path $spotifyEnv 'Scripts\python.exe'
& $spotifyPython -m pip install -r tools/spotify-mcp/requirements.txt
$spotifyServer = (Resolve-Path tools/spotify-mcp/server.py).Path
codex mcp add spotify -- $spotifyPython $spotifyServer
```

Open a fresh Codex session if the current one has already loaded its tools.
Use `codex mcp get spotify` to inspect the registration and
`codex mcp remove spotify` to remove it.
