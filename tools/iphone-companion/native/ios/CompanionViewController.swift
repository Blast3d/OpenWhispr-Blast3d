import Capacitor

@objc(CompanionViewController)
class CompanionViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(CompanionAudioPlugin())
    }
}
