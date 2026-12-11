import { FieldValue } from "firebase-admin/firestore";
import { WORKER_NOT_PAYABLE, workerNotPayableReason } from "./connect-gate.js";
import { refreshConnectStatus } from "./connect-account.js";
import { breakdownFromSek } from "./money.js";

const CANCELABLE = new Set(["requires_payment_method", "requires_confirmation", "requires_action", "requires_capture"]);

function fail(status, message, extra = {}) {
  const error = new Error(message);
  error.status = status;
  Object.assign(error, extra);
  throw error;
}

function reply(intent, feeOre, workOre) {
  return {
    clientSecret: intent.client_secret,
    paymentIntentId: intent.id,
    amount: intent.amount,
    currency: intent.currency,
    feeOre,
    workOre,
  };
}

/**
 * Creates (or safely reuses) the PaymentIntent for an offer.
 * - Refuses (409) when the offer's worker cannot be paid out through Stripe Connect.
 * - Reuses a stored intent only if its amount still equals the server-computed total;
 *   otherwise the stale intent is cancelled and a fresh one is created.
 */
export async function preparePaymentIntent({ db, stripe, uid, offerId }) {
  if (!offerId) fail(400, "offerId saknas");
  const offerSnap = await db.collection("offers").doc(offerId).get();
  if (!offerSnap.exists) fail(404, "Offerten finns inte");
  const offer = offerSnap.data();
  if (offer.jobOwnerId !== uid) fail(403, "Bara kunden kan betala offerten");
  if (offer.status !== "pending" && offer.status !== "accepted") fail(409, "Offerten kan inte betalas");

  const workerSnap = offer.ownerId ? await db.collection("users").doc(offer.ownerId).get() : null;
  let reason = workerNotPayableReason(workerSnap?.exists ? workerSnap.data() : null);
  if ((reason === "onboarding_incomplete" || reason === "account_restricted") && stripe.accounts?.retrieve) {
    // The stored status may be stale (missed account.updated webhook): ask Stripe before refusing.
    try {
      const fresh = await refreshConnectStatus({ db, stripe, uid: offer.ownerId });
      reason = workerNotPayableReason({ ...workerSnap.data(), ...fresh, stripeAccountId: fresh.missing ? "" : fresh.accountId });
    } catch {
      // Keep the original reason; checkout stays blocked rather than guessing.
    }
  }
  if (reason) fail(409, WORKER_NOT_PAYABLE.error, { code: WORKER_NOT_PAYABLE.code, reason });

  const { totalOre, feeOre, workOre } = breakdownFromSek(offer.amount);
  if (!Number.isFinite(totalOre) || totalOre < 300) fail(400, "Beloppet är för lågt");

  const jobSnap = await db.collection("jobs").doc(offer.jobId).get();
  const job = jobSnap.exists ? jobSnap.data() : null;
  if (job && ["succeeded", "processing", "partially_refunded", "disputed"].includes(job.paymentStatus)) {
    fail(409, "Uppdraget är redan betalt eller behandlas", { code: "already_paid" });
  }
  if (job?.paymentIntentId && job.offerId && job.offerId !== offerId && ["requires_payment", "processing"].includes(job.paymentStatus)) {
    fail(409, "En annan offert på uppdraget betalas redan", { code: "other_offer" });
  }

  if (offer.paymentIntentId && offer.paymentStatus !== "failed" && offer.paymentStatus !== "canceled") {
    const existing = await stripe.paymentIntents.retrieve(offer.paymentIntentId);
    if (existing.status === "succeeded") fail(409, "Offerten är redan betald", { code: "already_paid" });
    if (existing.status === "processing") fail(409, "Betalningen behandlas redan", { code: "payment_processing" });
    if (existing.status !== "canceled") {
      if (existing.amount === totalOre && existing.currency === "sek") return reply(existing, feeOre, workOre);
      // Offer amount changed since the intent was created: never let the two diverge.
      if (CANCELABLE.has(existing.status)) {
        await stripe.paymentIntents.cancel(existing.id, { cancellation_reason: "abandoned" });
      }
    }
  }

  const intent = await stripe.paymentIntents.create(
    {
      amount: totalOre,
      currency: "sek",
      automatic_payment_methods: { enabled: true },
      transfer_group: offer.jobId,
      metadata: {
        jobId: offer.jobId,
        offerId,
        workerId: offer.ownerId,
        customerId: uid,
        feeModel: "extra",
        workOre: String(workOre),
        feeOre: String(feeOre),
      },
    },
    { idempotencyKey: `pi:${offerId}:${totalOre}` },
  );
  await db.collection("jobs").doc(offer.jobId).set(
    {
      paymentIntentId: intent.id,
      paymentStatus: "requires_payment",
      offerId,
      workerId: offer.ownerId,
      amountOre: totalOre,
      feeOre,
      workOre,
      currency: "sek",
      refundedOre: 0,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await offerSnap.ref.set(
    { paymentIntentId: intent.id, paymentStatus: "requires_payment", updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  return reply(intent, feeOre, workOre);
}
