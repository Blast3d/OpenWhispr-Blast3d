import AVFoundation
import Capacitor
import Foundation
import Security
import Speech
import UIKit

@objc(CompanionAudioPlugin)
public class CompanionAudioPlugin: CAPPlugin, CAPBridgedPlugin, AVAudioPlayerDelegate {
    public let identifier = "CompanionAudioPlugin"
    public let jsName = "CompanionAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startMicrophone", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopMicrophone", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveCredentials", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loadCredentials", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearCredentials", returnType: CAPPluginReturnPromise)
    ]

    private var player: AVAudioPlayer?
    private var engine = AVAudioEngine()
    private var speechRequest: SFSpeechAudioBufferRecognitionRequest?
    private var speechTask: SFSpeechRecognitionTask?
    private var speechRecognizer: SFSpeechRecognizer?
    private var tapInstalled = false
    private var meterTimer: Timer?
    private var microphoneTimer: Timer?
    private var observers: [NSObjectProtocol] = []
    private var generation = 0
    private var awaitingPermissions = false
    private var pendingRecognition: (CAPPluginCall, SFSpeechRecognizer, Int)?
    private var mode = "idle"
    private var transcript = ""
    private var micLevel: Float = 0
    private let session = AVAudioSession.sharedInstance()
    private let keychainService = "com.openwhispr.companion.pairing.v1"

    public override func load() {
        let center = NotificationCenter.default
        for name in [UIApplication.willResignActiveNotification, UIApplication.didEnterBackgroundNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                // The system's own permission sheet temporarily resigns active.
                if name == UIApplication.willResignActiveNotification && self?.awaitingPermissions == true { return }
                self?.interrupt()
            })
        }
        observers.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self = self, let (call, recognizer, requestID) = self.pendingRecognition else { return }
            self.pendingRecognition = nil
            guard requestID == self.generation else { call.reject("Speech request cancelled."); return }
            self.awaitingPermissions = false
            self.beginRecognition(call, recognizer: recognizer, requestID: requestID)
        })
        observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] note in
            guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
            self?.interrupt()
        })
        observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) { [weak self] note in
            guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
            self?.interrupt()
        })
        observers.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self = self else { return }
            self.generation += 1
            self.shutdown()
            self.engine = AVAudioEngine()
            self.emit()
        })
    }

    deinit {
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        meterTimer?.invalidate()
        microphoneTimer?.invalidate()
    }

    private func emit(error: String? = nil) {
        var level: Float = 0
        if mode == "playing", let player = player {
            player.updateMeters()
            level = min(1, pow(10, player.averagePower(forChannel: 0) / 20) * 3)
        } else if mode == "listening" { level = micLevel }
        var state: [String: Any] = [
            "mode": mode, "level": level,
            "currentTime": player?.currentTime ?? 0,
            "duration": player?.duration ?? 0,
            "transcript": transcript
        ]
        if let error = error { state["error"] = error }
        notifyListeners("audioState", data: state)
    }

    private func beginMetering() {
        meterTimer?.invalidate()
        meterTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 25, repeats: true) { [weak self] _ in self?.emit() }
    }

    private func finishMicrophone(cancel: Bool) {
        microphoneTimer?.invalidate()
        microphoneTimer = nil
        engine.stop()
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
        speechRequest?.endAudio()
        if cancel { speechTask?.cancel() } else { speechTask?.finish() }
        speechRequest = nil
        if cancel { speechTask = nil; speechRecognizer = nil }
        micLevel = 0
    }

    private func shutdown() {
        if let pending = pendingRecognition { pending.0.reject("Speech request cancelled.") }
        pendingRecognition = nil
        awaitingPermissions = false
        player?.stop()
        player = nil
        finishMicrophone(cancel: true)
        meterTimer?.invalidate()
        meterTimer = nil
        mode = "idle"
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func interrupt() {
        generation += 1
        if let pending = pendingRecognition { pending.0.reject("Speech request cancelled.") }
        pendingRecognition = nil
        awaitingPermissions = false
        if mode == "playing" {
            player?.pause()
            mode = "paused"
            meterTimer?.invalidate()
            meterTimer = nil
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
        } else if mode == "listening" {
            finishMicrophone(cancel: true)
            mode = "idle"
            meterTimer?.invalidate()
            meterTimer = nil
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
        }
        emit()
    }

    private func reject(_ call: CAPPluginCall, _ message: String) {
        generation += 1
        shutdown()
        mode = "error"
        emit(error: message)
        call.reject(message)
    }

    @objc public func play(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.generation += 1
            self.shutdown()
            guard UIApplication.shared.applicationState == .active else {
                self.reject(call, "Open the app before starting playback."); return
            }
            guard let encoded = call.getString("base64"), encoded.utf8.count <= 28 * 1024 * 1024,
                  let data = Data(base64Encoded: encoded), self.isPCMwave(data) else {
                self.reject(call, "The reply is not a supported complete WAV file (maximum 20 MB)."); return
            }
            do {
                try self.session.setCategory(.playback, mode: .spokenAudio)
                try self.session.setActive(true)
                let player = try AVAudioPlayer(data: data)
                guard player.duration <= 600 else { self.reject(call, "The reply exceeds the ten-minute playback limit."); return }
                player.delegate = self
                player.isMeteringEnabled = true
                self.player = player
                guard player.prepareToPlay(), player.play() else {
                    self.reject(call, "This reply could not be played."); return
                }
                self.mode = "playing"
                self.beginMetering()
                self.emit()
                call.resolve()
            } catch { self.reject(call, "Audio playback is unavailable: \(error.localizedDescription)") }
        }
    }

    @objc public func pause(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if self.mode == "playing" {
                self.player?.pause()
                self.mode = "paused"
                self.meterTimer?.invalidate()
                self.meterTimer = nil
                try? self.session.setActive(false, options: .notifyOthersOnDeactivation)
                self.emit()
            }
            call.resolve()
        }
    }

    @objc public func resume(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard self.mode == "paused", let player = self.player else { call.resolve(); return }
            guard UIApplication.shared.applicationState == .active else { call.reject("Open the app before resuming playback."); return }
            do {
                try self.session.setCategory(.playback, mode: .spokenAudio)
                try self.session.setActive(true)
                guard player.play() else { self.reject(call, "This reply could not resume."); return }
                self.mode = "playing"
                self.beginMetering()
                self.emit()
                call.resolve()
            } catch { self.reject(call, "Audio could not resume: \(error.localizedDescription)") }
        }
    }

    @objc public func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.generation += 1
            self.shutdown()
            self.emit()
            call.resolve()
        }
    }

    @objc public func startMicrophone(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.generation += 1
            let requestID = self.generation
            self.shutdown()
            self.transcript = ""
            guard UIApplication.shared.applicationState == .active else { call.reject("Open the app before using the microphone."); return }
            guard let recognizer = SFSpeechRecognizer(locale: Locale.current),
                  recognizer.supportsOnDeviceRecognition, recognizer.isAvailable else {
                self.reject(call, "On-device speech is unavailable for this language or device. Type a draft instead; no cloud service will be used."); return
            }
            self.awaitingPermissions = true
            self.session.requestRecordPermission { [weak self] granted in
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    guard requestID == self.generation else { call.reject("Microphone request cancelled."); return }
                    guard granted else { self.reject(call, "Microphone permission is denied. Enable it in Settings to try again."); return }
                    SFSpeechRecognizer.requestAuthorization { [weak self] status in
                        DispatchQueue.main.async {
                            guard let self = self else { return }
                            guard requestID == self.generation else { call.reject("Speech request cancelled."); return }
                            guard status == .authorized else { self.reject(call, "Speech recognition permission is denied. Enable it in Settings or type a draft."); return }
                            if UIApplication.shared.applicationState == .active {
                                self.awaitingPermissions = false
                                self.beginRecognition(call, recognizer: recognizer, requestID: requestID)
                            } else {
                                self.pendingRecognition = (call, recognizer, requestID)
                            }
                        }
                    }
                }
            }
        }
    }

    private func beginRecognition(_ call: CAPPluginCall, recognizer: SFSpeechRecognizer, requestID: Int) {
        guard UIApplication.shared.applicationState == .active else { call.reject("Microphone request cancelled while the app was inactive."); return }
        guard recognizer.supportsOnDeviceRecognition, recognizer.isAvailable else {
            reject(call, "On-device speech became unavailable. Type a draft instead."); return
        }
        do {
            try session.setCategory(.record, mode: .measurement)
            try session.setActive(true)
            let request = SFSpeechAudioBufferRecognitionRequest()
            request.requiresOnDeviceRecognition = true
            request.shouldReportPartialResults = true
            speechRequest = request
            speechRecognizer = recognizer
            transcript = ""
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else { reject(call, "No microphone audio route is available."); return }
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
                request.append(buffer)
                guard let values = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
                var sum: Float = 0
                for index in 0..<Int(buffer.frameLength) { sum += values[index] * values[index] }
                let level = min(1, sqrt(sum / Float(buffer.frameLength)) * 3)
                DispatchQueue.main.async {
                    guard let self = self, requestID == self.generation else { return }
                    self.micLevel = level
                }
            }
            tapInstalled = true
            speechTask = recognizer.recognitionTask(with: request) { [weak self] result, error in
                DispatchQueue.main.async {
                    guard let self = self, requestID == self.generation else { return }
                    if let result = result { self.transcript = result.bestTranscription.formattedString }
                    if result?.isFinal == true || error != nil {
                        let wasListening = self.mode == "listening"
                        self.generation += 1
                        self.finishMicrophone(cancel: true)
                        self.meterTimer?.invalidate()
                        self.meterTimer = nil
                        self.mode = "idle"
                        try? self.session.setActive(false, options: .notifyOthersOnDeactivation)
                        self.emit(error: error != nil && wasListening ? "On-device speech ended. Your draft has been kept." : nil)
                    } else { self.emit() }
                }
            }
            engine.prepare()
            try engine.start()
            mode = "listening"
            beginMetering()
            microphoneTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: false) { [weak self] _ in
                guard let self = self, requestID == self.generation else { return }
                self.endRecognition()
            }
            emit()
            call.resolve()
        } catch { reject(call, "The microphone could not start: \(error.localizedDescription)") }
    }

    private func endRecognition() {
        finishMicrophone(cancel: false)
        meterTimer?.invalidate()
        meterTimer = nil
        mode = "idle"
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
        emit()
    }

    @objc public func stopMicrophone(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if self.awaitingPermissions {
                self.generation += 1
                self.awaitingPermissions = false
                if let pending = self.pendingRecognition { pending.0.reject("Speech request cancelled.") }
                self.pendingRecognition = nil
            }
            if self.mode == "listening" { self.endRecognition() }
            call.resolve()
        }
    }

    public func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        guard self.player === player else { return }
        shutdown()
        emit(error: flag ? nil : "Audio playback ended unexpectedly.")
    }

    public func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        guard self.player === player else { return }
        shutdown()
        mode = "error"
        emit(error: "The WAV reply could not be decoded.")
    }

    private func isPCMwave(_ data: Data) -> Bool {
        guard data.count >= 44, data.count <= 20 * 1024 * 1024 else { return false }
        let bytes = [UInt8](data)
        func tag(_ start: Int) -> String { String(bytes: bytes[start..<(start + 4)], encoding: .ascii) ?? "" }
        func u16(_ start: Int) -> Int { Int(bytes[start]) | (Int(bytes[start + 1]) << 8) }
        func u32(_ start: Int) -> Int { u16(start) | (u16(start + 2) << 16) }
        guard tag(0) == "RIFF", tag(8) == "WAVE", u32(4) + 8 == data.count else { return false }
        var cursor = 12
        var validFormat = false
        var validData = false
        while cursor + 8 <= data.count {
            let length = u32(cursor + 4)
            guard length <= data.count - cursor - 8 else { return false }
            if tag(cursor) == "fmt ", length >= 16 {
                let format = u16(cursor + 8)
                let channels = u16(cursor + 10)
                let sampleRate = u32(cursor + 12)
                let bits = u16(cursor + 22)
                validFormat = [1, 3].contains(format) && (1...2).contains(channels)
                    && (8000...96000).contains(sampleRate) && [8, 16, 24, 32].contains(bits)
            }
            if tag(cursor) == "data" { validData = length > 0 }
            cursor += 8 + length + (length % 2)
        }
        return validFormat && validData && cursor == data.count
    }

    private var keychainQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: keychainService,
         kSecAttrAccount as String: "paired-device"]
    }

    @objc public func saveCredentials(_ call: CAPPluginCall) {
        guard let value = call.getString("value"), let data = value.data(using: .utf8), data.count <= 8192 else {
            call.reject("Invalid pairing credential."); return
        }
        let changes: [String: Any] = [kSecValueData as String: data,
                                      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        var status = SecItemUpdate(keychainQuery as CFDictionary, changes as CFDictionary)
        if status == errSecItemNotFound {
            var item = keychainQuery
            changes.forEach { item[$0.key] = $0.value }
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { call.reject("Keychain could not save pairing (\(status))."); return }
        call.resolve()
    }

    @objc public func loadCredentials(_ call: CAPPluginCall) {
        var query = keychainQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { call.resolve(); return }
        guard status == errSecSuccess, let data = result as? Data,
              let value = String(data: data, encoding: .utf8) else {
            call.reject("Unlock your iPhone to read pairing from Keychain (\(status))."); return
        }
        call.resolve(["value": value])
    }

    @objc public func clearCredentials(_ call: CAPPluginCall) {
        let status = SecItemDelete(keychainQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            call.reject("Keychain could not remove pairing (\(status))."); return
        }
        call.resolve()
    }
}
