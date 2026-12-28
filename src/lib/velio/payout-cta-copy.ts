/** Pure copy + identity helpers for the payout-setup CTA (no store imports, testable in node). */

export const PAYOUT_REMINDER_MESSAGE =
  "Hej! Kan du slutföra din utbetalningsinfo under VELIO Business → Få betalt så att jag kan betala uppdraget?";

export const GET_PAID_ANCHOR_ID = "velio-get-paid";

/** Backend guard text (worker_payouts_not_ready) and the older Stripe-registration wording. */
export function isHelperPayoutPendingMessage(message: string | null | undefined) {
  if (!message) return false;
  return /hjälparen håller på att slutföra sin utbetalningsinfo/i.test(message) || /utföraren har inte slutfört sin stripe-registrering/i.test(message);
}

export function helperPayoutPendingSentence(helperName: string | null | undefined) {
  const name = (helperName || "").trim();
  const who = !name || /^hjälparen$/i.test(name) ? "Hjälparen" : name;
  return who + " behöver först lägga till sin utbetalningsinfo i VELIO Business innan betalningen kan göras.";
}

/** True when the helper behind the payment is the signed-in person. */
export function isOwnHelper(workerId: string | null | undefined, accountId: string | null | undefined, ownListingId?: string | null) {
  if (!workerId || !accountId) return false;
  return workerId === accountId || workerId === "biz-" + accountId || Boolean(ownListingId && workerId === ownListingId);
}

