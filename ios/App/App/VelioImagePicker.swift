import Foundation
import PhotosUI
import UIKit
import Capacitor

/// Native photo picker for the VELIO app.
///
/// The site's <input type="file"> photo fields (profile picture, provider portfolio and job photos) are
/// routed here by the app-only script in scripts/prepare-www.mjs, because the web view's built-in file
/// chooser is unreliable inside this SwiftUI-hosted web view. Offers camera or photo library
/// (PHPicker needs no photo permission), and always returns upright JPEGs of at most 2000 px, so HEIC
/// photos and huge originals never reach the site.
@objc(VelioImagePickerPlugin)
public class VelioImagePickerPlugin: CAPInstancePlugin, CAPBridgedPlugin, PHPickerViewControllerDelegate, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    public let identifier = "VelioImagePickerPlugin"
    public let jsName = "VelioImagePicker"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise)
    ]

    private var pendingCall: CAPPluginCall?
    private static let maxSide: CGFloat = 2000

    @objc func pick(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            self?.present(call)
        }
    }

    private func presenter() -> UIViewController? {
        var top = bridge?.viewController
        while let next = top?.presentedViewController { top = next }
        return top
    }

    private func present(_ call: CAPPluginCall) {
        guard pendingCall == nil else {
            call.reject("En bildväljare är redan öppen", "BUSY")
            return
        }
        guard let top = presenter() else {
            call.reject("Kunde inte öppna bildväljaren", "FAILED")
            return
        }
        pendingCall = call
        let multiple = call.getBool("multiple") ?? false
        let limit = max(1, min(call.getInt("limit") ?? 6, 10))

        let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        if UIImagePickerController.isSourceTypeAvailable(.camera) {
            sheet.addAction(UIAlertAction(title: "Ta foto", style: .default) { [weak self] _ in
                self?.openCamera(from: top)
            })
        }
        sheet.addAction(UIAlertAction(title: "Välj från bilder", style: .default) { [weak self] _ in
            self?.openLibrary(from: top, multiple: multiple, limit: limit)
        })
        sheet.addAction(UIAlertAction(title: "Avbryt", style: .cancel) { [weak self] _ in
            self?.finish(reject: "Avbröts", code: "CANCELLED")
        })
        if let pop = sheet.popoverPresentationController {
            pop.sourceView = top.view
            pop.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.maxY - 1, width: 1, height: 1)
            pop.permittedArrowDirections = []
        }
        top.present(sheet, animated: true)
    }

    private func openLibrary(from top: UIViewController, multiple: Bool, limit: Int) {
        var config = PHPickerConfiguration()
        config.filter = .images
        config.selectionLimit = multiple ? limit : 1
        config.preferredAssetRepresentationMode = .current
        let picker = PHPickerViewController(configuration: config)
        picker.delegate = self
        top.present(picker, animated: true)
    }

    private func openCamera(from top: UIViewController) {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = self
        top.present(picker, animated: true)
    }

    // MARK: PHPickerViewControllerDelegate
    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        if results.isEmpty {
            finish(reject: "Avbröts", code: "CANCELLED")
            return
        }
        var images = [[String: String]?](repeating: nil, count: results.count)
        let group = DispatchGroup()
        for (index, result) in results.enumerated() {
            guard result.itemProvider.canLoadObject(ofClass: UIImage.self) else { continue }
            group.enter()
            result.itemProvider.loadObject(ofClass: UIImage.self) { object, _ in
                if let image = object as? UIImage, let item = Self.encode(image, index: index) {
                    DispatchQueue.main.async { images[index] = item }
                }
                group.leave()
            }
        }
        group.notify(queue: .main) { [weak self] in
            let ok = images.compactMap { $0 }
            if ok.isEmpty {
                self?.finish(reject: "Bilden kunde inte läsas", code: "FAILED")
            } else {
                self?.finish(images: ok)
            }
        }
    }

    // MARK: UIImagePickerControllerDelegate
    public func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        picker.dismiss(animated: true)
        if let image = info[.originalImage] as? UIImage, let item = Self.encode(image, index: 0) {
            finish(images: [item])
        } else {
            finish(reject: "Bilden kunde inte läsas", code: "FAILED")
        }
    }

    public func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
        finish(reject: "Avbröts", code: "CANCELLED")
    }

    // MARK: Helpers
    private func finish(images: [[String: String]]) {
        let call = pendingCall
        pendingCall = nil
        call?.resolve(["images": images])
    }

    private func finish(reject message: String, code: String) {
        let call = pendingCall
        pendingCall = nil
        call?.reject(message, code)
    }

    /// Upright JPEG, longest side at most maxSide, as base64.
    private static func encode(_ image: UIImage, index: Int) -> [String: String]? {
        let size = image.size
        guard size.width > 0, size.height > 0 else { return nil }
        let scale = min(1, maxSide / max(size.width, size.height))
        let target = CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size: target, format: format)
        let jpeg = renderer.jpegData(withCompressionQuality: 0.85) { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
        return ["base64": jpeg.base64EncodedString(), "type": "image/jpeg", "name": "foto-\(index + 1).jpg"]
    }
}
