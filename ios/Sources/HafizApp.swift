import SwiftUI
import AVFoundation

// WebKit changes the audio session when the mic is used, which can move all sound to the
// earpiece. Put it back on the loudspeaker whenever the output is the built-in receiver.
enum AudioRoute {
    static var observing = false
    static func fix() {
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
        try? s.setActive(true)
        if s.currentRoute.outputs.contains(where: { $0.portType == .builtInReceiver }) {
            try? s.overrideOutputAudioPort(.speaker)
        }
    }
    static func start() {
        fix()
        if observing { return }
        observing = true
        let nc = NotificationCenter.default
        for n in [AVAudioSession.routeChangeNotification, AVAudioSession.mediaServicesWereResetNotification,
                  AVAudioSession.interruptionNotification] {
            nc.addObserver(forName: n, object: nil, queue: .main) { _ in
                fix()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { fix() }
            }
        }
    }
}

@main
struct HafizApp: App {
    @Environment(\.scenePhase) private var scenePhase
    init() {
        AudioRoute.start()
        if let web = Bundle.main.url(forResource: "Web", withExtension: nil) {
            LocalServer.shared.start(root: web, port: 48731)
        }
    }

    var body: some Scene {
        WindowGroup {
            WebView(port: 48731)
                .ignoresSafeArea(edges: .bottom)
                .onChange(of: scenePhase) { phase in
                    if phase == .active { LocalServer.shared.ensureRunning(); AudioRoute.fix() }
                }
        }
    }
}
