# Local Whisper Setup

## Quick Start

Open **Control Panel** from the tray or overlay. Choose **Settings → Speech to Text Processing → Use Local Whisper**, select **base** and **Save**. First use downloads the model.

## Model Selection

| Model | Download | RAM | Tradeoff |
| --- | --- | --- | --- |
| tiny | 75 MB | ~1 GB | Fastest |
| base | 142 MB | ~1 GB | Recommended |
| small | 466 MB | ~2 GB | Better accuracy |
| medium | 1.5 GB | ~5 GB | High accuracy |
| large | 3 GB | ~10 GB | Best accuracy, slowest |
| turbo | 1.6 GB | ~6 GB | Fast, high accuracy |

## GPU Acceleration

Apple Silicon includes Metal. On Windows/Linux download CUDA (NVIDIA) or Vulkan (AMD/Intel) from the model picker’s GPU card. Runtime downloads use SHA-256 verification. Startup failure triggers CPU fallback and a notice.

## How It Works

Bundled FFmpeg and whisper.cpp process audio locally. A system installation can substitute.

## Requirements

Packaged builds include dependencies.

## Running From Source

Choose current or all platforms (`resources/bin/`).

```bash
npm run download:whisper-cpp
npm run download:whisper-cpp:all
```

## File Locations

GGML models live in `~/.cache/openwhispr/whisper-models/` (Windows `%USERPROFILE%\.cache\openwhispr\whisper-models\`).

## Troubleshooting

### "Not Found" Status

**Recheck Installation**, then restart. If needed use `brew install whisper-cpp` (macOS) or [build on Linux](https://github.com/ggml-org/whisper.cpp).

### Transcription Fails

Check mic permissions, free space and a smaller model.

### Slow Performance

Try tiny/base, close heavy apps or consider cloud processing for large files.

## Privacy Comparison

Local transcription is free and offline after download. Cloud sends audio to OpenAI and requires internet and API usage.
