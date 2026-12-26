## Phase 3 review addendum

- The screen-share-protected panel strips wake words. Selections edit in place.
- `shouldUseStreaming` preserves BYOK realtime through managed `batch` bootstrap.
- Unset `VOICE_AGENT_KEY` inherits `CHAT_AGENT_KEY`.
- BYOK Anthropic chat sets `anthropic-dangerous-direct-browser-access: true`. Dictation retains IPC.
