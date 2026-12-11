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

/**
 * Enskild firma has an org number equal to the owner's personnummer (third digit 0-1,
 * it is a birth month). Legal entities (AB, HB, KB, ekonomisk förening) have 2-9 there.
 */
export function isLegalEntityOrgNumber(orgNumber) {
  const digits = String(orgNumber || "").replace(/\D/g, "");
  const core = digits.length === 12 ? digits.slice(2) : digits;
  if (core.length !== 10) return false;
  return Number(core[2]) >= 2;
}

/** Stripe identity.entity_type for a VELIO seller profile. */
export function entityTypeFor(user) {
  const type = String(user?.accountType || user?.sellerKind || "").toLowerCase();
  const declaredCompany = type === "business" || type === "company";
  if (isLegalEntityOrgNumber(user?.orgNumber)) return "company";
  if (declaredCompany && !String(user?.orgNumber || "").trim()) return "company";
  return "individual";
}
