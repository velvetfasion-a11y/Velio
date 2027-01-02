/**
 * Bridge to the native iOS Stripe plugin (VelioStripePayPlugin in ios/App/App/VelioStripePay.swift).
 * Supports native Apple Pay (PassKit via STPApplePayContext) and native Stripe PaymentSheet
 * (Apple Pay + saved cards + new card + Klarna via velio://stripe-redirect).
 */

export type NativePayStatus = "succeeded" | "canceled" | "failed";

export type NativePayResult = {
  status: NativePayStatus;
  message?: string;
};

export type NativeApplePayAvailability = {
  supported: boolean;
  merchantId?: string;
  reason?: string;
};

type NativeStripePayPlugin = {
  canMakeApplePay: () => Promise<NativeApplePayAvailability>;
  payWithApplePay: (options: {
    publishableKey: string;
    clientSecret: string;
    amountOre: number;
    label: string;
    merchantCountryCode?: string;
    currencyCode?: string;
  }) => Promise<NativePayResult>;
  presentPaymentSheet: (options: {
    publishableKey: string;
    clientSecret: string;
    customerId?: string;
    customerSessionClientSecret?: string;
    merchantDisplayName?: string;
    returnURL?: string;
    applePay?: boolean;
    merchantCountryCode?: string;
  }) => Promise<NativePayResult>;
};

export const IOS_STRIPE_RETURN_URL = "velio://stripe-redirect";

function plugin(): NativeStripePayPlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  const p = cap?.Plugins?.VelioStripePay as NativeStripePayPlugin | undefined;
  return p && typeof p.presentPaymentSheet === "function" ? p : null;
}

export function hasNativeStripePay(): boolean {
  return plugin() !== null;
}

export async function checkNativeApplePay(): Promise<NativeApplePayAvailability> {
  const p = plugin();
  if (!p) return { supported: false, reason: "not_ios_app" };
  try {
    return await p.canMakeApplePay();
  } catch {
    return { supported: false, reason: "check_failed" };
  }
}

export async function payWithNativeApplePay(options: {
  publishableKey: string;
  clientSecret: string;
  amountOre: number;
  label?: string;
}): Promise<NativePayResult> {
  const p = plugin();
  if (!p) return { status: "failed", message: "Apple Pay är inte tillgängligt här." };
  return p.payWithApplePay({
    publishableKey: options.publishableKey,
    clientSecret: options.clientSecret,
    amountOre: Math.round(options.amountOre),
    label: options.label || "VELIO",
    merchantCountryCode: "SE",
    currencyCode: "SEK",
  });
}

export async function presentNativePaymentSheet(options: {
  publishableKey: string;
  clientSecret: string;
  customerId?: string;
  customerSessionClientSecret?: string;
  applePay?: boolean;
}): Promise<NativePayResult> {
  const p = plugin();
  if (!p) return { status: "failed", message: "Betalningsvyn kunde inte öppnas." };
  return p.presentPaymentSheet({
    publishableKey: options.publishableKey,
    clientSecret: options.clientSecret,
    ...(options.customerId ? { customerId: options.customerId } : {}),
    ...(options.customerSessionClientSecret ? { customerSessionClientSecret: options.customerSessionClientSecret } : {}),
    merchantDisplayName: "VELIO",
    returnURL: IOS_STRIPE_RETURN_URL,
    applePay: options.applePay !== false,
    merchantCountryCode: "SE",
  });
}
