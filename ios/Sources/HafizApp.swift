import SwiftUI
import AVFoundation

@main
struct HafizApp: App {
    @Environment(\.scenePhase) private var scenePhase
    init() {
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
        try? s.setActive(true)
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
