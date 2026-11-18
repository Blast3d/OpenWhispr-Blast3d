# Native iPhone audio

This folder is the maintained Swift source for the Capacitor app. The source has
been authored on Windows. It has **not been compiled with Xcode or tested on an
iPhone**. Browser checks and template integration checks do not validate native
audio, microphone permissions, recognition availability, or Keychain behavior.

After creating the iOS project on a Mac, run `node scripts/prepare-ios.mjs` and
then `npm run ios:sync`. The preparer copies both Swift files into the App target,
registers `CompanionViewController` in Main.storyboard, and adds microphone and
speech usage descriptions. It preserves a `.companion-backup` of the original
project, storyboard and Info.plist. Repeat preparation after changing these Swift
files. Edit the maintained files here; generated copies under `ios/` are replaced.

If a customized Xcode project cannot be prepared automatically:

1. Add both Swift files to the **App** target and its Compile Sources build phase.
2. Set Main.storyboard's bridge controller to `CompanionViewController`, with the
   App target's module. Its `capacitorDidLoad` registers `CompanionAudioPlugin`.
3. Set `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` in
   Info.plist. Do not add background audio or arbitrary network-load exceptions.
4. Build in Xcode, resolve the signing team and bundle identifier, and test on the
   physical iPhone before distributing the app.

The plugin is the sole native audio-session owner. It plays bounded complete PCM
WAV files, publishes meter/playhead state at 25 Hz, and pauses on interruption or
headphone removal. Resume is explicit. Foreground microphone capture lasts at
most 60 seconds and retains the last partial transcript after interruption. It
requires `SFSpeechRecognizer.supportsOnDeviceRecognition` and
`requiresOnDeviceRecognition = true`; unavailable locales/devices produce a clear
error instead of using server recognition. This conservative first implementation
uses SFSpeechRecognizer, not the proposed SpeechAnalyzer asset-download workflow.
Browser preview provides a microphone meter only, with no speech service.

Pairing credentials use Keychain `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`.
Locked-device Keychain errors are surfaced without deleting stored credentials.
Browser preview stores pairing only in sessionStorage. Neither path stores the
PC's desktop bridge credential.

Device acceptance: permission grant/denial/retry, offline recognition in the chosen
language, 60-second capture, Stop while permission is pending, phone calls/Siri,
AirPods removal, app background/foreground, media-service reset, playback captions
against the phone clock, and pairing access while locked/unlocked. Native speech
is a draft; this plugin never submits it to an assistant.

API references: [Capacitor custom native code](https://capacitorjs.com/docs/ios/custom-code),
[Apple on-device speech](https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition),
[Apple audio interruptions](https://developer.apple.com/documentation/avfaudio/avaudiosession/interruptionnotification).
