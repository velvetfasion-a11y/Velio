import Foundation
import PassKit
import UIKit
import Capacitor
import StripeCore
import StripeApplePay
import StripePaymentSheet

/// Native Stripe payment plugin for the VELIO iOS app.
///
/// - Direct Apple Pay via PassKit / STPApplePayContext (primary button when provisioned & ready).
/// - Native Stripe PaymentSheet for saved cards, Visa/Mastercard, Klarna (velio://stripe-redirect),
///   and Apple Pay.
@objc(VelioStripePayPlugin)
public class VelioStripePayPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    public let identifier = "VelioStripePayPlugin"
    public let jsName = "VelioStripePay"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "canMakeApplePay", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "payWithApplePay", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentPaymentSheet", returnType: CAPPluginReturnPromise),
    ]

    private var activeApplePayFlow: ApplePayFlow?
    private var activePaymentSheet: PaymentSheet?

    private static func configuredMerchantId() -> String {
        let raw = Bundle.main.infoDictionary?["VelioApplePayMerchantID"] as? String ?? ""
        return raw.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func topPresenter() -> UIViewController? {
        guard var vc = bridge?.viewController else { return nil }
        while let presented = vc.presentedViewController {
            vc = presented
        }
        return vc
    }

    @objc func canMakeApplePay(_ call: CAPPluginCall) {
        let merchantId = Self.configuredMerchantId()
        guard !merchantId.isEmpty else {
            call.resolve(["supported": false, "reason": "merchant_not_provisioned"])
            return
        }
        let supported = StripeAPI.deviceSupportsApplePay()
        call.resolve([
            "supported": supported,
            "merchantId": merchantId,
            "reason": supported ? "ready" : "device_not_ready",
        ])
    }

    @objc func payWithApplePay(_ call: CAPPluginCall) {
        Task { @MainActor [weak self] in
            self?.startApplePay(call)
        }
    }

    @MainActor
    private func startApplePay(_ call: CAPPluginCall) {
        let publishableKey = (call.getString("publishableKey") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let clientSecret = (call.getString("clientSecret") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let amountOre = call.getInt("amountOre") ?? 0
        let label = (call.getString("label") ?? "VELIO").trimmingCharacters(in: .whitespacesAndNewlines)
        let countryCode = (call.getString("merchantCountryCode") ?? "SE").trimmingCharacters(in: .whitespacesAndNewlines)
        let currencyCode = (call.getString("currencyCode") ?? "SEK").trimmingCharacters(in: .whitespacesAndNewlines)
        let merchantId = Self.configuredMerchantId()

        guard !publishableKey.isEmpty, !clientSecret.isEmpty, amountOre > 0 else {
            call.resolve(["status": "failed", "message": "Betalningen kunde inte startas."])
            return
        }
        guard !merchantId.isEmpty, StripeAPI.deviceSupportsApplePay() else {
            call.resolve(["status": "failed", "message": "Apple Pay är inte tillgängligt på den här enheten just nu."])
            return
        }

        StripeAPI.defaultPublishableKey = publishableKey
        let request = StripeAPI.paymentRequest(
            withMerchantIdentifier: merchantId,
            country: countryCode.isEmpty ? "SE" : countryCode,
            currency: currencyCode.isEmpty ? "SEK" : currencyCode
        )
        let decimalAmount = NSDecimalNumber(value: amountOre).dividing(by: NSDecimalNumber(value: 100))
        request.paymentSummaryItems = [
            PKPaymentSummaryItem(label: label.isEmpty ? "VELIO" : label, amount: decimalAmount),
        ]

        let flow = ApplePayFlow(clientSecret: clientSecret) { [weak self] result in
            self?.activeApplePayFlow = nil
            call.resolve(result)
        }
        guard let context = STPApplePayContext(paymentRequest: request, delegate: flow) else {
            call.resolve(["status": "failed", "message": "Apple Pay kunde inte öppnas."])
            return
        }
        flow.context = context
        self.activeApplePayFlow = flow
        context.presentApplePay()
    }

    @objc func presentPaymentSheet(_ call: CAPPluginCall) {
        Task { @MainActor [weak self] in
            self?.startPaymentSheet(call)
        }
    }

    @MainActor
    private func startPaymentSheet(_ call: CAPPluginCall) {
        let publishableKey = (call.getString("publishableKey") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let clientSecret = (call.getString("clientSecret") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let customerId = (call.getString("customerId") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let customerSession = (call.getString("customerSessionClientSecret") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let merchantDisplayName = (call.getString("merchantDisplayName") ?? "VELIO").trimmingCharacters(in: .whitespacesAndNewlines)
        let returnURL = (call.getString("returnURL") ?? "velio://stripe-redirect").trimmingCharacters(in: .whitespacesAndNewlines)
        let countryCode = (call.getString("merchantCountryCode") ?? "SE").trimmingCharacters(in: .whitespacesAndNewlines)
        let includeApplePay = call.getBool("applePay") ?? true

        guard !publishableKey.isEmpty, !clientSecret.isEmpty else {
            call.resolve(["status": "failed", "message": "Betalningen kunde inte startas."])
            return
        }
        guard let presenter = topPresenter() else {
            call.resolve(["status": "failed", "message": "Betalningsvyn kunde inte öppnas."])
            return
        }

        StripeAPI.defaultPublishableKey = publishableKey

        var config = PaymentSheet.Configuration()
        config.merchantDisplayName = merchantDisplayName.isEmpty ? "VELIO" : merchantDisplayName
        config.returnURL = returnURL.isEmpty ? "velio://stripe-redirect" : returnURL
        config.allowsDelayedPaymentMethods = false

        if !customerId.isEmpty && !customerSession.isEmpty {
            config.customer = .init(id: customerId, customerSessionClientSecret: customerSession)
        }

        let merchantId = Self.configuredMerchantId()
        if includeApplePay && !merchantId.isEmpty && StripeAPI.deviceSupportsApplePay() {
            config.applePay = .init(
                merchantId: merchantId,
                merchantCountryCode: countryCode.isEmpty ? "SE" : countryCode
            )
        }

        var appearance = PaymentSheet.Appearance()
        appearance.cornerRadius = 12
        let brandBrown = UIColor(red: 107.0 / 255.0, green: 66.0 / 255.0, blue: 38.0 / 255.0, alpha: 1.0)
        appearance.colors.primary = brandBrown
        appearance.colors.background = .white
        appearance.colors.componentBackground = .white
        appearance.colors.componentBorder = UIColor(red: 230.0 / 255.0, green: 225.0 / 255.0, blue: 219.0 / 255.0, alpha: 1.0)
        appearance.primaryButton.backgroundColor = brandBrown
        appearance.primaryButton.textColor = .white
        config.appearance = appearance

        let sheet = PaymentSheet(paymentIntentClientSecret: clientSecret, configuration: config)
        self.activePaymentSheet = sheet
        sheet.present(from: presenter) { [weak self] result in
            self?.activePaymentSheet = nil
            switch result {
            case .completed:
                call.resolve(["status": "succeeded"])
            case .canceled:
                call.resolve(["status": "canceled"])
            case .failed(let error):
                call.resolve(["status": "failed", "message": error.localizedDescription])
            }
        }
    }
}

@MainActor
private final class ApplePayFlow: NSObject, ApplePayContextDelegate {
    let clientSecret: String
    let finish: ([String: Any]) -> Void
    var context: STPApplePayContext?
    private var finished = false

    init(clientSecret: String, finish: @escaping ([String: Any]) -> Void) {
        self.clientSecret = clientSecret
        self.finish = finish
    }

    func applePayContext(
        _ context: STPApplePayContext,
        didCreatePaymentMethod paymentMethod: StripeAPI.PaymentMethod,
        paymentInformation: PKPayment
    ) async throws -> String {
        return clientSecret
    }

    func applePayContext(
        _ context: STPApplePayContext,
        didCompleteWith status: STPApplePayContext.PaymentStatus,
        error: Error?
    ) {
        guard !finished else { return }
        finished = true
        self.context = nil
        switch status {
        case .success:
            finish(["status": "succeeded"])
        case .userCancellation:
            finish(["status": "canceled"])
        case .error:
            finish(["status": "failed", "message": error?.localizedDescription ?? "Betalningen gick inte igenom."])
        @unknown default:
            finish(["status": "failed", "message": "Betalningen gick inte igenom."])
        }
    }
}
