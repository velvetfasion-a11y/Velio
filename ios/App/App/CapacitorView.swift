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
    /// Native Google sign-in (Google blocks OAuth inside web views). See VelioGoogleAuth.swift.
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(VelioGoogleAuthPlugin())
        bridge?.registerPluginInstance(VelioAppleAuthPlugin())
        bridge?.registerPluginInstance(VelioImagePickerPlugin())
        bridge?.registerPluginInstance(VelioPushPlugin())
        bridge?.registerPluginInstance(VelioStripePayPlugin())
        bridge?.registerPluginInstance(VelioStoreKitPlugin())
    }

    /// SwiftUI's .ignoresSafeArea() also zeroes the safe area the web view sees, so the page's
    /// env(safe-area-inset-*) was 0 and the top bar sat under the status bar. Hand the real device
    /// insets back to the web view while keeping it full-bleed.
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard let window = view.window else { return }
        let device = window.safeAreaInsets
        let current = additionalSafeAreaInsets
        let inherited = UIEdgeInsets(
            top: view.safeAreaInsets.top - current.top,
            left: view.safeAreaInsets.left - current.left,
            bottom: view.safeAreaInsets.bottom - current.bottom,
            right: view.safeAreaInsets.right - current.right
        )
        let needed = UIEdgeInsets(
            top: max(0, device.top - inherited.top),
            left: max(0, device.left - inherited.left),
            bottom: max(0, device.bottom - inherited.bottom),
            right: max(0, device.right - inherited.right)
        )
        if needed != current { additionalSafeAreaInsets = needed }
    }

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
