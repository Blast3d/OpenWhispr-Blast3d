# OpenWhispr iPhone voice companion

Foreground Capacitor/TypeScript app. Use this folder or `OpenWhispr iPhone.code-workspace` independently.

## What is implemented

- Offline desktop renderer, Three.js, font, identities and orbits.
- Browser Web Audio playback, captions, progress, pause/resume/stop and local mic meter without upload or transcription.
- Private gateway for new PC speech. Swift source adds WAV playback, metering, interruptions, Keychain and copyable local speech drafts.

**Mac/Xcode build, signing and phone checks pending.** No assistant submission, PC transcription fallback, locked-screen audio or SpeechAnalyzer downloads.

## Run on this Windows PC

```powershell
npm.cmd ci
npm.cmd run dev
```

Visit **http://127.0.0.1:5187**. Tap **Try the sound** for six seconds or **Mic** to request access. Capture ends after 60 seconds or on backgrounding.

Keep OpenWhispr’s visualizer running. In another terminal run

```powershell
npm.cmd run gateway
```

Tap **Pair PC**, enter **http://127.0.0.1:5188** and the printed code. It expires after ten minutes, one pairing or five errors. Pairing uses tab `sessionStorage` or iOS Keychain. Avoid PC loopback on iPhone.

Tap **Recent replies** to listen. **Auto-play new** requires opt-in and a tap. Backgrounding disables it. Connections and restarts skip retained speech. **Stop** clears phone playback and queue. **End mic** ends capture. PC tasks continue. Captions approximate phrases against the phone clock.

```powershell
npm.cmd run gateway:pair
npm.cmd run gateway:devices
npm.cmd run gateway:revoke -- --id DEVICE_ID
```

**Revoke pairing & disconnect** blocks future requests. Downloads persist. **Forget on this device only** clears local pairing. The [gateway](gateway/README.md) keeps hashes in ignored `.companion-runtime/` and audio in memory (20 replies, 50 MiB, 15 minutes, 16 MiB/5 minutes each). Missed captures show as unavailable.

## Connect a physical iPhone

Check existing [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) settings and tailnet grants first. On the same private network, substitute the PC’s actual HTTPS origin. Run Serve separately.

```powershell
npm.cmd run gateway -- --public-origin https://YOUR-PC.YOUR-TAILNET.ts.net
tailscale serve 5188
```

Use that exact origin on iPhone. Restrict grants to intended devices. Share only the read-only gateway. Keep Funnel off, bearer and CLI/VR private. UI ships separately.

## Build and install on a Mac

[Capacitor 8](https://capacitorjs.com/docs/getting-started/environment-setup) needs Node 24+ and Xcode 26+ supporting the phone. Transfer `npm run package:ios` output or this folder including `public/visualizer`. Exclude `node_modules`, `dist`, `.companion-runtime`, `.env*`, `.orchestration` and `output`.

```sh
npm ci
npm run build
npm run ios:add
npm run ios:sync
npm run ios:open
```

Skip `ios:add` after creation. Add/sync runs `scripts/prepare-ios.mjs` for Swift, storyboard and permissions. Choose signing team, replace `com.openwhispr.companion.dev` with a unique ID, select phone and Run. [Native setup](native/ios/README.md) requires `SFSpeechRecognizer` and `requiresOnDeviceRecognition = true`. Unsupported devices/locales fail ([Apple](https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition)).

## Validation

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run doctor
```

Synthetic checks cover transport, audio, captions, isolation and preparation. Keep PC awake. Test permissions/recovery, airplane-mode speech, calls/Siri, headphones, backgrounding, Keychain relaunch, live PC capture, Wi-Fi/cellular Tailscale, revocation, restart without replay, captions, text sizes and reduced motion.
