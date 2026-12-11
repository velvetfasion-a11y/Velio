/** Rules for Stripe Connect sellers: can they be paid out, and what kind of legal entity are they. */

export const WORKER_NOT_PAYABLE = {
  code: "worker_payouts_not_ready",
  error: "Utföraren har inte slutfört sin Stripe-registrering än. Du kan betala så fort utföraren kan ta emot utbetalningar.",
};

/** Returns "" when the worker can receive transfers, otherwise a machine-readable reason. */
export function workerNotPayableReason(worker) {
  if (!worker) return "worker_missing";
  if (!String(worker.stripeAccountId || "").trim()) return "no_connected_account";
  if (worker.stripeOnboardingStatus !== "complete") return "onboarding_incomplete";
  if (worker.stripeAccountState === "rejected" || worker.stripeAccountState === "restricted") return "account_restricted";
  if (worker.stripePayoutsEnabled === false) return "payouts_disabled";
  return "";
}

export { entityTypeFor, isLegalEntityOrgNumber } from "./company-form.js";
