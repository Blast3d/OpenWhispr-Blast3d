# Contributing to OpenWhispr

Read the [contributing guide](https://docs.openwhispr.com/contributing).

## Filing issues

Use `bug_report` or `feature_request` in [Issues](https://github.com/OpenWhispr/openwhispr/issues). For audio problems include redacted logs from [Debug](../DEBUG.md) and [Troubleshooting](../TROUBLESHOOTING.md).

## Reporting security issues

Keep vulnerabilities private. Follow [SECURITY.md](../SECURITY.md) and use [private reporting](https://github.com/OpenWhispr/openwhispr/security/advisories/new) or `security@openwhispr.com`.

## Contributing code

Fork, branch from `main`, keep changes focused and explain why in your PR to `OpenWhispr/openwhispr` main. Run lint and formatting first.

### Local setup

Use [Node 24](../.nvmrc) with `nvm use`.

```sh
npm install
npm run dev
npm run lint
npm run format
npm run build
```

Platform builds use `build:mac`, `build:win` or `build:linux`. See [README](../README.md) and [local Whisper](../LOCAL_WHISPER_SETUP.md).

## Thanks

Bug reports, documentation, fixes and features are welcome.
