import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";
import { safeError } from "@/lib/velio/safe-error";

async function post<T>(path: string, body: Record<string, string | number>) {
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
  if (!response.ok) throw new Error(safeError(data.error, "Något gick fel. Försök igen om en stund.", path.startsWith("/api/connect") ? "payout" : "general"));
  return data;
}

export function createPaymentIntent(offerId: string) {
  return post<{ clientSecret: string; paymentIntentId: string; amount: number; currency: string }>("/api/create-payment-intent", {
    offerId,
  });
}

/** Customer approves a Tilläggsbelopp: returns the PaymentIntent for it (same endpoint, action "extra_pay"). */
export function payExtraCharge(jobId: string, extraId: string) {
  return post<{ clientSecret: string; paymentIntentId: string; amount: number; currency: string }>("/api/create-payment-intent", {
    action: "extra_pay",
    jobId,
    extraId,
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
};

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
  last4: string;
  accountKind: "bank" | "card" | "";
  bankName: string;
};

/** Withdrawable and pending kr plus the payout account (last 4 digits). */
export function walletBalance() {
  return post<WalletBalance>("/api/connect/account", { action: "balance" });
}

export type WithdrawalResult = { payoutId: string; method: "standard" | "instant"; amount: number; fee: number; net: number; status: string };

/** One withdrawal. "instant" costs 15 kr, taken from the amount. requestId makes a retry safe. */
export function withdraw(amountSek: number, method: "standard" | "instant", requestId: string) {
  return post<WithdrawalResult>("/api/connect/account", { action: "payout", amountSek, method, requestId });
}

/** Stripe dashboard link to change the payout account or card. */
export function manageConnectAccount() {
  return post<{ url: string }>("/api/connect/account", { action: "manage" });
}

/** After a job is completed each side rates the other once: 1 to 5 stars and an optional short comment. */
export function submitRating(jobId: string, stars: number, comment = "") {
  return post<{ ok: boolean; stars: number }>("/api/support/ratings/submit", { jobId, stars, comment });
}

export function releasePayout(jobId: string) {
  return post<{ payoutStatus: string }>("/api/release-payout", { jobId });
}

export function cancelCloudJob(jobId: string, reason: string) {
  return post<{ ok: boolean; released: boolean }>(`/api/support/jobs/${jobId}/cancel`, { reason });
}

export function acceptCloudBookingChange(jobId: string, messageId: string) {
  return post<{ ok: boolean }>(`/api/support/jobs/${jobId}/change`, { messageId });
}
