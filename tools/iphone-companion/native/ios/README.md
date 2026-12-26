# Native iPhone audio

Swift awaits Xcode and iPhone tests.

After Mac setup or edits here, run `node scripts/prepare-ios.mjs` then `npm run ios:sync`. Preparation saves `.companion-backup` and replaces generated `ios/` copies.

Manual setup

1. Add both Swift files to App → Compile Sources.
2. Use App’s `CompanionViewController` in Main.storyboard. `capacitorDidLoad` registers `CompanionAudioPlugin`.
3. Add `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` in Info.plist. No background audio or arbitrary network exceptions.
4. Set signing team and bundle ID. Test before distribution.

Plugin owns audio. Complete PCM WAVs, 25 Hz meter/playhead, manual resume after interruptions/headphone loss. Foreground drafts retain partials. Require `SFSpeechRecognizer.supportsOnDeviceRecognition` and `requiresOnDeviceRecognition = true`. Reject unsupported locales. No server fallback, SpeechAnalyzer downloads or submission.

Keychain `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` survives lock errors. Browser uses sessionStorage and metering only. Never store PC credentials.

Test permission denial/retry, pending Stop, offline speech, 60-second cutoff, calls/Siri, AirPods, backgrounding, media reset, phone-clock captions and locked/unlocked pairing.

[Capacitor](https://capacitorjs.com/docs/ios/custom-code) · [Speech](https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition) · [Interruptions](https://developer.apple.com/documentation/avfaudio/avaudiosession/interruptionnotification)
