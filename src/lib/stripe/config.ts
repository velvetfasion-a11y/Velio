export type CheckoutOrder = {
  offerId: string;
  jobId: string;
  jobTitle: string;
  workerName: string;
  whenLabel?: string;
  priceSek: number;
  /** Set when paying an approved Tilläggsbelopp instead of the offer. */
  extraChargeId?: string;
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

/** Only a real Stripe test key (pk_test_) may show test-mode copy. Live keys and an unconfigured checkout stay unlabeled. */
export function showTestBadge() {
  return paymentsMode() === "test";
}

/** The offer is what the worker is paid. The customer also pays a 10% VELIO fee. */
export function quoteBreakdown(priceSek: number) {
  const work = Math.max(0, Math.round(priceSek));
  const fee = Math.round(work * 0.1);
  const total = work + fee;
  return { work, fee, total };
}

/** The one sentence about money, used everywhere the customer is about to pay. True to velio-api: the total is charged now and kept by VELIO until the customer approves the job. */
export function payNowSentence(totalSek: number, workerName?: string) {
  const who = (workerName || "").trim() || "utföraren";
  return `Du betalar ${sek(totalSek)} nu. Pengarna går till ${who} först när du godkänt jobbet.`;
}

/** velio-api also pays out automatically 48 h after the worker marks the job done, unless the customer reports a problem. */
export const AUTO_RELEASE_NOTE = "Om du inte svarar betalas pengarna ut automatiskt 48 timmar efter att jobbet markerats som klart. Är något fel? Tryck på Rapportera problem i chatten innan dess.";

/** Shown before anything is paid: a booking request costs nothing. */
export function nothingPaidYetSentence(workerName?: string) {
  const who = (workerName || "").trim() || "utföraren";
  return `Du betalar inget nu. När ${who} har svarat och ni är överens om priset betalar du i appen. Pengarna går till ${who} först när du godkänt jobbet.`;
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
