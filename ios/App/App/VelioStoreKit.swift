import Foundation
import StoreKit
import UIKit
import Capacitor

/// Native StoreKit 2 In-App Purchase plugin for VELIO Guldram weekly auto-renewable subscription.
@objc(VelioStoreKitPlugin)
public class VelioStoreKitPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    public let identifier = "VelioStoreKitPlugin"
    public let jsName = "VelioStoreKit"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getProduct", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "manageSubscriptions", returnType: CAPPluginReturnPromise),
    ]

    private var updatesTask: Task<Void, Never>?

    public override func load() {
        super.load()
        updatesTask = Task.detached(priority: .background) {
            for await result in Transaction.updates {
                if case .verified(let transaction) = result {
                    await transaction.finish()
                }
            }
        }
    }

    deinit {
        updatesTask?.cancel()
    }

    @objc func getProduct(_ call: CAPPluginCall) {
        let productId = call.getString("productId") ?? "nu.velio.app.guldram.weekly"
        Task {
            do {
                let products = try await Product.products(for: [productId])
                guard let product = products.first else {
                    call.resolve(["available": false])
                    return
                }
                call.resolve([
                    "available": true,
                    "id": product.id,
                    "displayName": product.displayName,
                    "description": product.description,
                    "displayPrice": product.displayPrice,
                    "price": NSDecimalNumber(decimal: product.price).doubleValue,
                    "currency": product.priceFormatStyle.currencyCode,
                ])
            } catch {
                call.resolve(["available": false])
            }
        }
    }

    @objc func purchase(_ call: CAPPluginCall) {
        let productId = call.getString("productId") ?? "nu.velio.app.guldram.weekly"
        let tokenStr = call.getString("appAccountToken")
        Task {
            do {
                let products = try await Product.products(for: [productId])
                guard let product = products.first else {
                    call.reject("Guldram aktiveras hos Apple just nu. Försök igen om en liten stund.", "PRODUCT_UNAVAILABLE")
                    return
                }

                var options: Set<Product.PurchaseOption> = []
                if let tokenStr, let uuid = UUID(uuidString: tokenStr) {
                    options.insert(.appAccountToken(uuid))
                }

                let result = try await product.purchase(options: options)
                switch result {
                case .success(let verification):
                    switch verification {
                    case .verified(let tx):
                        let jws = verification.jwsRepresentation
                        await tx.finish()
                        call.resolve([
                            "status": "purchased",
                            "signedTransactionInfo": jws,
                            "transactionId": String(tx.id),
                            "originalTransactionId": String(tx.originalID),
                            "productId": tx.productID,
                        ])
                    case .unverified(_, let verifyError):
                        call.reject("Apple kunde inte verifiera köpet: \(verifyError.localizedDescription)", "UNVERIFIED")
                    }
                case .userCancelled:
                    call.resolve(["status": "cancelled"])
                case .pending:
                    call.resolve(["status": "pending"])
                @unknown default:
                    call.reject("Okänt köpstatus från Apple.", "UNKNOWN")
                }
            } catch {
                call.reject("Kunde inte slutföra köpet: \(error.localizedDescription)", "PURCHASE_FAILED")
            }
        }
    }

    @objc func restore(_ call: CAPPluginCall) {
        let productId = call.getString("productId")
        Task {
            do {
                try await AppStore.sync()
                var items: [[String: Any]] = []
                for await entitlement in Transaction.currentEntitlements {
                    if case .verified(let tx) = entitlement {
                        if let productId, !productId.isEmpty, tx.productID != productId {
                            continue
                        }
                        items.append([
                            "signedTransactionInfo": entitlement.jwsRepresentation,
                            "transactionId": String(tx.id),
                            "originalTransactionId": String(tx.originalID),
                            "productId": tx.productID,
                        ])
                    }
                }
                call.resolve(["transactions": items])
            } catch {
                call.reject("Kunde inte återställa köp: \(error.localizedDescription)", "RESTORE_FAILED")
            }
        }
    }

    @objc func manageSubscriptions(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let scene = UIApplication.shared.connectedScenes
                .compactMap({ $0 as? UIWindowScene })
                .first(where: { $0.activationState == .foregroundActive })
                ?? UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
                call.reject("Kunde inte öppna prenumerationsinställningar.", "NO_SCENE")
                return
            }
            do {
                try await AppStore.showManageSubscriptions(in: scene)
                call.resolve(["ok": true])
            } catch {
                call.reject("Kunde inte öppna prenumerationsinställningar: \(error.localizedDescription)", "MANAGE_FAILED")
            }
        }
    }
}
