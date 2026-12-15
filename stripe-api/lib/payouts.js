import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { upsertAlert } from "./alerts.js";
import { adminDb } from "./firebase.js";
import { stripeClient } from "./stripe.js";
import { PayoutAmountError, payoutAmountOre, workerPartOfRefundOre } from "./money.js";
import { transferPaidExtras } from "./extra-charges.js";
import { safeRefresh } from "./public-identity.js";
import { notifyJobStatus, safePush } from "./push.js";

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
export const AUTO_RELEASE_MS = 48 * 60 * 60 * 1000;

/** Dispute statuses where the money is no longer at risk for the worker. */
const DISPUTE_SETTLED = new Set(["won", "warning_closed"]);

function millis(value) {
  if (!value) return null;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  return null;
}

function completedMillis(job) {
  return millis(job.completedAt);
}

/** Server-written hold. Falls back to completedAt only for jobs released before payoutHolds existed. */
export function payoutHoldMillis(job, hold) {
  const started = Number(hold?.startedAt);
  if (Number.isFinite(started) && started > 0) return started;
  return completedMillis(job);
}

/** Why a job must not be paid out right now ("" means it may be). */
export function payoutBlockedReason(job) {
  if (job.disputeStatus === "lost" || job.paymentStatus === "dispute_lost") return "dispute_lost";
  if (job.disputeId && !DISPUTE_SETTLED.has(job.disputeStatus)) return "dispute_open";
  if (job.paymentStatus === "refunded") return "refunded";
  const total = Number(job.amountOre) || 0;
  if (total > 0 && Number(job.refundedOre) >= total) return "refunded";
  if (job.status === "cancelled") return "cancelled";
  return "";
}

/** Worker said done, customer never answered, 48h passed, nothing disputed. */
export function isAutoReleaseDue(job, now = Date.now()) {
  if (job.status !== "worker_completed") return false;
  if (job.transferId || job.payoutStatus === "paid") return false;
  if (job.paymentStatus !== "succeeded" && job.paymentStatus !== "partially_refunded") return false;
  const at = millis(job.workerCompletedAt);
  if (at == null || now - at < AUTO_RELEASE_MS) return false;
  return !payoutBlockedReason(job);
}

export async function releaseDuePayouts(now = Date.now(), deps = {}) {
  const db = deps.db || adminDb();
  const stripe = deps.stripe || stripeClient();
  const results = [];
  const snap = await db.collection("jobs").where("payoutStatus", "==", "scheduled").get();
  for (const doc of snap.docs) {
    const job = doc.data();
    const hold = await db.collection("payoutHolds").doc(doc.id).get();
    const at = payoutHoldMillis(job, hold.exists ? hold.data() : null);
    if (at == null || now - at < THREE_HOURS_MS) continue;
    if (job.transferId) continue;
    results.push(await transferJob(stripe, db, doc.id, job));
  }
  const waiting = await db.collection("jobs").where("status", "==", "worker_completed").get();
  for (const doc of waiting.docs) {
    const job = doc.data();
    if (!isAutoReleaseDue(job, now)) continue;
    await doc.ref.set(
      {
        status: "completed",
        completedAt: FieldValue.serverTimestamp(),
        autoReleased: true,
        payoutStatus: "scheduled",
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    await safeRefresh(db, job.ownerId);
    await safeRefresh(db, job.workerId || job.assignedWorkerId);
    // Nobody tapped approve: both sides hear that it is finished and are asked for a rating.
    await safePush(() => notifyJobStatus(db, doc.id, ""));
    // The customer already had 48h to object, so no extra 3h wait.
    results.push({ ...(await transferJob(stripe, db, doc.id, job)), autoReleased: true });
  }
  return results;
}

export async function scheduleOrTransfer(jobId, deps = {}) {
  const db = deps.db || adminDb();
  const ref = db.collection("jobs").doc(jobId);
  const snap = await ref.get();
  if (!snap.exists) {
    const error = new Error("Uppdraget finns inte");
    error.status = 404;
    throw error;
  }
  const job = snap.data();
  if (job.transferId || job.payoutStatus === "paid") {
    return { jobId, payoutStatus: "paid", transferId: job.transferId || null };
  }
  const blocked = payoutBlockedReason(job);
  if (blocked) return holdPayout(db, ref, jobId, job, blocked);
  const holdSnap = await db.collection("payoutHolds").doc(jobId).get();
  const at = payoutHoldMillis(job, holdSnap.exists ? holdSnap.data() : null);
  if (at == null || Date.now() - at < THREE_HOURS_MS) {
    await ref.set(
      { payoutStatus: "scheduled", updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    return { jobId, payoutStatus: "scheduled" };
  }
  return transferJob(deps.stripe || stripeClient(), db, jobId, job);
}

const HOLD_TEXT = {
  dispute_open: "Kunden har bestridit betalningen. Utbetalningen väntar tills tvisten är avgjord.",
  dispute_lost: "Tvisten förlorades. Ingen utbetalning ska göras.",
  refunded: "Betalningen är återbetald. Ingen utbetalning ska göras.",
  cancelled: "Uppdraget är avbokat.",
};

async function holdPayout(db, ref, jobId, job, reason) {
  await ref.set(
    { payoutStatus: "on_hold", payoutHoldReason: reason, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  await upsertAlert(db, {
    key: `payout_on_hold:${jobId}`,
    type: "payout_on_hold",
    severity: "warning",
    title: "Utbetalning pausad",
    body: HOLD_TEXT[reason] || reason,
    jobId,
    userId: job.workerId || job.assignedWorkerId || "",
  });
  return { jobId, payoutStatus: "on_hold", reason };
}

async function failPayout(db, ref, jobId, job, reason, detail) {
  await ref.set(
    { payoutStatus: "failed", payoutFailReason: reason, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  if (detail) {
    await upsertAlert(db, {
      key: `payout_failed:${jobId}`,
      type: "payout_failed",
      severity: "critical",
      title: "Utbetalning stoppad",
      body: detail,
      jobId,
      userId: job.workerId || job.assignedWorkerId || "",
    });
  }
  return { jobId, payoutStatus: "failed", reason };
}

const PAYING_STALE_MS = 2 * 60 * 1000;

export async function transferJob(stripe, db, jobId) {
  const ref = db.collection("jobs").doc(jobId);
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { missing: true };
    const current = snap.data();
    if (current.transferId || current.payoutStatus === "paid") {
      return { done: true, transferId: current.transferId || null };
    }
    const blocked = payoutBlockedReason(current);
    if (blocked) return { blocked, job: current };
    const claimedAt = millis(current.payoutClaimedAt);
    if (current.payoutStatus === "paying" && claimedAt != null && Date.now() - claimedAt < PAYING_STALE_MS) {
      return { inFlight: true };
    }
    tx.set(ref, { payoutStatus: "paying", payoutClaimedAt: Date.now() }, { merge: true });
    return { job: current };
  });
  if (claimed.missing) {
    const error = new Error("Uppdraget finns inte");
    error.status = 404;
    throw error;
  }
  if (claimed.done) return { jobId, payoutStatus: "paid", transferId: claimed.transferId };
  if (claimed.inFlight) return { jobId, payoutStatus: "paying" };
  if (claimed.blocked) return holdPayout(db, ref, jobId, claimed.job, claimed.blocked);
  const job = claimed.job;
  if (!job.paymentIntentId) return failPayout(db, ref, jobId, job, "missing_payment");
  const workerId = job.workerId || job.assignedWorkerId;
  const offerId = job.offerId;
  let destination = "";
  if (workerId) {
    const worker = await db.collection("users").doc(workerId).get();
    destination = worker.data()?.stripeAccountId || "";
  }
  if (!destination && offerId) {
    const offer = await db.collection("offers").doc(offerId).get();
    const owner = offer.data()?.ownerId;
    if (owner) {
      const worker = await db.collection("users").doc(owner).get();
      destination = worker.data()?.stripeAccountId || "";
    }
  }
  if (!destination) return failPayout(db, ref, jobId, job, "missing_account");
  const intent = await stripe.paymentIntents.retrieve(job.paymentIntentId, { expand: ["latest_charge"] });
  const charge = intent.latest_charge;
  const chargeId = typeof charge === "string" ? charge : charge?.id;
  if (!chargeId || intent.status !== "succeeded") return failPayout(db, ref, jobId, job, "charge_not_ready");
  const charged = intent.amount_received || intent.amount;
  let amount;
  try {
    // Partial refunds before payout reduce the worker's part pro rata.
    amount = payoutAmountOre(job, charged) - workerPartOfRefundOre(job.refundedOre, job);
    if (amount <= 0) throw new PayoutAmountError("Inget kvar att betala ut efter återbetalning", "nothing_left_after_refund");
  } catch (error) {
    if (!(error instanceof PayoutAmountError)) throw error;
    return failPayout(db, ref, jobId, job, error.reason, error.message);
  }
  const transfer = await stripe.transfers.create(
    {
      amount,
      currency: "sek",
      destination,
      source_transaction: chargeId,
      transfer_group: jobId,
      metadata: {
        jobId,
        offerId: offerId || "",
        workerId: workerId || "",
        customerId: job.ownerId || "",
      },
    },
    { idempotencyKey: `payout:${jobId}` },
  );
  // A refund can land between the claim and this write. Don't record "paid" over it.
  const raced = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const latest = snap.exists ? snap.data() : {};
    const reason = payoutBlockedReason(latest);
    const clawback = reason === "refunded" || reason === "dispute_lost";
    tx.set(
      ref,
      {
        payoutStatus: clawback ? "reversed" : "paid",
        transferId: transfer.id,
        transferAmountOre: amount,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return clawback ? reason : "";
  });
  if (raced) {
    await stripe.transfers.createReversal(
      transfer.id,
      { amount, metadata: { jobId, reason: raced } },
      { idempotencyKey: `payout-race:${jobId}` },
    ).catch(() => undefined);
  }
  await db.collection("payouts").doc(transfer.id).set({
    ownerId: workerId || "",
    jobId,
    transferId: transfer.id,
    amount,
    status: "paid",
    createdAt: FieldValue.serverTimestamp(),
  });
  // Approved and paid Tilläggsbelopp go out with the job, each from its own charge.
  const extras = raced ? [] : await transferPaidExtras(stripe, db, jobId, job, destination);
  return { jobId, payoutStatus: "paid", transferId: transfer.id, amount, ...(extras.length ? { extras } : {}) };
}

export function stampNow() {
  return Timestamp.now();
}
