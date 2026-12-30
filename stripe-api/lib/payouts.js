import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { upsertAlert } from "./alerts.js";
import { adminDb } from "./firebase.js";
import { stripeClient } from "./stripe.js";
import { PayoutAmountError, payoutAmountOre, workerPartOfRefundOre } from "./money.js";
import { transferPaidExtras } from "./extra-charges.js";
import { safeRefresh } from "./public-identity.js";
import { notifyJobStatus, safePush } from "./push.js";
import { ADULT_ONLY_MESSAGE, accountAdultStatus } from "./adult-only.js";

/** Funds become withdrawable 30 minutes after payment is received (no separate customer approval gate). */
export const RELEASE_HOLD_MS = 30 * 60 * 1000;
/** Legacy fallback for pre-deploy worker_completed jobs so nothing in flight is stranded. */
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

/** Server-written hold start (payment receipt). Falls back to paidAt/completedAt for legacy jobs. */
export function payoutHoldMillis(job, hold) {
  const started = Number(hold?.startedAt);
  if (Number.isFinite(started) && started > 0) return started;
  return millis(job?.paidAt) ?? completedMillis(job);
}

/** Timestamp (ms) when a scheduled job's 30-minute hold ends and funds may transfer to the worker. */
export function releaseAtMillis(job, hold) {
  const fromHold = Number(hold?.releaseAt);
  if (Number.isFinite(fromHold) && fromHold > 0) return fromHold;
  const fromJob = millis(job?.releaseAt);
  if (fromJob != null && fromJob > 0) return fromJob;
  const started = payoutHoldMillis(job, hold);
  return started != null ? started + RELEASE_HOLD_MS : null;
}

/** True when a scheduled job has passed its 30-minute window and has no dispute/refund block. */
export function isReleaseDue(job, hold, now = Date.now()) {
  if (!job || job.payoutStatus !== "scheduled") return false;
  if (job.transferId) return false;
  if (payoutBlockedReason(job)) return false;
  const dueAt = releaseAtMillis(job, hold);
  return dueAt != null && now >= dueAt;
}

/**
 * Legacy: jobs put on_hold only because the customer reported a problem (before reports became contact-only).
 * They go back to "scheduled" on their original 30-minute schedule. Dispute/refund/cancel holds are left alone.
 */
export function isLegacyProblemHold(job) {
  return Boolean(job) && job.payoutStatus === "on_hold" && job.payoutHoldReason === "problem_reported" && !job.transferId;
}

async function unstickLegacyProblemHold(db, ref, job) {
  if (!isLegacyProblemHold(job)) return job;
  await ref.set(
    { payoutStatus: "scheduled", payoutHoldReason: "", updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  return { ...job, payoutStatus: "scheduled", payoutHoldReason: "" };
}

const PRESERVE_PAYOUT_STATUS = new Set(["paid", "reversed", "canceled", "on_hold", "paying"]);

/**
 * Called from payment_intent.succeeded: paying IS the approval.
 * Moves the job straight to "completed" (unlocking mutual ratings immediately for both sides)
 * and schedules the payout transfer for 30 minutes after payment receipt.
 * Idempotent on webhook retries: an existing payoutHolds/{jobId} timestamp is never pushed forward.
 */
export async function schedulePayoutOnPayment(db, jobId, { now = Date.now(), current = null, jobPatch = {} } = {}) {
  const holdRef = db.collection("payoutHolds").doc(jobId);
  const holdSnap = await holdRef.get();
  let releaseAtMs;
  if (holdSnap.exists) {
    releaseAtMs = releaseAtMillis(current || {}, holdSnap.data()) || (now + RELEASE_HOLD_MS);
  } else {
    releaseAtMs = now + RELEASE_HOLD_MS;
    await holdRef.set({
      jobId,
      startedAt: now,
      releaseAt: releaseAtMs,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
  const patch = { ...jobPatch };
  if (current?.status !== "cancelled") {
    patch.status = "completed";
    if (!current?.completedAt) patch.completedAt = FieldValue.serverTimestamp();
  }
  const keepExistingPayout = Boolean(current?.transferId) || PRESERVE_PAYOUT_STATUS.has(current?.payoutStatus);
  if (!keepExistingPayout) {
    patch.payoutStatus = "scheduled";
    patch.releaseAt = Timestamp.fromMillis(releaseAtMs);
  }
  await db.collection("jobs").doc(jobId).set(patch, { merge: true });
  return { jobId, status: patch.status || current?.status || "completed", payoutStatus: patch.payoutStatus || current?.payoutStatus || "scheduled", releaseAtMs };
}

/** Why a job must not be paid out right now ("" means it may be). */
export function payoutBlockedReason(job) {
  // A customer problem report is contact-only and never blocks the payout.
  if (job.disputeStatus === "lost" || job.paymentStatus === "dispute_lost") return "dispute_lost";
  if (job.disputeId && !DISPUTE_SETTLED.has(job.disputeStatus)) return "dispute_open";
  if (job.paymentStatus === "refunded") return "refunded";
  const total = Number(job.amountOre) || 0;
  if (total > 0 && Number(job.refundedOre) >= total) return "refunded";
  if (job.status === "cancelled") return "cancelled";
  return "";
}

/** The only explanation a worker gets for the 30-minute withdrawal lock. */
export const WITHDRAW_LOCK_MESSAGE = "Av säkerhetsskäl kan beloppet tas ut efter 30 minuter.";

const NOT_CREDITED_PAYOUT_STATUS = new Set(["paid", "reversed", "canceled", "reversal_failed"]);

/**
 * Money the customer has paid that belongs to the worker but has not been transferred to the
 * worker's connected account yet (it moves there 30 minutes after payment, as before).
 * Shown in the worker's Saldo right away. Each job unlocks for withdrawal at its own releaseAt.
 * Disputed, refunded and cancelled jobs are not credited. A problem report never matters here.
 */
export async function creditedPendingForWorker(db, workerId, now = Date.now()) {
  const empty = { creditedOre: 0, lockedOre: 0, nextUnlockAt: null };
  if (!workerId) return empty;
  const [byWorker, byAssigned] = await Promise.all([
    db.collection("jobs").where("workerId", "==", workerId).get(),
    db.collection("jobs").where("assignedWorkerId", "==", workerId).get().catch(() => ({ docs: [] })),
  ]);
  const docs = new Map();
  for (const doc of [...byWorker.docs, ...byAssigned.docs]) docs.set(doc.id, doc);
  let creditedOre = 0;
  let lockedOre = 0;
  let nextUnlockAt = null;
  for (const doc of docs.values()) {
    const job = doc.data();
    if (job.transferId || NOT_CREDITED_PAYOUT_STATUS.has(job.payoutStatus)) continue;
    if (job.paymentStatus !== "succeeded" && job.paymentStatus !== "partially_refunded") continue;
    if (!isLegacyProblemHold(job) && payoutBlockedReason(job)) continue;
    const workOre = Number(job.workOre);
    if (!Number.isInteger(workOre) || workOre <= 0) continue;
    const amount = workOre - workerPartOfRefundOre(job.refundedOre, job);
    if (amount <= 0) continue;
    creditedOre += amount;
    const hold = await db.collection("payoutHolds").doc(doc.id).get();
    const dueAt = releaseAtMillis(job, hold.exists ? hold.data() : null);
    if (dueAt != null && now < dueAt) {
      lockedOre += amount;
      if (nextUnlockAt == null || dueAt < nextUnlockAt) nextUnlockAt = dueAt;
    }
  }
  return { creditedOre, lockedOre, nextUnlockAt };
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
  const legacyHeld = await db.collection("jobs").where("payoutStatus", "==", "on_hold").get();
  const candidates = [...snap.docs, ...legacyHeld.docs.filter((doc) => isLegacyProblemHold(doc.data()))];
  for (const doc of candidates) {
    const job = await unstickLegacyProblemHold(db, doc.ref, doc.data());
    const hold = await db.collection("payoutHolds").doc(doc.id).get();
    const dueAt = releaseAtMillis(job, hold.exists ? hold.data() : null);
    if (dueAt == null || now < dueAt) continue;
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

/**
 * On-demand release for one worker (called when they view Saldo or request a withdrawal)
 * so funds become available at t+30m without waiting for the daily cron.
 * Uses a single-field query on workerId (no composite Firestore index needed).
 */
export async function releaseDuePayoutsForWorker(workerId, now = Date.now(), deps = {}) {
  if (!workerId) return [];
  const db = deps.db || adminDb();
  const stripe = deps.stripe || stripeClient();
  const results = [];
  const snap = await db.collection("jobs").where("workerId", "==", workerId).get();
  for (const doc of snap.docs) {
    const job = await unstickLegacyProblemHold(db, doc.ref, doc.data());
    if (job.transferId || job.payoutStatus === "paid") continue;
    if (job.payoutStatus === "scheduled") {
      const hold = await db.collection("payoutHolds").doc(doc.id).get();
      const dueAt = releaseAtMillis(job, hold.exists ? hold.data() : null);
      if (dueAt == null || now < dueAt) continue;
      try {
        results.push(await transferJob(stripe, db, doc.id, job));
      } catch (error) {
        console.warn("[payouts] on-demand release failed", doc.id, String(error?.message || error).slice(0, 200));
      }
      continue;
    }
    if (isAutoReleaseDue(job, now)) {
      try {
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
        await safeRefresh(db, workerId);
        await safePush(() => notifyJobStatus(db, doc.id, ""));
        results.push({ ...(await transferJob(stripe, db, doc.id, job)), autoReleased: true });
      } catch (error) {
        console.warn("[payouts] legacy auto-release failed", doc.id, String(error?.message || error).slice(0, 200));
      }
    }
  }
  return results;
}

export async function scheduleOrTransfer(jobId, deps = {}) {
  const db = deps.db || adminDb();
  const now = deps.now ?? Date.now();
  const ref = db.collection("jobs").doc(jobId);
  const snap = await ref.get();
  if (!snap.exists) {
    const error = new Error("Uppdraget finns inte");
    error.status = 404;
    throw error;
  }
  const job = await unstickLegacyProblemHold(db, ref, snap.data());
  if (job.transferId || job.payoutStatus === "paid") {
    return { jobId, payoutStatus: "paid", transferId: job.transferId || null };
  }
  const blocked = payoutBlockedReason(job);
  if (blocked) return holdPayout(db, ref, jobId, job, blocked);
  const holdSnap = await db.collection("payoutHolds").doc(jobId).get();
  const dueAt = releaseAtMillis(job, holdSnap.exists ? holdSnap.data() : null);
  if (dueAt == null || now < dueAt) {
    const releaseAtMs = dueAt ?? (now + RELEASE_HOLD_MS);
    await ref.set(
      { payoutStatus: "scheduled", releaseAt: Timestamp.fromMillis(releaseAtMs), updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    return { jobId, payoutStatus: "scheduled", releaseAt: releaseAtMs };
  }
  return transferJob(deps.stripe || stripeClient(), db, jobId, job);
}

const HOLD_TEXT = {
  dispute_open: "Kunden har bestridit betalningen. Utbetalningen väntar tills tvisten är avgjord.",
  dispute_lost: "Tvisten förlorades. Ingen utbetalning ska göras.",
  refunded: "Betalningen är återbetald. Ingen utbetalning ska göras.",
  cancelled: "Uppdraget är avbokat.",
  adult_only: ADULT_ONLY_MESSAGE,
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
  let recipient = workerId;
  if (!destination && offerId) {
    const offer = await db.collection("offers").doc(offerId).get();
    const owner = offer.data()?.ownerId;
    if (owner) {
      recipient = owner;
      const worker = await db.collection("users").doc(owner).get();
      destination = worker.data()?.stripeAccountId || "";
    }
  }
  if (recipient && await accountAdultStatus(db, recipient) === "underage") {
    return holdPayout(db, ref, jobId, job, "adult_only");
  }
  if (!destination) return failPayout(db, ref, jobId, job, "missing_account");
  const saldo = job.paymentMethod === "saldo";
  let intent;
  if (saldo) {
    const debit = await stripe.charges.retrieve(job.paymentIntentId);
    intent = { status: debit.status, amount: debit.amount, amount_received: debit.amount, latest_charge: debit.id };
  } else {
    intent = await stripe.paymentIntents.retrieve(job.paymentIntentId, { expand: ["latest_charge"] });
  }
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
  let transfer;
  try {
    transfer = await stripe.transfers.create(
      {
        amount,
        currency: "sek",
        destination,
        // Account debits fund the platform balance; the helper is paid from that balance.
        ...(saldo ? {} : { source_transaction: chargeId }),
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
  } catch (error) {
    // Transient Stripe failure: put the job back to "scheduled" so the next wallet view or cron retries safely
    // with the exact same idempotencyKey.
    await ref.set(
      { payoutStatus: "scheduled", payoutClaimedAt: null, updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    ).catch(() => undefined);
    throw error;
  }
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
