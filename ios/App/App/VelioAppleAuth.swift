import Foundation
import AuthenticationServices
import CryptoKit
import UIKit
import Capacitor

/// Native Sign in with Apple for the VELIO iOS app.
/// Uses ASAuthorizationAppleIDProvider, generates a cryptographically secure random nonce,
/// and returns { idToken, rawNonce, fullName, givenName, familyName, email } to JS so
/// Firebase Auth can sign in via OAuthProvider("apple.com").credential({ idToken, rawNonce }).
@objc(VelioAppleAuthPlugin)
public class VelioAppleAuthPlugin: CAPInstancePlugin, CAPBridgedPlugin, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    public let identifier = "VelioAppleAuthPlugin"
    public let jsName = "VelioAppleAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "signIn", returnType: CAPPluginReturnPromise)
    ]

    private var pendingCall: CAPPluginCall?
    private var currentNonce: String?

    @objc func signIn(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            self?.start(call)
        }
    }

    private func start(_ call: CAPPluginCall) {
        if pendingCall != nil {
            call.reject("Sign in with Apple is already in progress", "IN_PROGRESS")
            return
        }
        let rawNonce = Self.randomNonceString()
        currentNonce = rawNonce
        pendingCall = call

        let provider = ASAuthorizationAppleIDProvider()
        let request = provider.createRequest()
        request.requestedScopes = [.fullName, .email]
        request.nonce = Self.sha256(rawNonce)

        let controller = ASAuthorizationController(authorizationRequests: [request])
        controller.delegate = self
        controller.presentationContextProvider = self
        controller.performRequests()
    }

    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        if let window = bridge?.viewController?.view.window {
            return window
        }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        if let key = scenes.flatMap(\.windows).first(where: \.isKeyWindow) {
            return key
        }
        return scenes.first?.windows.first ?? UIWindow()
    }

    public func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        guard let call = pendingCall else { return }
        let rawNonce = currentNonce ?? ""
        pendingCall = nil
        currentNonce = nil

        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let tokenData = credential.identityToken,
              let idToken = String(data: tokenData, encoding: .utf8),
              !idToken.isEmpty else {
            call.reject("Apple did not return an identity token", "FAILED")
            return
        }

        let givenName = credential.fullName?.givenName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let familyName = credential.fullName?.familyName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let fullName = [givenName, familyName].filter { !$0.isEmpty }.joined(separator: " ")
        let email = credential.email?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

        var payload: [String: Any] = [
            "idToken": idToken,
            "rawNonce": rawNonce
        ]
        if !fullName.isEmpty { payload["fullName"] = fullName }
        if !givenName.isEmpty { payload["givenName"] = givenName }
        if !familyName.isEmpty { payload["familyName"] = familyName }
        if !email.isEmpty { payload["email"] = email }
        call.resolve(payload)
    }

    public func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        guard let call = pendingCall else { return }
        pendingCall = nil
        currentNonce = nil

        let nsError = error as NSError
        if nsError.domain == ASAuthorizationError.errorDomain,
           nsError.code == ASAuthorizationError.canceled.rawValue {
            call.reject("Cancelled", "CANCELLED")
            return
        }
        call.reject(error.localizedDescription, "FAILED")
    }

    private static func randomNonceString(length: Int = 32) -> String {
        let charset = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVXYZabcdefghijklmnopqrstuvwxyz-._")
        var result = ""
        var remaining = length
        while remaining > 0 {
            var bytes = [UInt8](repeating: 0, count: 16)
            _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
            for b in bytes {
                if remaining == 0 { break }
                if b < charset.count {
                    result.append(charset[Int(b)])
                    remaining -= 1
                }
            }
        }
        return result
    }

    private static func sha256(_ input: String) -> String {
        let data = Data(input.utf8)
        let hash = SHA256.hash(data: data)
        return hash.compactMap { String(format: "%02x", $0) }.joined()
    }
}
