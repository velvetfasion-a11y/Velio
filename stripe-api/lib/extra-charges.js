import { FieldValue } from "firebase-admin/firestore";
import { upsertAlert } from "./alerts.js";
import { breakdownFromSek, workerPartOfRefundOre } from "./money.js";
import { requireVerifiedIdentity } from "./public-identity.js";
import { attachCustomerToReusableIntent, ensureCustomerAndSession } from "./customer.js";
import { assertAdult } from "./adult-only.js";

/**
 * Tilläggsbelopp: when a booked job grows, the assigned worker adds an extra amount
 * (jobs/{jobId}/extraCharges/{id}, created by the worker through Firestore rules).
 * The customer approves it here; only then is it charged as its own PaymentIntent.
 * It is held by VELIO and transferred to the worker together with the job payout.
 */

export const EXTRA_MAX_SEK = 100000;
export const EXTRA_REASON_MAX = 200;
const LOCKED_PAYOUT = new Set(["paid", "paying", "scheduled", "reversed", "canceled"]);
const JOB_PAID = new Set(["succeeded", "partially_refunded"]);
const CANCELABLE = new Set(["requires_payment_method", "requires_confirmation", "requires_action", "requires_capture"]);

function fail(status, message, extra = {}) {
  const error = new Error(message);
  error.status = status;
  Object.assign(error, extra);
  throw error;
}

export function extraRef(db, jobId, extraId) {
  return db.collection("jobs").doc(jobId).collection("extraCharges").doc(extraId);
}

/** Server-side copy of the rules check: a whole number of kronor and a short reason. */
export function validExtra(extra) {
  const amount = Number(extra?.amount);
  const reason = typeof extra?.reason === "string" ? extra.reason.trim() : "";
  return Number.isInteger(amount) && amount >= 1 && amount <= EXTRA_MAX_SEK && reason.length >= 1 && reason.length <= EXTRA_REASON_MAX;
}

function reply(intent, extraId, feeOre, workOre, customerSessionClientSecret = "", customerId = "") {
  return {
    clientSecret: intent.client_secret,
    paymentIntentId: intent.id,
    amount: intent.amount,
    currency: intent.currency,
    feeOre,
    workOre,
    extraId,
    ...(customerId ? { customerId } : {}),
    ...(customerSessionClientSecret ? { customerSessionClientSecret } : {}),
  };
}

/**
 * Customer taps Godkänn: marks the extra approved and returns a PaymentIntent for it
 * (amount + the usual 10 % VELIO fee). The first checkout does not save a card, so the
 * customer confirms this one in the same in-app payment sheet.
 */
export async function prepareExtraChargePayment({ db, stripe, uid, jobId, extraId, platform = "web" }) {
  await requireVerifiedIdentity(db, uid);
  if (!jobId || !extraId) fail(400, "jobId och extraId krävs");
  const jobSnap = await db.collection("jobs").doc(jobId).get();
  if (!jobSnap.exists) fail(404, "Uppdraget finns inte");
  const job = jobSnap.data();
  if (job.ownerId !== uid) fail(403, "Bara kunden kan godkänna tillägget");
  if (!JOB_PAID.has(job.paymentStatus)) fail(409, "Startpriset är inte betalt");
  if (job.status !== "assigned" && job.status !== "worker_completed") fail(409, "Uppdraget är avslutat");
  if (job.transferId || LOCKED_PAYOUT.has(job.payoutStatus)) fail(409, "Utbetalningen har redan startat");
  if (job.disputeId && job.disputeStatus !== "won" && job.disputeStatus !== "warning_closed") fail(409, "Betalningen är bestridd");

  const ref = extraRef(db, jobId, extraId);
  const snap = await ref.get();
  if (!snap.exists) fail(404, "Tillägget finns inte");
  const extra = snap.data();
  if (extra.customerId !== uid) fail(403, "Bara kunden kan godkänna tillägget");
  const workerId = job.workerId || job.assignedWorkerId || "";
  if (!workerId || extra.workerId !== workerId) fail(409, "Tillägget kommer inte från utföraren");
  if (extra.status !== "pending" && extra.status !== "approved") fail(409, "Tillägget är redan besvarat", { code: "extra_answered" });
  if (extra.paymentStatus === "succeeded" || extra.paymentStatus === "processing") fail(409, "Tillägget är redan betalt", { code: "already_paid" });
  if (!validExtra(extra)) fail(400, "Ogiltigt tillägg");

  const { totalOre, feeOre, workOre } = breakdownFromSek(extra.amount);

  const { customerId, customerSessionClientSecret } = await ensureCustomerAndSession({ db, stripe, uid, platform });

  if (extra.paymentIntentId && extra.paymentStatus !== "failed" && extra.paymentStatus !== "canceled") {
    const existing = await stripe.paymentIntents.retrieve(extra.paymentIntentId);
    if (existing.status === "succeeded") fail(409, "Tillägget är redan betalt", { code: "already_paid" });
    if (existing.status === "processing") fail(409, "Betalningen behandlas redan", { code: "payment_processing" });
    if (existing.status !== "canceled") {
      if (existing.amount === totalOre && existing.currency === "sek") {
        const reusable = await attachCustomerToReusableIntent({ stripe, intent: existing, customerId });
        return reply(reusable, extraId, feeOre, workOre, customerSessionClientSecret, customerId);
      }
      if (CANCELABLE.has(existing.status)) await stripe.paymentIntents.cancel(existing.id, { cancellation_reason: "abandoned" });
    }
  }

  const intent = await stripe.paymentIntents.create(
    {
      amount: totalOre,
      currency: "sek",
      ...(customerId ? { customer: customerId } : {}),
      automatic_payment_methods: { enabled: true },
      transfer_group: jobId,
      description: "Tilläggsbelopp",
      metadata: {
        kind: "extra_charge",
        extraJobId: jobId,
        extraId,
        workerId,
        customerId: uid,
        feeModel: "extra",
        workOre: String(workOre),
        feeOre: String(feeOre),
      },
    },
    { idempotencyKey: "extra:" + jobId + ":" + extraId + ":" + totalOre },
  );
  await ref.set(
    {
      status: "approved",
      ...(extra.decidedAt ? {} : { decidedAt: FieldValue.serverTimestamp() }),
      paymentIntentId: intent.id,
      paymentStatus: "requires_payment",
      amountOre: totalOre,
      feeOre,
      workOre,
      currency: "sek",
    },
    { merge: true },
  );
  // Server-only lookup so refund / dispute webhooks can find the extra from its PaymentIntent.
  await db.collection("extraChargeIntents").doc(intent.id).set({ jobId, extraId, createdAt: FieldValue.serverTimestamp() });
  return reply(intent, extraId, feeOre, workOre, customerSessionClientSecret, customerId);
}

/** Trust the split only when it adds up to what Stripe collected. */
function extraSplit(intent) {
  const totalOre = intent.amount_received || intent.amount || 0;
  const workOre = Number(intent.metadata?.workOre);
  const feeOre = Number(intent.metadata?.feeOre);
  if (Number.isInteger(workOre) && Number.isInteger(feeOre) && workOre > 0 && feeOre >= 0 && workOre + feeOre === totalOre) {
    return { totalOre, workOre, feeOre };
  }
  return { totalOre, workOre: null, feeOre: null };
}

export function isExtraIntent(intent) {
  return intent?.metadata?.kind === "extra_charge" && Boolean(intent.metadata?.extraJobId) && Boolean(intent.metadata?.extraId);
}

/** payment_intent.succeeded / payment_failed for an extra. Never touches the job's own payment fields. */
export async function applyExtraChargeIntent(db, stripe, intent, status, deps = {}) {
  const jobId = intent.metadata.extraJobId;
  const extraId = intent.metadata.extraId;
  const ref = extraRef(db, jobId, extraId);
  const snap = await ref.get();
  if (!snap.exists) return { handled: false, reason: "extra_not_found" };
  const extra = snap.data();
  if (extra.paymentIntentId && extra.paymentIntentId !== intent.id) {
    // An older, replaced intent: only a success may land, and never over a settled one.
    if (status !== "succeeded" || extra.paymentStatus === "succeeded") return { handled: false, reason: "stale_intent" };
  }
  if (status === "failed" && extra.paymentStatus === "succeeded") return { handled: false, reason: "already_settled" };
  const patch = { paymentIntentId: intent.id, paymentStatus: status };
  if (status === "succeeded") {
    const split = extraSplit(intent);
    patch.paidAt = FieldValue.serverTimestamp();
    patch.amountOre = split.totalOre;
    if (split.workOre == null) {
      // Unknown split: keep it held for a human rather than paying a guess.
      patch.payoutStatus = "failed";
      patch.payoutFailReason = "missing_work_amount";
    } else {
      patch.workOre = split.workOre;
      patch.feeOre = split.feeOre;
    }
  }
  await ref.set(patch, { merge: true });
  await db.collection("extraChargeIntents").doc(intent.id).set({ jobId, extraId }, { merge: true });
  if (status !== "succeeded") return { handled: true, jobId, extraId, paymentStatus: status };
  // Paid after the job was already paid out (the customer was slow): send it now.
  const jobSnap = await db.collection("jobs").doc(jobId).get();
  const job = jobSnap.exists ? jobSnap.data() : {};
  let transfers = [];
  if (job.transferId && job.payoutStatus === "paid") {
    transfers = await transferPaidExtras(stripe, db, jobId, job, deps.destination);
  }
  return { handled: true, jobId, extraId, paymentStatus: status, transfers };
}

async function workerDestination(db, job) {
  const workerId = job.workerId || job.assignedWorkerId;
  if (!workerId) return "";
  const worker = await db.collection("users").doc(workerId).get();
  return worker.data()?.stripeAccountId || "";
}

function extraBlocked(extra) {
  if (extra.paymentStatus !== "succeeded" && extra.paymentStatus !== "partially_refunded") return "not_paid";
  if (extra.transferId || extra.payoutStatus === "paid") return "done";
  if (extra.payoutStatus === "failed" || extra.payoutStatus === "on_hold") return "held";
  if (extra.disputeId && extra.disputeStatus !== "won" && extra.disputeStatus !== "warning_closed") return "dispute";
  const total = Number(extra.amountOre) || 0;
  if (total > 0 && Number(extra.refundedOre) >= total) return "refunded";
  return "";
}

/**
 * Transfers every paid, not yet transferred extra on a job to the worker, each from its own
 * charge (source_transaction), with an idempotency key per extra. Called right after the
 * job payout and when an extra is paid after that payout.
 */
export async function transferPaidExtras(stripe, db, jobId, job, destinationHint) {
  const results = [];
  const list = await db.collection("jobs").doc(jobId).collection("extraCharges").where("status", "==", "approved").get();
  if (!list.docs.length) return results;
  const destination = destinationHint || (await workerDestination(db, job));
  for (const doc of list.docs) {
    const ref = doc.ref;
    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const extra = snap.exists ? snap.data() : null;
      if (!extra) return null;
      const blocked = extraBlocked(extra);
      if (blocked) return null;
      if (extra.payoutStatus === "paying") return null;
      tx.set(ref, { payoutStatus: "paying" }, { merge: true });
      return extra;
    });
    if (!claimed) continue;
    const extraId = doc.id;
    try {
      await assertAdult(db, claimed.workerId || job.workerId || job.assignedWorkerId);
      if (!destination) throw Object.assign(new Error("Utföraren saknar utbetalningskonto"), { reason: "missing_account" });
      const workOre = Number(claimed.workOre);
      if (!Number.isInteger(workOre) || workOre <= 0) throw Object.assign(new Error("Tillägget saknar belopp"), { reason: "missing_work_amount" });
      const intent = await stripe.paymentIntents.retrieve(claimed.paymentIntentId, { expand: ["latest_charge"] });
      const charge = intent.latest_charge;
      const chargeId = typeof charge === "string" ? charge : charge?.id;
      if (!chargeId || intent.status !== "succeeded") throw Object.assign(new Error("Betalningen är inte klar"), { reason: "charge_not_ready" });
      const charged = intent.amount_received || intent.amount;
      if (workOre > charged) throw Object.assign(new Error("Utbetalningen är större än betalningen"), { reason: "work_exceeds_charge" });
      const amount = workOre - workerPartOfRefundOre(claimed.refundedOre, { workOre, amountOre: claimed.amountOre });
      if (amount <= 0) throw Object.assign(new Error("Inget kvar att betala ut"), { reason: "nothing_left_after_refund" });
      const transfer = await stripe.transfers.create(
        {
          amount,
          currency: "sek",
          destination,
          source_transaction: chargeId,
          transfer_group: jobId,
          metadata: { jobId, extraId, kind: "extra_charge", workerId: claimed.workerId || "", customerId: claimed.customerId || "" },
        },
        { idempotencyKey: "payout-extra:" + jobId + ":" + extraId },
      );
      await ref.set({ payoutStatus: "paid", transferId: transfer.id, transferAmountOre: amount }, { merge: true });
      await db.collection("payouts").doc(transfer.id).set({
        ownerId: claimed.workerId || "",
        jobId,
        extraId,
        transferId: transfer.id,
        amount,
        status: "paid",
        createdAt: FieldValue.serverTimestamp(),
      });
      results.push({ extraId, payoutStatus: "paid", transferId: transfer.id, amount });
    } catch (error) {
      const reason = error.reason || "transfer_failed";
      await ref.set({ payoutStatus: "failed", payoutFailReason: reason }, { merge: true });
      await upsertAlert(db, {
        key: "extra_payout_failed:" + jobId + ":" + extraId,
        type: "payout_failed",
        severity: "critical",
        title: "Utbetalning av tillägg stoppad",
        body: error.message || reason,
        jobId,
        userId: claimed.workerId || "",
      });
      results.push({ extraId, payoutStatus: "failed", reason });
    }
  }
  return results;
}

/** Finds the extra a PaymentIntent belongs to (null for normal job payments). */
export async function findExtraByIntent(db, paymentIntentId) {
  if (!paymentIntentId) return null;
  const link = await db.collection("extraChargeIntents").doc(paymentIntentId).get();
  if (!link.exists) return null;
  const { jobId, extraId } = link.data();
  const snap = await extraRef(db, jobId, extraId).get();
  return snap.exists ? { jobId, extraId, ref: snap.ref, extra: snap.data() } : null;
}

/** charge.refunded on an extra: mirror it and claw back the worker's part if it was paid out. */
export async function handleExtraChargeRefunded(db, stripe, charge, found) {
  const { jobId, extraId, ref, extra } = found;
  const refundedOre = charge.amount_refunded || 0;
  const captured = extra.amountOre || charge.amount_captured || charge.amount || 0;
  const full = charge.refunded === true || (captured > 0 && refundedOre >= captured);
  const patch = { paymentStatus: full ? "refunded" : "partially_refunded", refundedOre };
  if (extra.transferId) {
    const target = workerPartOfRefundOre(refundedOre, { workOre: extra.workOre, amountOre: captured });
    try {
      const transfer = await stripe.transfers.retrieve(extra.transferId);
      const reversed = transfer.amount_reversed || 0;
      const left = Math.max(0, (transfer.amount || 0) - reversed);
      const missing = Math.min(left, Math.max(0, target - reversed));
      if (missing > 0) {
        await stripe.transfers.createReversal(
          extra.transferId,
          { amount: missing, metadata: { jobId, extraId, reason: "refund", chargeId: charge.id } },
          { idempotencyKey: "extra-refund-reversal:" + charge.id + ":" + refundedOre },
        );
      }
      patch.transferReversedOre = reversed + missing;
      if (full) patch.payoutStatus = "reversed";
    } catch (error) {
      await upsertAlert(db, {
        key: "extra_refund_reversal_failed:" + jobId + ":" + extraId,
        type: "refund_reversal_failed",
        severity: "critical",
        title: "Återföring av tillägg misslyckades",
        body: error.message || "okänt fel",
        jobId,
      });
    }
  } else if (full) {
    patch.payoutStatus = "canceled";
  }
  await ref.set(patch, { merge: true });
  return { handled: true, jobId, extraId, paymentStatus: patch.paymentStatus };
}

/** charge.dispute.* on an extra: hold it, and reverse it if the dispute is lost. */
export async function handleExtraDispute(db, stripe, event, found) {
  const dispute = event.data.object;
  const { jobId, extraId, ref, extra } = found;
  const lost = event.type === "charge.dispute.closed" && dispute.status === "lost";
  const won = event.type === "charge.dispute.closed" && (dispute.status === "won" || dispute.status === "warning_closed");
  const patch = {
    paymentStatus: won ? "succeeded" : lost ? "dispute_lost" : "disputed",
    disputeId: dispute.id,
    disputeStatus: dispute.status || "",
  };
  if (lost) {
    if (extra.transferId) {
      try {
        const transfer = await stripe.transfers.retrieve(extra.transferId);
        const left = Math.max(0, (transfer.amount || 0) - (transfer.amount_reversed || 0));
        if (left > 0) {
          await stripe.transfers.createReversal(
            extra.transferId,
            { amount: left, metadata: { jobId, extraId, reason: "dispute_lost", disputeId: dispute.id } },
            { idempotencyKey: "extra-dispute-lost:" + dispute.id },
          );
        }
        patch.payoutStatus = "reversed";
      } catch {
        patch.payoutStatus = "reversal_failed";
      }
    } else {
      patch.payoutStatus = "canceled";
    }
  }
  await upsertAlert(db, {
    key: "extra_dispute:" + jobId + ":" + extraId,
    type: lost ? "dispute_lost" : "dispute_opened",
    severity: "critical",
    title: lost ? "Tvist om tillägg förlorad" : "Invändning mot ett tillägg",
    body: dispute.reason || "En kund har bestridit ett tillägg",
    jobId,
  });
  await ref.set(patch, { merge: true });
  return { handled: true, jobId, extraId, paymentStatus: patch.paymentStatus };
}
