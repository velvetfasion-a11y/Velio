import { FieldValue } from "firebase-admin/firestore";
import { upsertAlert } from "./alerts.js";
import { workerPartOfRefundOre } from "./money.js";

async function findJob(db, paymentIntentId, fallbackJobId) {
  if (paymentIntentId) {
    const jobs = await db.collection("jobs").where("paymentIntentId", "==", paymentIntentId).limit(1).get();
    if (jobs.docs[0]) return jobs.docs[0];
  }
  if (fallbackJobId) {
    const snap = await db.collection("jobs").doc(fallbackJobId).get();
    if (snap.exists) return snap;
  }
  return null;
}

/** Amount still sitting with the worker on a transfer. */
async function transferLeftOre(stripe, transferId) {
  const transfer = await stripe.transfers.retrieve(transferId);
  return {
    transfer,
    left: Math.max(0, (transfer.amount || 0) - (transfer.amount_reversed || 0)),
    reversed: transfer.amount_reversed || 0,
  };
}

/**
 * charge.refunded: mirror the refunded amount onto the job/offer and claw back the worker's
 * pro-rata part from the Transfer if it was already paid out. The admin refund path reverses
 * before refunding, so we only reverse what Stripe shows is still missing (no double reversal).
 */
export async function handleChargeRefunded(db, stripe, charge) {
  const paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  const jobDoc = await findJob(db, paymentIntentId, charge.metadata?.jobId);
  if (!jobDoc) return { handled: false, reason: "job_not_found" };
  const job = jobDoc.data();
  const refundedOre = charge.amount_refunded || 0;
  const captured = job.amountOre || charge.amount_captured || charge.amount || 0;
  const full = charge.refunded === true || (captured > 0 && refundedOre >= captured);
  const paymentStatus = full ? "refunded" : "partially_refunded";
  const patch = {
    paymentStatus,
    refundedOre,
    refundedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };
  let reversal = null;
  if (job.transferId) {
    const target = workerPartOfRefundOre(refundedOre, { workOre: job.workOre, amountOre: captured });
    try {
      const { left, reversed } = await transferLeftOre(stripe, job.transferId);
      const missing = Math.min(left, Math.max(0, target - reversed));
      if (missing > 0) {
        reversal = await stripe.transfers.createReversal(
          job.transferId,
          { amount: missing, metadata: { jobId: jobDoc.id, reason: "refund", chargeId: charge.id } },
          { idempotencyKey: `refund-reversal:${charge.id}:${refundedOre}` },
        );
        patch.transferReversedOre = reversed + missing;
      } else {
        patch.transferReversedOre = reversed;
      }
      if (full) patch.payoutStatus = "reversed";
    } catch (error) {
      await upsertAlert(db, {
        key: `refund_reversal_failed:${jobDoc.id}`,
        type: "refund_reversal_failed",
        severity: "critical",
        title: "Återföring av utbetalning misslyckades",
        body: `Återbetalning gjord men utbetalningen kunde inte återföras: ${error.message || "okänt fel"}`,
        jobId: jobDoc.id,
        paymentIntentId: paymentIntentId || "",
      });
    }
  } else if (full) {
    patch.payoutStatus = "canceled";
  }
  await jobDoc.ref.set(patch, { merge: true });
  if (job.offerId) {
    await db.collection("offers").doc(job.offerId).set(
      { paymentStatus, refundedOre, updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
  }
  return { handled: true, jobId: jobDoc.id, paymentStatus, refundedOre, reversalId: reversal?.id || null };
}

const SETTLED_PAYMENT = new Set(["succeeded", "partially_refunded", "refunded", "disputed", "dispute_lost"]);

/** A later or older PaymentIntent must not overwrite a payment that already settled. */
export function shouldApplyPaymentUpdate(current, intentId, nextStatus) {
  // Card events never overwrite a payment made with VELIO Saldo.
  if (current?.paymentMethod === "saldo" && current.paymentIntentId !== intentId) return false;
  if (!current?.paymentIntentId) return true;
  if (current.paymentIntentId === intentId) {
    if (nextStatus === "failed" && SETTLED_PAYMENT.has(current.paymentStatus)) return false;
    return true;
  }
  if (SETTLED_PAYMENT.has(current.paymentStatus)) return false;
  return nextStatus === "succeeded";
}

/** Trust the fee split only when it adds up to the amount Stripe actually collected. */
export function trustedSplit(intent) {
  const totalOre = intent.amount_received || intent.amount || 0;
  const workOre = Number(intent.metadata?.workOre);
  const feeOre = Number(intent.metadata?.feeOre);
  if (
    intent.metadata?.feeModel === "extra" &&
    Number.isInteger(workOre) &&
    Number.isInteger(feeOre) &&
    workOre > 0 &&
    feeOre >= 0 &&
    workOre + feeOre === totalOre
  ) {
    return { totalOre, workOre, feeOre };
  }
  return { totalOre, workOre: null, feeOre: null };
}

/** charge.dispute.created / updated / closed. A lost dispute reverses the worker's transfer. */
export async function handleDisputeEvent(db, stripe, event) {
  const dispute = event.data.object;
  const paymentIntentId = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id;
  const jobDoc = await findJob(db, paymentIntentId, dispute.metadata?.jobId);
  if (!jobDoc) return { handled: false, reason: "job_not_found" };
  const job = jobDoc.data();
  const lost = event.type === "charge.dispute.closed" && dispute.status === "lost";
  const won = event.type === "charge.dispute.closed" && (dispute.status === "won" || dispute.status === "warning_closed");
  const patch = {
    paymentStatus: won ? "succeeded" : lost ? "dispute_lost" : "disputed",
    disputeId: dispute.id,
    disputeStatus: dispute.status || "",
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (event.type !== "charge.dispute.closed") {
    await upsertAlert(db, {
      key: `dispute_opened:${jobDoc.id}`,
      type: "dispute_opened",
      severity: "critical",
      title: "Invändning mot en betalning",
      body: dispute.reason || "En kund har bestridit betalningen",
      jobId: jobDoc.id,
      paymentIntentId: paymentIntentId || "",
    });
  }
  let reversal = null;
  if (lost) {
    if (job.transferId) {
      try {
        const { left, reversed } = await transferLeftOre(stripe, job.transferId);
        if (left > 0) {
          reversal = await stripe.transfers.createReversal(
            job.transferId,
            { amount: left, metadata: { jobId: jobDoc.id, reason: "dispute_lost", disputeId: dispute.id } },
            { idempotencyKey: `dispute-lost:${dispute.id}` },
          );
          patch.transferReversalId = reversal.id;
        }
        patch.transferReversedOre = reversed + left;
        patch.payoutStatus = "reversed";
      } catch (error) {
        patch.payoutStatus = "reversal_failed";
        await upsertAlert(db, {
          key: `dispute_reversal_failed:${jobDoc.id}`,
          type: "dispute_reversal_failed",
          severity: "critical",
          title: "Tvist förlorad, återföring misslyckades",
          body: `Utbetalningen till utföraren kunde inte återföras: ${error.message || "okänt fel"}`,
          jobId: jobDoc.id,
          paymentIntentId: paymentIntentId || "",
        });
      }
    } else {
      // Nothing was sent yet: make sure the cron never pays this job out.
      patch.payoutStatus = "canceled";
    }
    await upsertAlert(db, {
      key: `dispute_lost:${jobDoc.id}`,
      type: "dispute_lost",
      severity: "critical",
      title: "Tvist förlorad",
      body: reversal ? "Utbetalningen till utföraren har återförts." : "Kunden fick pengarna tillbaka via banken.",
      jobId: jobDoc.id,
      paymentIntentId: paymentIntentId || "",
    });
  }
  // A won dispute used to leave payoutStatus on_hold, and the cron only pays "scheduled" jobs.
  if (won && !job.transferId && job.payoutStatus === "on_hold") {
    patch.payoutStatus = "scheduled";
    patch.payoutHoldReason = "";
  }
  await jobDoc.ref.set(patch, { merge: true });
  return { handled: true, jobId: jobDoc.id, paymentStatus: patch.paymentStatus, payoutStatus: patch.payoutStatus || null, reversalId: reversal?.id || null };
}
