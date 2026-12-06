import Foundation
import Network

/// Tiny HTTP server on 127.0.0.1 that serves the bundled web app, so the page runs on
/// http://localhost (a secure context: workers, wasm, Cache API, microphone and IndexedDB work).
final class LocalServer {
    static let shared = LocalServer()
    private var listener: NWListener?
    private var root: URL?
    private var port: UInt16 = 0
    private let queue = DispatchQueue(label: "localserver")
    private let readySem = DispatchSemaphore(value: 0)
    private var isReady = false

    func start(root: URL, port: UInt16) {
        self.root = root
        self.port = port
        launch()
        _ = readySem.wait(timeout: .now() + 3)
    }

    func ensureRunning() {
        if !isReady { launch() }
    }

    private func launch() {
        listener?.cancel()
        isReady = false
        guard let p = NWEndpoint.Port(rawValue: port) else { return }
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        guard let l = try? NWListener(using: params, on: p) else { return }
        l.stateUpdateHandler = { [weak self] state in
            guard let self = self else { return }
            switch state {
            case .ready:
                self.isReady = true
                self.readySem.signal()
            case .failed, .cancelled:
                self.isReady = false
            default:
                break
            }
        }
        l.newConnectionHandler = { [weak self] c in self?.handle(c) }
        l.start(queue: queue)
        listener = l
    }

    private func handle(_ c: NWConnection) {
        c.start(queue: queue)
        receive(c, Data())
    }

    private func receive(_ c: NWConnection, _ buf: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, done, err in
            guard let self = self else { return }
            var b = buf
            if let d = data { b.append(d) }
            if let r = b.range(of: Data("\r\n\r\n".utf8)) {
                self.respond(c, String(decoding: b[..<r.lowerBound], as: UTF8.self))
            } else if done || err != nil || b.count > 100_000 {
                c.cancel()
            } else {
                self.receive(c, b)
            }
        }
    }

    private static let mime: [String: String] = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8",
        "mjs": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
        "json": "application/json; charset=utf-8", "webmanifest": "application/manifest+json",
        "wasm": "application/wasm", "mp3": "audio/mpeg", "png": "image/png", "jpg": "image/jpeg",
        "svg": "image/svg+xml", "ico": "image/x-icon", "txt": "text/plain; charset=utf-8",
        "woff2": "font/woff2", "woff": "font/woff", "ttf": "font/ttf", "caf": "audio/x-caf", "wav": "audio/wav"
    ]

    private func send(_ c: NWConnection, _ status: String, _ headers: [String: String], _ body: Data) {
        var h = "HTTP/1.1 \(status)\r\n"
        var all = headers
        all["Content-Length"] = String(body.count)
        all["Connection"] = "close"
        all["Accept-Ranges"] = "bytes"
        for (k, v) in all { h += "\(k): \(v)\r\n" }
        h += "\r\n"
        var out = Data(h.utf8)
        out.append(body)
        c.send(content: out, completion: .contentProcessed { _ in c.cancel() })
    }

    private func respond(_ c: NWConnection, _ head: String) {
        let lines = head.components(separatedBy: "\r\n")
        let parts = (lines.first ?? "").split(separator: " ")
        guard parts.count >= 2, let root = root else { return send(c, "400 Bad Request", [:], Data()) }
        var path = String(parts[1])
        if let q = path.firstIndex(where: { $0 == "?" || $0 == "#" }) { path = String(path[..<q]) }
        path = path.removingPercentEncoding ?? path
        if path.hasSuffix("/") { path += "index.html" }
        if path.contains("..") { return send(c, "403 Forbidden", [:], Data()) }
        let file = root.appendingPathComponent(String(path.dropFirst()))
        guard let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            return send(c, "404 Not Found", ["Content-Type": "text/plain"], Data("not found".utf8))
        }
        let type = LocalServer.mime[file.pathExtension.lowercased()] ?? "application/octet-stream"
        var headers = ["Content-Type": type, "Cache-Control": "no-cache"]
        var rangeLine: String?
        for l in lines where l.lowercased().hasPrefix("range:") { rangeLine = l }
        if let rl = rangeLine, let eq = rl.firstIndex(of: "=") {
            let spec = rl[rl.index(after: eq)...].trimmingCharacters(in: .whitespaces)
            let bits = spec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
            if bits.count == 2 {
                let total = data.count
                var start = Int(bits[0]) ?? -1
                var end = Int(bits[1]) ?? -1
                if start < 0 && end >= 0 { start = max(0, total - end); end = total - 1 }
                if end < 0 || end >= total { end = total - 1 }
                if start >= 0 && start <= end && start < total {
                    headers["Content-Range"] = "bytes \(start)-\(end)/\(total)"
                    return send(c, "206 Partial Content", headers, data.subdata(in: start..<(end + 1)))
                }
                headers["Content-Range"] = "bytes */\(total)"
                return send(c, "416 Range Not Satisfiable", headers, Data())
            }
        }
        send(c, "200 OK", headers, data)
    }
}
