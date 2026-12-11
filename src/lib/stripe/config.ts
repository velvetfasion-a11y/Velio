export type CheckoutOrder = {
  offerId: string;
  jobId: string;
  jobTitle: string;
  workerName: string;
  whenLabel?: string;
  priceSek: number;
};

/** In-app payments. Live keys charge real cards, test keys use Stripe test mode, no key stays in the local demo. */

export function stripePublishableKey() {
  return (process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "").trim();
}

export function paymentsApiBase() {
  return (process.env.NEXT_PUBLIC_VELIO_API_BASE || "").replace(/\/$/, "");
}

export function paymentsMode(): "live" | "test" | "demo" {
  const key = stripePublishableKey();
  if (!paymentsApiBase()) return "demo";
  if (key.startsWith("pk_live_")) return "live";
  if (key.startsWith("pk_test_")) return "test";
  return "demo";
}

/** Stripe is wired (test or live): checkout must go through a real PaymentIntent. */
export function paymentsConnected() {
  return paymentsMode() !== "demo";
}

export function showTestBadge() {
  return paymentsMode() !== "live";
}

/** The offer is what the worker is paid. The customer also pays a 10% VELIO fee. */
export function quoteBreakdown(priceSek: number) {
  const work = Math.max(0, Math.round(priceSek));
  const fee = Math.round(work * 0.1);
  const total = work + fee;
  return { work, fee, total };
}

export function paymentReturnUrl() {
  if (typeof window === "undefined") return "";
  const url = new URL(window.location.href);
  for (const key of ["payment_intent", "payment_intent_client_secret", "redirect_status"]) url.searchParams.delete(key);
  return url.toString();
}

export function sek(value: number) {
  return `${new Intl.NumberFormat("sv-SE").format(value)} kr`;
}
