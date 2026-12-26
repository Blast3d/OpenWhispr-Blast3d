# Custom ASR shim for OpenWhispr

## How it works

A local shim adapts incompatible vendor APIs (400/501 errors). The shim accepts `/audio/transcriptions` and `/v1/audio/transcriptions`, transcodes audio and converts replies to OpenAI JSON.

```text
OpenWhispr  --multipart audio-->  shim (localhost:8765)  --vendor format-->  ASR API
OpenWhispr  <--{"text": "..."}--  shim                   <--vendor reply--   ASR API
```

## What OpenWhispr sends and expects

Self-Hosted sends `POST {Server URL}/audio/transcriptions` as `multipart/form-data`.

- Required `file` defaults to WebM/Opus (`audio.webm`). Accept ogg/mp4/mp3/wav too.
- Optional `model` may be empty. `language` is an ISO code for non-auto selections. `prompt` carries dictionary hints.
- Keep credentials in the shim. Never require `Authorization: Bearer <key>` from OpenWhispr.
- Return HTTP 200 and one `{"text": "..."}` object. Missing or empty `.text` reports “No audio detected”. Non-200 signals API error. Batch only, without SSE or `stream=true`.

## HTTP vs HTTPS

Public hosts require TLS in the shim or proxy. HTTP exceptions include `localhost`, `*.local`, `127.0.0.0/8`, `::1`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `fe80::/10`, `100.64.0.0/10` and `fc00::/7`.

## Prerequisites

Use Python 3.8+ with ffmpeg on PATH.

## Quick start

Run the template.

```sh
python3 shim_template.py
```

Alternatively start StepAudio 2.5 with your key.

```sh
export STEP_API_KEY=sk-...
python3 stepaudio_shim.py
```

PowerShell users can run

```powershell
$env:STEP_API_KEY = "sk-..."
python stepaudio_shim.py
```

Set **Settings → Transcription → Self-Hosted → Server URL** to `http://localhost:8765`. StepAudio ignores forwarded model and language. Edit `language: zh` in `stepaudio_shim.py` to change Chinese.

## Adapt it to another vendor

Copy `shim_template.py` and replace only `transcribe()`. Keep the parser, size guard, temporary cleanup and response handling.

## Tests

```sh
python3 test_shim.py
```

Standard-library tests cover multipart, StepAudio SSE and HTTP with ffmpeg and vendor stubs.

## Credit

[@ErogosZhou](https://github.com/ErogosZhou), [original shim](https://gist.github.com/ErogosZhou/4eb2c4bab1059b404fb652df7bfe24ac), #972.
