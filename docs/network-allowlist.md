# Network Allowlist

Desktop outbound TLS on port 443. Use HTTPS unless WSS is specified.
No inbound firewall rule is needed for these services.

## Required by default

OpenWhispr Cloud uses `api.openwhispr.com` for transcription, sync, reasoning,
settings and usage, plus `auth.openwhispr.com` for Better Auth sign-in and
refresh. GitHub updates, where enabled, use `github.com` and
`objects.githubusercontent.com`.

## Required for streaming transcription

Allow all four WSS hosts for Cloud unless pinned to a provider.

- `api.deepgram.com` for Deepgram.
- `api.openai.com` for OpenAI Realtime, also HTTPS.
- `streaming.assemblyai.com` for AssemblyAI, plus HTTPS token exchange.
- `generativelanguage.googleapis.com` for Gemini Live, plus HTTPS batch.

## Required for local model downloads

Cloud-only installs can skip these downloads.

- `huggingface.co`, `cdn-lfs.huggingface.co` and `cdn-lfs-us-1.huggingface.co`
  serve Whisper GGML, Parakeet, GGUF and embedding weights.
- `github.com` and `objects.githubusercontent.com` supply sherpa-onnx,
  llama.cpp, whisper.cpp and Qdrant binaries.

## Required for Google Calendar (optional feature)

Authorize via `accounts.google.com`, exchange/revoke via `oauth2.googleapis.com`,
read events/lists via `www.googleapis.com` and redirect via `openwhispr.com`
at `/auth/desktop-callback`.

## Required for URL audio import (optional feature)

Upload contacts public HTTPS hosts from pasted audio/video URLs. Private/internal
addresses are rejected. YouTube metadata via bundled yt-dlp uses `www.youtube.com`,
`youtube.com`, `youtu.be`, `m.youtube.com` or `music.youtube.com`. Media uses
`*.googlevideo.com`.

## BYOK provider hosts (only if configured)

Enable only selected providers.

- OpenAI transcription/reasoning uses `api.openai.com`.
- Azure Foundry/OpenAI transcription uses the configured resource under
  `*.cognitiveservices.azure.com`, `*.openai.azure.com` or `*.services.ai.azure.com`.
- Anthropic, Groq and Mistral use `api.anthropic.com`, `api.groq.com` and
  `api.mistral.ai` respectively.
- Gemini uses the streaming and batch protocols above.
- Tinfoil fetches attestation from `atc.tinfoil.sh` and checks the embedded
  sigstore root locally. Allow HTTPS/WSS `*.tinfoil.sh` for dynamic inference
  and transcription endpoints such as `inference.tinfoil.sh` and `router.infN.tinfoil.sh`.
- Deepgram dictation/notes use WSS `api.deepgram.com` without upload/retry.
  Settings checks HTTPS `/v1/models`.
- AssemblyAI uses WSS `streaming.assemblyai.com` with HTTPS `/v3/token` for
  short-lived credentials. Settings checks `api.assemblyai.com` at `/v2/transcript`.
- OpenRouter reasoning fetches `openrouter.ai` `/api/v1/models` even without a key.

## Notes

Electron honors system proxies and PAC. Avoid IP pinning because providers
change addresses. On minimal Linux set `NODE_EXTRA_CA_CERTS` to the trusted
CA bundle if needed.

- `ENOTFOUND` or `Could not resolve host` suggests DNS filtering.
- `ECONNREFUSED`, `Connection refused` or `ETIMEDOUT` warrants a firewall check.
- `CERT_HAS_EXPIRED` or `UNABLE_TO_VERIFY_LEAF_SIGNATURE` warrants checking
  certificates and TLS interception trust.

## How to test

Use the affected network. Any HTTP status including `401` demonstrates
reachability only.

```sh
# OpenWhispr Cloud reachability
curl -v https://api.openwhispr.com/api/health

# Streaming providers
curl -v https://api.deepgram.com/v1/projects
curl -v https://api.openai.com/v1/models
curl -v https://streaming.assemblyai.com/v3/token
curl -v https://generativelanguage.googleapis.com/v1beta/models

# Model downloads (only if local mode is in use)
curl -v -I https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin
```
