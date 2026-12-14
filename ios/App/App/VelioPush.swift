import Foundation
import UIKit
import UserNotifications
import Capacitor

/// Real push notifications for the VELIO app (APNs).
///
/// After sign-in the site calls VelioPush.register(): the first time iOS asks for permission, then the app
/// registers with APNs and returns the device token, which the site saves through velio-api
/// (src/lib/velio/push.ts, stripe-api/lib/push.js). velio-api sends the notifications straight to Apple.
/// Notifications show while the app is open too, and tapping one hands its "velio" payload
/// (peer, chatId, jobId) to the site, which opens that chat.
final class VelioPushCenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = VelioPushCenter()

    weak var plugin: VelioPushPlugin?
    /// A tap that arrived before the site was ready (cold start from a notification).
    private var pendingTap: [String: Any]?
    private var webReady = false
    private var waiters: [(String?, String?) -> Void] = []

    /// Called from AppDelegate before launch finishes, so a tap that launched the app is not lost.
    func install() {
        UNUserNotificationCenter.current().delegate = self
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        let data = (info["velio"] as? [String: Any]) ?? [:]
        DispatchQueue.main.async {
            if self.webReady, let plugin = self.plugin {
                plugin.notifyListeners("tap", data: data)
            } else {
                self.pendingTap = data
            }
        }
        completionHandler()
    }

    func takePendingTap() -> [String: Any]? {
        webReady = true
        let tap = pendingTap
        pendingTap = nil
        return tap
    }

    func waitForToken(_ done: @escaping (String?, String?) -> Void) {
        DispatchQueue.main.async {
            self.waiters.append(done)
            UIApplication.shared.registerForRemoteNotifications()
        }
    }

    func didRegister(deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        finish(token: token, error: nil)
    }

    func didFail(error: Error) {
        finish(token: nil, error: error.localizedDescription)
    }

    private func finish(token: String?, error: String?) {
        DispatchQueue.main.async {
            let list = self.waiters
            self.waiters.removeAll()
            for done in list { done(token, error) }
        }
    }
}

@objc(VelioPushPlugin)
public class VelioPushPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    public let identifier = "VelioPushPlugin"
    public let jsName = "VelioPush"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "register", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPendingTap", returnType: CAPPluginReturnPromise)
    ]

    override public func load() {
        VelioPushCenter.shared.plugin = self
    }

    @objc func register(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            guard granted else {
                call.resolve(["granted": false])
                return
            }
            VelioPushCenter.shared.waitForToken { token, error in
                if let token {
                    call.resolve(["granted": true, "token": token, "env": VelioPushPlugin.apnsEnvironment])
                } else {
                    call.reject(error ?? "Kunde inte aktivera notiser", "REGISTRATION_FAILED")
                }
            }
        }
    }

    @objc func getPendingTap(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let tap = VelioPushCenter.shared.takePendingTap() {
                call.resolve(["data": tap])
            } else {
                call.resolve([:])
            }
        }
    }

    /// Debug builds talk to the APNs sandbox, TestFlight and App Store builds to production.
    static var apnsEnvironment: String {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }
}
