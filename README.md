<p align="center">
  <img src="src/assets/logo.svg" alt="OpenWhispr" width="120" />
</p>

<h1 align="center">OpenWhispr</h1>

<p align="center">
  <a href="https://github.com/OpenWhispr/openwhispr/blob/main/LICENSE"><img src="https://img.shields.io/github/license/OpenWhispr/openwhispr?style=flat" alt="License" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey?style=flat" alt="Platform" />
  <a href="https://github.com/OpenWhispr/openwhispr/releases/latest"><img src="https://img.shields.io/github/v/release/OpenWhispr/openwhispr?style=flat&sort=semver" alt="GitHub release" /></a>
  <a href="https://github.com/OpenWhispr/openwhispr/releases"><img src="https://img.shields.io/github/downloads/OpenWhispr/openwhispr/total?style=flat&color=blue" alt="Downloads" /></a>
  <a href="https://github.com/OpenWhispr/openwhispr/stargazers"><img src="https://img.shields.io/github/stars/OpenWhispr/openwhispr?style=flat" alt="GitHub stars" /></a>
</p>

<p align="center">
  Open-source, free alternative to WisprFlow and Granola.<br/>
  Privacy-first voice-to-text, AI agents, meeting transcription, and notes. macOS, Windows, and Linux.
</p>

<p align="center">
  <a href="https://openwhispr.com">Website</a> &middot;
  <a href="https://docs.openwhispr.com">Docs</a> &middot;
  <a href="https://github.com/OpenWhispr/openwhispr/releases/latest">Upstream download</a> &middot;
  <a href="https://docs.openwhispr.com/api/overview">API</a> &middot;
  <a href="https://github.com/OpenWhispr/openwhispr/blob/main/CHANGELOG.md">Changelog</a>
</p>

---

Speak at the cursor. Choose local or cloud transcription and check cleanup and send destinations separately.

## Using this personalized fork

The [manual](docs/USER_MANUAL.md) covers Windows commands, Home/Away audio, Discord contacts and readback. With Agent Orchestrator installed, open [Workspace](docs/USER_MANUAL.md#orchestrator-workspace) for tasks, runs, memory and [skills](docs/USER_MANUAL.md#choose-skills-for-one-task).

See [fork features](COLLABORATOR_FEATURES.md), [handoff](CLAUDE_HANDOFF.md), [agent instructions](AGENTS.md) and [collaboration](docs/AI_ORCHESTRATION.md).

## Download

[Upstream releases](https://github.com/OpenWhispr/openwhispr/releases/latest) for macOS, Windows and Linux omit this `Blast3d/OpenWhispr-Blast3d` checkout’s customizations. Keep the fork separate.

Intel Macs support recording, transcription and keyword search. [ONNX 1.24 dropped x86_64](https://github.com/microsoft/onnxruntime/releases/tag/v1.24.1), limiting live identification, voice fingerprints and semantic search.

## Features

Dictate, translate, paste, call a named assistant, transcribe meetings, identify speakers, import files or URLs and search or share notes. Local inference supports GPU acceleration. Enterprise options include SSO, SCIM, Bedrock and Azure OpenAI.

## Quick start

[Windows fork setup](docs/USER_MANUAL.md#start-and-use-dictation). Upstream requires Node.js 24+.

```bash
git clone https://github.com/OpenWhispr/openwhispr.git
cd openwhispr
npm install
npm run dev
```

## Documentation

[Docs](https://docs.openwhispr.com) · [Quickstart](https://docs.openwhispr.com/quickstart) · [Platforms](https://docs.openwhispr.com/platform/macos) · [API](https://docs.openwhispr.com/api/overview) · [MCP](https://docs.openwhispr.com/integrations/mcp) · [Troubleshooting](https://docs.openwhispr.com/troubleshooting) · [Custom ASR](examples/custom-asr-shim/)

## Tech stack

React 19, TypeScript, Tailwind CSS v4, Electron 41, better-sqlite3, whisper.cpp, sherpa-onnx, shadcn/ui

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=OpenWhispr/openwhispr&type=date&legend=top-left)](https://www.star-history.com/#OpenWhispr/openwhispr&type=date&legend=top-left)

## Sponsors

<p align="center">
  <a href="https://console.neon.tech/app/?promo=openwhispr">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://neon.com/brand/neon-logo-dark-color.svg">
      <source media="(prefers-color-scheme: light)" srcset="https://neon.com/brand/neon-logo-light-color.svg">
      <img width="250" alt="Neon" src="https://neon.com/brand/neon-logo-light-color.svg">
    </picture>
  </a>
</p>

<p align="center"><a href="https://console.neon.tech/app/?promo=openwhispr">Neon</a> is the serverless Postgres platform powering OpenWhispr Cloud.</p>

## Contributing

Fork, feature branch, pull request. [Contributing guide](https://docs.openwhispr.com/contributing).

## License

[MIT](LICENSE) — free for personal and commercial use.

## Acknowledgments

[OpenAI Whisper](https://github.com/openai/whisper), [whisper.cpp](https://github.com/ggerganov/whisper.cpp), [NVIDIA Parakeet](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), [Hugging Face](https://huggingface.co/), [llama.cpp](https://github.com/ggerganov/llama.cpp), [Electron](https://www.electronjs.org/), [React](https://react.dev/), [shadcn/ui](https://ui.shadcn.com/), [Neon](https://console.neon.tech/app/?promo=openwhispr).
