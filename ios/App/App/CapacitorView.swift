import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        VelioBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// Serves the Next.js static export the way GitHub Pages does: /about loads
/// /about/index.html. Capacitor's default router sends every extensionless path to
/// the root index.html, which would show the home page on a full reload of a sub page.
final class VelioBridgeViewController: CAPBridgeViewController {
    override func router() -> Router {
        StaticExportRouter()
    }
}

struct StaticExportRouter: Router {
    var basePath: String = ""

    func route(for path: String) -> String {
        guard URL(fileURLWithPath: path).pathExtension.isEmpty else {
            return basePath + path
        }
        var trimmed = path
        while trimmed.hasSuffix("/") { trimmed.removeLast() }
        if !trimmed.isEmpty {
            let page = basePath + trimmed + "/index.html"
            if FileManager.default.fileExists(atPath: page) { return page }
            let flat = basePath + trimmed + ".html"
            if FileManager.default.fileExists(atPath: flat) { return flat }
        }
        return basePath + "/index.html"
    }
}
