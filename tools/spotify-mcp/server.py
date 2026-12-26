"""Control the local Windows Spotify player through MCP or a single voice action."""

import asyncio
import sys
from typing import Literal

from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager


SPOTIFY_IDS = {"spotify.exe", "spotify", "spotifyab.spotifymusic_zpdnekdrzrea0!spotify"}
Action = Literal["play", "pause", "next", "previous"]


async def spotify_session():
    manager = await GlobalSystemMediaTransportControlsSessionManager.request_async()
    sessions = [s for s in manager.get_sessions() if s.source_app_user_model_id.casefold() in SPOTIFY_IDS]
    if not sessions:
        raise ValueError("Open Spotify Desktop and select a track on this PC to start a media session.")
    if len(sessions) > 1:
        raise ValueError("Windows reports multiple Spotify sessions. Close the extra player and try again.")
    return sessions[0]


async def spotify_status() -> dict[str, str]:
    """Read Spotify Desktop's playback state and the selected track on this PC."""
    async with asyncio.timeout(8):
        session = await spotify_session()
        media = await session.try_get_media_properties_async()
        return {
            "state": session.get_playback_info().playback_status.name.lower(),
            "title": media.title or "",
            "artist": media.artist or "",
            "album": media.album_title or "",
        }


async def spotify_playback(action: Action) -> str:
    """Play or resume the selected track, pause, skip to the next track or go to the previous one."""
    try:
        async with asyncio.timeout(8):
            session = await spotify_session()
            info = session.get_playback_info()
            state = info.playback_status.name.lower()
            if (action, state) in {("play", "playing"), ("pause", "paused")}:
                return f"Spotify is already {state}."
            controls = info.controls
            enabled, request = {
                "play": (controls.is_play_enabled, session.try_play_async),
                "pause": (controls.is_pause_enabled, session.try_pause_async),
                "next": (controls.is_next_enabled, session.try_skip_next_async),
                "previous": (controls.is_previous_enabled, session.try_skip_previous_async),
            }[action]
            if not enabled:
                raise ValueError(f"Spotify currently has {action} disabled for this session.")
            if not await request():
                raise ValueError(f"Spotify declined the {action} request.")
            return f"Spotify accepted the {action} request."
    except TimeoutError:
        raise ValueError("Spotify timed out. Check spotify_status before repeating a playback command.") from None


async def voice_response(action: str) -> str:
    try:
        if action == "status":
            info = await spotify_status()
            track = " by ".join(part for part in (info["title"], info["artist"]) if part)
            return f"Spotify is {info['state']}. {track}".strip()
        if action in ("play", "pause", "next", "previous"):
            return await spotify_playback(action)
        raise ValueError("Unknown Spotify action.")
    except ValueError as error:
        return str(error)
    except TimeoutError:
        return "Spotify did not respond in time."


if __name__ == "__main__" and sys.argv[1:2] == ["--voice"]:
    print(asyncio.run(voice_response(sys.argv[2] if len(sys.argv) == 3 else "")))
else:
    # Keep the single-action path independent of MCP startup and its event loop.
    from mcp.server.fastmcp import FastMCP
    from mcp.types import ToolAnnotations

    mcp = FastMCP("Spotify Desktop")
    mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))(spotify_status)
    mcp.tool()(spotify_playback)

    if __name__ == "__main__":
        mcp.run(transport="stdio")
