import { FieldValue } from "firebase-admin/firestore";
import { WORKER_NOT_PAYABLE, workerNotPayableReason } from "./connect-gate.js";
import { refreshConnectStatus } from "./connect-account.js";
import { syncPayoutReady } from "./payout-ready.js";
import { breakdownFromSek } from "./money.js";
import { requireVerifiedIdentity } from "./public-identity.js";
import { assertHelperMayTakeJob } from "./adult-only.js";
import { attachCustomerToReusableIntent, ensureCustomerAndSession } from "./customer.js";


const CANCELABLE = new Set(["requires_payment_method", "requires_confirmation", "requires_action", "requires_capture"]);

export const SELF_OFFER_MESSAGE = "Du kan inte betala en offert på ditt eget uppdrag.";

export const JOB_TAKEN_MESSAGE = "Uppdraget har redan tagits av någon annan.";

/**
 * True when `workerId` can no longer be given this job: it is cancelled or finished, or another worker already holds it
 * (assigned, or being paid for). Mirrors acceptDecision() in the app and the jobs rules in firestore.rules.
 */
export function jobIsTakenFor(job, workerId) {
  if (!job) return false;
  const status = job.status || "open";
  const holder = job.workerId || job.assignedWorkerId || "";
  if (status === "cancelled" || status === "completed" || status === "worker_completed") return true;
  if (status === "assigned") return holder !== workerId;
  return Boolean(holder) && holder !== workerId && ["processing", "succeeded", "partially_refunded", "disputed"].includes(job.paymentStatus);
}

function fail(status, message, extra = {}) {
  const error = new Error(message);
  error.status = status;
  Object.assign(error, extra);
  throw error;
}

function reply(intent, feeOre, workOre, customerSessionClientSecret = "", customerId = "") {
  return {
    clientSecret: intent.client_secret,
    paymentIntentId: intent.id,
    amount: intent.amount,
    currency: intent.currency,
    feeOre,
    workOre,
    ...(customerId ? { customerId } : {}),
    ...(customerSessionClientSecret ? { customerSessionClientSecret } : {}),
  };
}

/**
 * Creates (or safely reuses) the PaymentIntent for an offer.
 * - Refuses (409) when the offer's worker cannot be paid out through Stripe Connect.
 * - Reuses a stored intent only if its amount still equals the server-computed total;
 *   otherwise the stale intent is cancelled and a fresh one is created.
 */
export async function preparePaymentIntent(args) {
  const result = await prepareCardPaymentIntent(args);
  const { db, stripe, offerId } = args;
  // A Saldo payment may have started while this card payment was being prepared.
  const offer = (await db.collection("offers").doc(offerId).get()).data();
  if (offer?.jobId) {
    const saldo = (await db.collection("saldoPayments").doc(offer.jobId).get());
    if (saldo.exists && saldo.data().status !== "failed") {
      const intent = await stripe.paymentIntents.retrieve(result.paymentIntentId);
      if (CANCELABLE.has(intent.status)) await stripe.paymentIntents.cancel(intent.id, { cancellation_reason: "abandoned" });
      await db.runTransaction(async (tx) => {
        const jobRef = db.collection("jobs").doc(offer.jobId);
        const latestSaldo = await tx.get(db.collection("saldoPayments").doc(offer.jobId));
        const latest = latestSaldo.data();
        if (!latest || latest.status === "failed") return;
        const done = Boolean(latest.chargeId && ["debited", "succeeded"].includes(latest.status));
        tx.set(jobRef, {
          paymentStatus: done ? "succeeded" : "processing",
          paymentMethod: "saldo",
          workerId: latest.workerId,
          offerId: latest.offerId,
          ...(done ? { paymentIntentId: latest.chargeId, amountOre: latest.totalOre, workOre: latest.workOre, feeOre: latest.feeOre } : {}),
        }, { merge: true });
      });
      fail(409, "Uppdraget är redan betalt eller behandlas", { code: "already_paid" });
    }
  }
  return result;
}

async function prepareCardPaymentIntent({ db, stripe, uid, offerId, platform = "web" }) {
  if (!offerId) fail(400, "offerId saknas");
  // Booking and paying need a finished ID check (Stripe Identity, or BankID when it is on).
  await requireVerifiedIdentity(db, uid);
  const offerSnap = await db.collection("offers").doc(offerId).get();
  if (!offerSnap.exists) fail(404, "Offerten finns inte");
  const offer = offerSnap.data();
  if (offer.jobOwnerId !== uid) fail(403, "Bara kunden kan betala offerten");
  if (offer.status !== "pending" && offer.status !== "accepted") fail(409, "Offerten kan inte betalas");
  // A helper can never be paid for their own job (self-offer / self-booking).
  if (offer.ownerId && offer.ownerId === offer.jobOwnerId) fail(409, SELF_OFFER_MESSAGE, { code: "self_offer" });

  // One job, one worker: refuse an offer on a job that somebody else already got, or that is over.
  const jobSnap = await db.collection("jobs").doc(offer.jobId).get();
  const job = jobSnap.exists ? jobSnap.data() : null;
  if (job?.status === "archived") fail(409, "Uppdraget är arkiverat. Publicera det igen innan du betalar.", { code: "job_archived" });
  if (job && ["succeeded", "processing", "partially_refunded", "disputed"].includes(job.paymentStatus)) {
    fail(409, "Uppdraget är redan betalt eller behandlas", { code: "already_paid" });
  }
  if (jobIsTakenFor(job, offer.ownerId)) {
    fail(409, JOB_TAKEN_MESSAGE, { code: "job_taken" });
  }

  const workerSnap = offer.ownerId ? await db.collection("users").doc(offer.ownerId).get() : null;
  // VELIO is for adults only.
  await assertHelperMayTakeJob({ db, workerUser: workerSnap?.exists ? workerSnap.data() : null, workerId: offer.ownerId, job, jobId: offer.jobId });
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

  if (job?.paymentIntentId && job.offerId && job.offerId !== offerId && ["requires_payment", "processing"].includes(job.paymentStatus)) {
    fail(409, "En annan offert på uppdraget betalas redan", { code: "other_offer" });
  }

  const saldoSnap = await db.collection("saldoPayments").doc(offer.jobId).get();
  const saldoAttempt = saldoSnap.exists;
  if (saldoAttempt && saldoSnap.data().status !== "failed") {
    fail(409, "Uppdraget är redan betalt eller behandlas", { code: "already_paid" });
  }

  const { customerId, customerSessionClientSecret } = await ensureCustomerAndSession({ db, stripe, uid, platform });

  if (offer.paymentIntentId && offer.paymentStatus !== "failed" && offer.paymentStatus !== "canceled") {
    const existing = await stripe.paymentIntents.retrieve(offer.paymentIntentId);
    if (existing.status === "succeeded") fail(409, "Offerten är redan betald", { code: "already_paid" });
    if (existing.status === "processing") fail(409, "Betalningen behandlas redan", { code: "payment_processing" });
    if (existing.status !== "canceled") {
      if (existing.amount === totalOre && existing.currency === "sek") {
        const reusable = await attachCustomerToReusableIntent({ stripe, intent: existing, customerId });
        return reply(reusable, feeOre, workOre, customerSessionClientSecret, customerId);
      }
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
      ...(customerId ? { customer: customerId } : {}),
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
    { idempotencyKey: "pi:" + offerId + ":" + totalOre + (offer.paymentIntentId && saldoAttempt ? ":after-saldo:" + offer.paymentIntentId : "") },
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
  return reply(intent, feeOre, workOre, customerSessionClientSecret, customerId);
}

/**
 * Read-only readiness check for the customer (action "payout_ready" on create-payment-intent).
 * For each offer the customer owns: can that helper receive payouts? Pulls the helper's status from Stripe
 * (which also refreshes publicIdentity.payoutReady). Returns booleans only, never helper or Stripe data.
 */
export async function offerPayoutReadiness({ db, stripe, uid, offerIds }) {
  const ids = [...new Set((Array.isArray(offerIds) ? offerIds : []).map((id) => String(id || "").trim()).filter(Boolean))].slice(0, 20);
  const offers = {};
  const byWorker = new Map();
  for (const offerId of ids) {
    const snap = await db.collection("offers").doc(offerId).get();
    const offer = snap.exists ? snap.data() : null;
    if (!offer || offer.jobOwnerId !== uid) continue;
    const workerId = String(offer.ownerId || "");
    if (!workerId || workerId === uid) {
      offers[offerId] = false;
      continue;
    }
    if (!byWorker.has(workerId)) {
      const workerSnap = await db.collection("users").doc(workerId).get();
      let worker = workerSnap.exists ? workerSnap.data() : null;
      if (worker && String(worker.stripeAccountId || "").trim()) {
        try {
          const fresh = await refreshConnectStatus({ db, stripe, uid: workerId });
          worker = fresh.missing ? { ...worker, stripeAccountId: "" } : { ...worker, ...fresh, stripeAccountId: fresh.accountId };
        } catch {
          // Stripe unreachable: use the stored status.
        }
      }
      const ready = workerNotPayableReason(worker) === "";
      byWorker.set(workerId, ready);
      // Keep the customer-readable flag in step even when the status was not refreshed above.
      await syncPayoutReady(db, workerId, ready ? { stripeAccountId: "present", stripeOnboardingStatus: "complete" } : { stripeAccountId: "" });
    }
    offers[offerId] = byWorker.get(workerId) === true;
  }
  return { offers };
}
