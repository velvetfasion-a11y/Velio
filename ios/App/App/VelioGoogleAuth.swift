import Foundation
import AuthenticationServices
import CryptoKit
import UIKit
import Capacitor

/// Native Google sign-in for the VELIO app.
///
/// Google refuses OAuth inside embedded web views (disallowed_useragent), so the web view cannot run
/// Firebase's signInWithPopup. This plugin runs the OAuth 2.0 authorization code flow with PKCE in the
/// system browser session (ASWebAuthenticationSession), using the Google iOS OAuth client of the
/// Firebase iOS app nu.velio.app (project velio-se). It returns the Google ID token, and the site then
/// signs the Firebase web SDK in with it (signInWithCredential). The iOS client is public (no secret);
/// the redirect is its reversed client ID URL scheme.
@objc(VelioGoogleAuthPlugin)
public class VelioGoogleAuthPlugin: CAPInstancePlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "VelioGoogleAuthPlugin"
    public let jsName = "VelioGoogleAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "signIn", returnType: CAPPluginReturnPromise)
    ]

    private static let clientID = "163550522853-93f52mc366rn3v6me26fogcklj6jj1v0.apps.googleusercontent.com"
    private static let redirectScheme = "com.googleusercontent.apps.163550522853-93f52mc366rn3v6me26fogcklj6jj1v0"
    private static let redirectURI = redirectScheme + ":/oauthredirect"

    private var session: ASWebAuthenticationSession?

    @objc func signIn(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            self?.start(call)
        }
    }

    private func start(_ call: CAPPluginCall) {
        let verifier = Self.randomString(byteCount: 32)
        let state = Self.randomString(byteCount: 16)
        let challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))

        var components = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        components.queryItems = [
            URLQueryItem(name: "client_id", value: Self.clientID),
            URLQueryItem(name: "redirect_uri", value: Self.redirectURI),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: "openid email profile"),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "prompt", value: "select_account")
        ]
        guard let url = components.url else {
            call.reject("Could not build the Google sign-in URL", "FAILED")
            return
        }

        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: Self.redirectScheme) { [weak self] callbackURL, error in
            self?.session = nil
            if let error = error {
                let code = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin ? "CANCELLED" : "FAILED"
                call.reject(error.localizedDescription, code)
                return
            }
            guard let callbackURL = callbackURL,
                  let items = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false)?.queryItems else {
                call.reject("Google sign-in returned no result", "FAILED")
                return
            }
            let query = Dictionary(items.compactMap { item in item.value.map { (item.name, $0) } }, uniquingKeysWith: { first, _ in first })
            if let err = query["error"] {
                call.reject(err, err == "access_denied" ? "CANCELLED" : "FAILED")
                return
            }
            guard query["state"] == state, let code = query["code"] else {
                call.reject("Google sign-in response did not match the request", "FAILED")
                return
            }
            self?.exchange(code: code, verifier: verifier, call: call)
        }
        session.presentationContextProvider = self
        session.prefersEphemeralWebBrowserSession = false
        self.session = session
        if !session.start() {
            self.session = nil
            call.reject("Could not open the Google sign-in session", "FAILED")
        }
    }

    private func exchange(code: String, verifier: String, call: CAPPluginCall) {
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var form = URLComponents()
        form.queryItems = [
            URLQueryItem(name: "client_id", value: Self.clientID),
            URLQueryItem(name: "code", value: code),
            URLQueryItem(name: "code_verifier", value: verifier),
            URLQueryItem(name: "redirect_uri", value: Self.redirectURI),
            URLQueryItem(name: "grant_type", value: "authorization_code")
        ]
        request.httpBody = form.percentEncodedQuery?.data(using: .utf8)

        URLSession.shared.dataTask(with: request) { data, _, error in
            guard error == nil, let data = data,
                  let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let idToken = json["id_token"] as? String else {
                call.reject("Google did not return an ID token", "FAILED")
                return
            }
            // The Firebase backend verifies the signature; here only check it was issued for this client.
            let claims = Self.claims(of: idToken)
            guard claims?["aud"] as? String == Self.clientID else {
                call.reject("Google ID token was not issued for this app", "FAILED")
                return
            }
            call.resolve(["idToken": idToken])
        }.resume()
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        if let window = bridge?.viewController?.view.window { return window }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap { $0.windows }.first(where: { $0.isKeyWindow }) ?? ASPresentationAnchor()
    }

    private static func randomString(byteCount: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        _ = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        return base64URL(Data(bytes))
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func claims(of jwt: String) -> [String: Any]? {
        let parts = jwt.split(separator: ".")
        guard parts.count == 3 else { return nil }
        var payload = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while payload.count % 4 != 0 { payload += "=" }
        guard let data = Data(base64Encoded: payload) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
}
