import SwiftUI
import WebKit
import UIKit
import AVFoundation

// VoiceOver two-finger scrub (Escape gesture) = go back inside the app.
final class A11yWebView: WKWebView {
    override func accessibilityPerformEscape() -> Bool {
        evaluateJavaScript("window.__goBack ? window.__goBack() : false") { _, _ in }
        return true
    }
}

struct WebView: UIViewRepresentable {
    let port: UInt16

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.userContentController.add(context.coordinator, name: "route")
        cfg.userContentController.add(context.coordinator, name: "tts")
        cfg.userContentController.add(context.coordinator, name: "duration")
        let wv = A11yWebView(frame: .zero, configuration: cfg)
        wv.uiDelegate = context.coordinator
        wv.navigationDelegate = context.coordinator
        wv.isOpaque = false
        wv.backgroundColor = UIColor(red: 11.0 / 255.0, green: 17.0 / 255.0, blue: 32.0 / 255.0, alpha: 1)
        wv.scrollView.bounces = false
        context.coordinator.webView = wv
        if let url = URL(string: "http://localhost:\(port)/index.html") {
            wv.load(URLRequest(url: url))
        }
        return wv
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKScriptMessageHandler, AVSpeechSynthesizerDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate {
        weak var webView: WKWebView?
        private var downloadDest: URL?

        // Offline Arabic speech through the system voices (AVSpeechSynthesizer), played on the loudspeaker.
        private let synth = AVSpeechSynthesizer()
        private var current: AVSpeechUtterance?

        private func jsDone() {
            webView?.evaluateJavaScript("window.__ttsEnd && window.__ttsEnd()") { _, _ in }
        }

        // Prefer a male Arabic voice (Majed / Tarik style), highest quality installed.
        private func pickVoice(_ lang: String) -> AVSpeechSynthesisVoice? {
            if lang != "ar" { return AVSpeechSynthesisVoice(language: "en-US") }
            let vs = AVSpeechSynthesisVoice.speechVoices().filter { $0.language.hasPrefix("ar") }
            let male = ["majed", "maged", "tarik", "tarek", "hamed", "ماجد", "طارق", "حامد"]
            func score(_ v: AVSpeechSynthesisVoice) -> Int {
                let n = v.name.lowercased()
                var sc = v.quality.rawValue * 10
                if male.contains(where: { n.contains($0) }) { sc += 100 }
                if v.language == "ar-SA" { sc += 1 }
                return sc
            }
            return vs.max(by: { score($0) < score($1) }) ?? AVSpeechSynthesisVoice(language: "ar-SA")
        }

        private var durationAssets: [Int: AVURLAsset] = [:]

        private func durations(_ message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == "localhost",
                  let d = message.body as? [String: Any], let id = d["id"] as? Int, id > 0 else { return }
            if d["cancel"] as? Bool == true {
                durationAssets.removeValue(forKey: id)?.cancelLoading()
                return
            }
            guard durationAssets.count < 6, durationAssets[id] == nil,
                  let raw = d["url"] as? String, let url = URL(string: raw),
                  url.scheme == "https", url.host == "everyayah.com", url.port == nil,
                  url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
                  url.path.range(of: #"^/data/[A-Za-z0-9_.-]+/[0-9]{6}\.mp3$"#, options: .regularExpression) != nil else { return }
            let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
            durationAssets[id] = asset
            Task { @MainActor [weak self] in
                let seconds = (try? await asset.load(.duration)).map { CMTimeGetSeconds($0) }
                guard let self = self, self.durationAssets[id] === asset else { return }
                self.durationAssets.removeValue(forKey: id)
                let value = seconds.flatMap { $0.isFinite && $0 > 0 ? String($0) : nil } ?? "null"
                self.webView?.evaluateJavaScript("window.__hafizNativeDuration?.(\(id),\(value))") { _, _ in }
            }
        }

        func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
            if m.name == "duration" { durations(m); return }
            if m.name == "tts", let d = m.body as? [String: Any] {
                let cmd = d["cmd"] as? String ?? ""
                if cmd == "stop" {
                    current = nil
                    synth.stopSpeaking(at: .immediate)
                    jsDone()
                    return
                }
                let text = d["text"] as? String ?? ""
                let lang = d["lang"] as? String ?? "ar"
                AudioRoute.speaker()
                synth.delegate = self
                let u = AVSpeechUtterance(string: text)
                u.voice = pickVoice(lang)
                let r = (d["rate"] as? Double) ?? 1.0
                let v = (d["vol"] as? Double) ?? 1.0
                u.rate = Float(max(0.25, min(0.62, 0.46 * r)))
                u.volume = Float(max(0.1, min(1.0, v)))
                current = u
                if synth.isSpeaking { synth.stopSpeaking(at: .immediate) }
                synth.speak(u)
                return
            }
            if m.name == "route", let b = m.body as? String, b == "rec" {
                // Before the microphone opens: end any speech and put the session in a clean record+play state.
                current = nil
                if synth.isSpeaking { synth.stopSpeaking(at: .immediate) }
                AudioRoute.prepareRecord()
                return
            }
            AudioRoute.speaker()
        }

        func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
            if utterance === current { current = nil; jsDone() }
        }
        func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
            if utterance === current { current = nil; jsDone() }
        }

        private func top() -> UIViewController? {
            var vc = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.rootViewController
            while let p = vc?.presentedViewController { vc = p }
            return vc
        }

        // Microphone / camera: the system prompt (Info.plist text) still asks the user once.
        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                     decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(.grant)
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
            top()?.present(a, animated: true) ?? completionHandler()
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
            a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
            top()?.present(a, animated: true) ?? completionHandler(false)
        }

        func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                     defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                     completionHandler: @escaping (String?) -> Void) {
            let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
            a.addTextField { $0.text = defaultText }
            a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(a.textFields?.first?.text) })
            a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
            top()?.present(a, animated: true) ?? completionHandler(nil)
        }

        // If iOS kills the web process (memory), reload instead of leaving a blank screen.
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            LocalServer.shared.ensureRunning()
            webView.reload()
        }

        // Links that leave the app (target=_blank, other sites) open in Safari.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let u = navigationAction.request.url, u.scheme?.hasPrefix("http") == true {
                UIApplication.shared.open(u)
            }
            return nil
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if navigationAction.shouldPerformDownload { return decisionHandler(.download) }
            if let u = navigationAction.request.url, navigationAction.navigationType == .linkActivated,
               u.host != "localhost", u.scheme != "blob" {
                UIApplication.shared.open(u)
                return decisionHandler(.cancel)
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                     decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
        }

        func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
            download.delegate = self
        }

        func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
            download.delegate = self
        }

        // Saved files go to the share sheet (Save to Files, AirDrop...).
        func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                      suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let dest = dir.appendingPathComponent(suggestedFilename)
            downloadDest = dest
            completionHandler(dest)
        }

        func downloadDidFinish(_ download: WKDownload) {
            guard let dest = downloadDest else { return }
            let vc = UIActivityViewController(activityItems: [dest], applicationActivities: nil)
            if let pop = vc.popoverPresentationController, let v = top()?.view {
                pop.sourceView = v
                pop.sourceRect = CGRect(x: v.bounds.midX, y: v.bounds.midY, width: 0, height: 0)
            }
            top()?.present(vc, animated: true)
        }
    }
}
