import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";
import { safeError } from "@/lib/velio/safe-error";
import { hasNativeStripePay } from "@/lib/stripe/native-pay";

async function post<T>(path: string, body: Record<string, string | number | boolean>) {
  const base = paymentsApiBase();
  if (!base) throw new Error("Betaltjänsten är inte kopplad ännu");
  const token = await firebaseAuth().currentUser?.getIdToken();
  if (!token) throw new Error("Logga in igen");
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    const failure = new Error(safeError(data.error, "Något gick fel. Försök igen om en stund.", path.startsWith("/api/connect") ? "payout" : "general")) as Error & { code?: string };
    // Keep the backend's machine-readable code (e.g. worker_payouts_not_ready) for the error reporter.
    const code = (data as { code?: unknown }).code;
    if (typeof code === "string") failure.code = code;
    throw failure;
  }
  return data;
}

export type PaymentIntentResponse = {
  clientSecret: string;
  paymentIntentId: string;
  amount: number;
  currency: string;
  customerId?: string;
  customerSessionClientSecret?: string;
};

export function createPaymentIntent(offerId: string) {
  return post<PaymentIntentResponse>("/api/create-payment-intent", {
    offerId,
    ...(hasNativeStripePay() ? { platform: "ios" } : {}),
  });
}

export function getSaldoQuote(offerId: string) {
  return post<import("@/components/velio/saldo-payment").SaldoQuote>("/api/create-payment-intent", { action: "saldo_quote", offerId });
}

export function payWithSaldo(offerId: string, expectedOre: number) {
  return post<{ paid: boolean; paymentIntentId: string; amount: number; currency: string }>("/api/create-payment-intent", {
    action: "saldo_pay", offerId, expectedOre, consent: true,
  });
}

/** Customer approves a Tilläggsbelopp: returns the PaymentIntent for it (same endpoint, action "extra_pay"). */
export function payExtraCharge(jobId: string, extraId: string) {
  return post<PaymentIntentResponse>("/api/create-payment-intent", {
    action: "extra_pay",
    jobId,
    extraId,
    ...(hasNativeStripePay() ? { platform: "ios" } : {}),
  });
}

/** Dricks after an approved job: its own PaymentIntent, paid to the helper minus the card fee (same endpoint, action "tip_pay"). requestId makes a retry safe. */
export function payTip(jobId: string, amountSek: number, requestId: string) {
  return post<PaymentIntentResponse & { tipId: string }>("/api/create-payment-intent", {
    action: "tip_pay",
    jobId,
    amountSek,
    requestId,
    ...(hasNativeStripePay() ? { platform: "ios" } : {}),
  });
}

export type ConnectStatus = {
  accountId: string;
  onboardingStatus: "none" | "pending" | "complete" | string;
  accountState?: string;
  requirements?: string[];
  livemode?: boolean;
  replaced?: boolean;
  url?: string;
  /** Only sent while the server flag CONNECT_HIDDEN_ONBOARDING is on: show the in-app form instead of Stripe. */
  hiddenOnboarding?: boolean;
  onboardingMode?: "hidden" | "express" | "none" | string;
  bankLast4?: string;
  messages?: string[];
} & PayoutVerification;

/**
 * VE-36: helper-facing status of an in-app payout account.
 * verification: "verifying" = Verifieras, "ready" = Klar för utbetalning, "needs_info" = Behöver komplettering.
 * needs: what to send again (document | id_number | bank | details | terms | support).
 */
export type PayoutVerification = {
  verification?: "none" | "verifying" | "ready" | "needs_info" | "rejected" | string;
  needs?: string[];
  verificationErrors?: string[];
  payoutsEnabled?: boolean;
  idDocumentType?: string;
};

export type IdDocumentType = "passport" | "id_card" | "driving_license";

export type HiddenOnboardingResult = PayoutVerification & {
  accountId: string;
  onboardingStatus: string;
  accountState?: string;
  requirements?: string[];
  messages?: string[];
  bankLast4?: string;
};

export type HiddenPrefill = { givenName: string; middleName?: string; surname: string; nameReviewed?: boolean; dob: string; phone: string; nationality: string; verified: boolean };

/** In-app payout form (hidden onboarding): data we already know from BankID and the profile. */
export function hiddenOnboardingPrefill() {
  return post<HiddenPrefill>("/api/connect/account", { action: "hidden_prefill" });
}

/** Sends the in-app payout form. The bank account goes to the payment partner, not to Velio's database. */
export function submitHiddenOnboarding(form: Record<string, string>) {
  return post<HiddenOnboardingResult>("/api/connect/account", { ...form, action: "hidden_submit" });
}

/**
 * VE-36: photos of the helper's ID (front, and back for ID card / driving licence) as JPEG data URLs.
 * velio-api sends them straight to the payment partner; Velio does not store them.
 */
export function submitHiddenDocument(input: { documentType: IdDocumentType; documentFront: string; documentBack?: string }) {
  return post<HiddenOnboardingResult>("/api/connect/account", { ...input, action: "hidden_document" });
}

/** In-app bank change for accounts made with the in-app form. */
export function updateHiddenBank(bank: Record<string, string>) {
  return post<HiddenOnboardingResult>("/api/connect/account", { ...bank, action: "hidden_bank" });
}

/** Makes sure the worker has a Connect account in the API's Stripe mode (stale test accounts are replaced). */
export function createConnectAccount() {
  return post<ConnectStatus>("/api/connect/account", {});
}

/** Pulls the worker's onboarding status from Stripe and syncs it. */
export function connectStatus() {
  return post<ConnectStatus>("/api/connect/account", { action: "status" });
}

/** Hosted Stripe onboarding URL; Stripe returns the worker to velio.nu/?connect=klar. */
export function connectOnboardingLink() {
  return post<ConnectStatus>("/api/connect/account", { action: "link" });
}

/**
 * Fallback: hosted onboarding URL for the helper's existing payout account, used when the in-app form
 * cannot satisfy what is still required. Returns to velio.nu/?connect=klar.
 */
export function hostedPayoutLink() {
  return post<{ url: string }>("/api/connect/account", { action: "hosted_link" });
}

export function createAccountSession() {
  return post<{ clientSecret: string; livemode?: boolean }>("/api/connect/account-session", {});
}

export type WalletBalance = {
  connected: boolean;
  accountId: string;
  onboardingStatus: string;
  accountState?: string;
  available: number;
  pending: number;
  credited?: number;
  balance?: number;
  locked?: number;
  lockedUntil?: number | null;
  last4: string;
  accountKind: "bank" | "card" | "";
  bankName: string;
};

/** Withdrawable and pending kr plus the payout account (last 4 digits). */
export function walletBalance() {
  return post<WalletBalance>("/api/connect/account", { action: "balance" });
}

export type WithdrawalResult = { payoutId: string; method: "standard" | "instant"; amount: number; fee: number; net: number; status: string };

/** One withdrawal. "instant" costs 15 kr + 1,5 % (rounded up to whole kr), taken from the amount. requestId makes a retry safe. */
export function withdraw(amountSek: number, method: "standard" | "instant", requestId: string) {
  return post<WithdrawalResult>("/api/connect/account", { action: "payout", amountSek, method, requestId });
}

export type SavedPayoutBank = HiddenOnboardingResult & { bankName?: string; saved?: boolean };

/**
 * "Ta ut pengar": save the bank account for future withdrawals. The numbers go to velio-api, which forwards them
 * to Stripe; only last4, bank name and the Stripe external account id are kept. Errors carry code
 * "payout_setup_required" (finish payout registration first) or "bank_change_external" (change it on the Stripe page).
 */
export function savePayoutBank(bank: { iban: string } | { clearing: string; account: string }) {
  return post<SavedPayoutBank>("/api/connect/account", { ...bank, action: "save_payout_bank" });
}

/** Stripe dashboard link to change the payout account or card, or { inApp: true } for in-app accounts. */
export function manageConnectAccount() {
  return post<{ url?: string; inApp?: boolean }>("/api/connect/account", { action: "manage" });
}

/** After a job is completed each side rates the other once: 1 to 5 stars and an optional short comment. */
export function submitRating(jobId: string, stars: number, comment = "") {
  return post<{ ok: boolean; stars: number }>("/api/support/ratings/submit", { jobId, stars, comment });
}

export function releasePayout(jobId: string) {
  return post<{ payoutStatus: string }>("/api/release-payout", { jobId });
}

export function reportJobProblem(input: { jobId: string; reason: string; note?: string }) {
  return post<{ ok: boolean; reportId: string; payoutPaused: false; payoutStatus: string }>("/api/release-payout", {
    action: "report_problem",
    jobId: input.jobId,
    reason: input.reason,
    note: input.note || "",
  });
}

export function cancelCloudJob(jobId: string, reason: string, keepOpen = false) {
  return post<{ ok: boolean; released: boolean; reopened?: boolean }>(`/api/support/jobs/${jobId}/cancel`, { reason, keepOpen });
}

export function acceptCloudBookingChange(jobId: string, messageId: string) {
  return post<{ ok: boolean }>(`/api/support/jobs/${jobId}/change`, { messageId });
}
