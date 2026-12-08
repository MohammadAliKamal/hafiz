import SwiftUI
import AVFoundation

// WebKit can move output to the earpiece after the mic is used. The web side asks for the
// loudspeaker once a recording stops. No observers (a route observer that sets the session
// re-triggers itself and froze the app), only a one-shot override when the earpiece is active.
enum AudioRoute {
    static func setup() {
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
        try? s.setActive(true)
    }
    static func prepareRecord() {
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
        try? s.setActive(true)
    }
    static func speaker() {
        let s = AVAudioSession.sharedInstance()
        // WebKit may have switched the category after the mic was used: restore it once, only if changed.
        if s.category != .playAndRecord || !s.categoryOptions.contains(.defaultToSpeaker) {
            try? s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
            try? s.setActive(true)
        }
        if s.currentRoute.outputs.contains(where: { $0.portType == .builtInReceiver }) {
            try? s.overrideOutputAudioPort(.speaker)
        }
    }
}

@main
struct HafizApp: App {
    @Environment(\.scenePhase) private var scenePhase
    init() {
        AudioRoute.setup()
        if let web = Bundle.main.url(forResource: "Web", withExtension: nil) {
            LocalServer.shared.start(root: web, port: 48731)
        }
    }

    var body: some Scene {
        WindowGroup {
            WebView(port: 48731)
                .ignoresSafeArea(edges: .bottom)
                .onChange(of: scenePhase) { phase in
                    if phase == .active { LocalServer.shared.ensureRunning() }
                }
        }
    }
}
