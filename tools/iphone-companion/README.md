# OpenWhispr iPhone voice companion

A foreground voice visualizer for your iPhone, built with Capacitor, TypeScript
and the existing OpenWhispr liquid-code renderer. Work stays in this directory;
the desktop application's dependencies and working files are not changed.

## What is implemented

- The actual desktop blob shaders, mesh, nucleus, identities and orbit effects,
  bundled locally with Three.js and its font. No CDN is needed at runtime.
- Responsive phone interface, captions, local playback progress, pause/resume/stop,
  a local sound preview, microphone metering and opt-in playback of new PC replies.
- A dedicated loopback PC gateway with expiring one-use pairing, hashed per-device
  credentials, revocation and bounded, complete WAV retention.
- Browser Web Audio playback and local microphone metering. Browser microphone
  audio is neither uploaded nor transcribed.
- Native Swift source for a single audio-session owner, WAV playback/metering,
  foreground on-device speech drafts, interruptions and Keychain pairing storage.
- Reproducible Mac preparation that adds the native source, bridge controller,
  microphone/speech usage descriptions and storyboard registration.

**Native source is not an installed iPhone app yet.** Windows validates the web
build, protocol, gateway and preparation scripts. Compilation, signing and real
phone acceptance need macOS/Xcode. Assistant prompt submission, PC transcription
fallback, locked-screen recording/playback and SpeechAnalyzer model downloads are
not implemented in this release. Voice drafts are local and can be copied.

## Run on this Windows PC

Open `OpenWhispr iPhone.code-workspace`, or run from this folder:

```powershell
npm.cmd ci
npm.cmd run dev
```

Visit **http://127.0.0.1:5187**. Tap **Try the sound** for a six-second local audio
preview, or **Mic** to let your microphone drive the visualizer. Microphone access
is requested only when you tap Mic; capture stops after 60 seconds or when the
page backgrounds. The browser's microphone mode is metering only.

In a second terminal:

```powershell
npm.cmd run gateway
```

OpenWhispr must be running with its visualizer link available. Tap **Pair PC** in
the companion, enter **http://127.0.0.1:5188**, and the code printed by the gateway.
A code expires after ten minutes, one successful pairing, or five wrong attempts.
The browser stores pairing only in sessionStorage for that tab; native iOS stores
it in this device's Keychain. Do not use the PC's 127.0.0.1 address on your phone.

New readbacks captured while the gateway runs appear under **Recent replies**.
Tap one to listen. **Auto-play new** is off by default and requires a tap to unlock
audio. Connecting, reconnecting and a gateway restart establish a baseline rather
than replaying retained speech. Backgrounding disables automatic playback.

**Stop** stops this phone's playback and clears its automatic queue. **End mic**
ends microphone capture. Neither cancels a task running on your PC. Captions use
approximate phrase positions derived from the phone's actual playback clock;
word-aligned timing is not claimed.

Pairing management:

```powershell
npm.cmd run gateway:pair
npm.cmd run gateway:devices
npm.cmd run gateway:revoke -- --id DEVICE_ID
```

The dialog distinguishes **Revoke pairing & disconnect** from **Forget on this
device only**. Revocation blocks future requests; it cannot remove audio already
downloaded to another device. See [gateway/README.md](gateway/README.md) for the
protocol and resource bounds. Runtime credential hashes stay in the ignored
`.companion-runtime/` directory. Audio remains in gateway memory only, up to 20
complete replies / 50 MiB / 15 minutes. Individual clips are capped at five
minutes and 16 MiB. Short or finished desktop readbacks can be missed; the app
reports unavailable captures. This is a live companion, not a desktop archive.

## Connect a physical iPhone

Connect the PC and iPhone to your intended Tailscale network. Configure private
Tailscale Serve for the gateway's loopback port, using your actual machine URL:

```powershell
npm.cmd run gateway -- --public-origin https://YOUR-PC.YOUR-TAILNET.ts.net
tailscale serve 5188
```

These commands are setup instructions, not proof that Serve is configured. Check
existing Serve configuration and tailnet access grants before changing them. Use
the resulting HTTPS origin in the iPhone app. This app does not install Tailscale,
change network grants, enable Funnel or expose the existing desktop CLI/VR server.
[Tailscale Serve documentation](https://tailscale.com/docs/reference/tailscale-cli/serve).

The gateway accepts only exact allowed Host/Origin values; the desktop bearer
stays on the PC. Only the dedicated read-only reply gateway is shared. The phone
app is bundled natively; the gateway does not serve the development UI.

## Build and install on a Mac

Node 24+ and compatible Xcode are needed. Capacitor 8 requires at least Xcode 26;
choose a version that also supports the actual phone's OS.
[Capacitor environment requirements](https://capacitorjs.com/docs/getting-started/environment-setup).

Transfer the companion source bundle produced by `npm run package:ios`, or copy
this directory excluding `node_modules`, `dist`, `.companion-runtime`, `.env*`,
`.orchestration` and `output`. Keep `public/visualizer`: the build verifies those
bundled assets when the desktop source tree is absent. No cloud builder is used.

```sh
npm ci
npm run build
npm run ios:add
npm run ios:sync
npm run ios:open
```

Skip `ios:add` after the native project exists. The add/sync wrapper automatically
runs `scripts/prepare-ios.mjs`; it installs the Swift sources into the App target,
registers the custom bridge controller and adds usage descriptions. This has been
tested against the installed Capacitor template, not compiled by Xcode here.

In Xcode, choose your signing team and a unique Bundle ID; the configured
`com.openwhispr.companion.dev` is a development placeholder. Select the physical
phone and Run. Signing or distribution enrollment remains your choice; no account,
credential or source upload was performed. Background audio is intentionally not
enabled for this foreground release.

Native speech currently uses `SFSpeechRecognizer` with both the on-device support
check and `requiresOnDeviceRecognition = true`, and fails explicitly when the
locale/device lacks support. It never silently falls back to server speech. The
newer SpeechAnalyzer path from the initial design remains future work.
[Apple's on-device recognition contract](https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition).
See [native/ios/README.md](native/ios/README.md) for native lifecycle and manual
registration details.

## Validation

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run doctor
```

Tests cover pairing/revocation, Host/Origin checks, WAV and request bounds,
retention, desktop transport contracts, audio cancellation/background cleanup,
caption clock progression, visualizer bridge isolation and native project
preparation. They use synthetic audio and test servers. Browser layout and sound
checks are separate from native compilation and physical-device acceptance.

Before calling the iPhone build ready, test: permission denial/recovery, supported
speech in airplane mode, first-use permission sheets, incoming call/Siri, headphone
loss, background/foreground transitions, Keychain relaunch, real PC speech capture,
Wi-Fi/cellular Tailscale access, revocation, PC restart without unwanted playback,
caption alignment, small/large text and reduced motion. Keep the PC awake.
