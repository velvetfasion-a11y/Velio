import { FieldValue } from "firebase-admin/firestore";
import { upsertAlert } from "./alerts.js";
import { attachCustomerToReusableIntent, ensureCustomerAndSession } from "./customer.js";
import { assertAdult } from "./adult-only.js";

/**
 * Dricks (tips). After a job is finished and accepted (status "completed": the customer approved it,
 * or the 48 h auto-release ran), the customer may tip the helper once.
 * - The tip is its own PaymentIntent, never part of the job charge.
 * - The tip is its own PaymentIntent. The card payment fee (1,5 % + 1,80 kr, rounded to whole öre)
 *   is deducted from the tip; the helper gets tip minus fee, transferred from the tip's own charge
 *   (source_transaction) as soon as the payment succeeds. Separate charges and transfers have no
 *   application_fee_amount, so the fee is simply kept back from the transfer.
 * - Refunds and disputes reverse the helper's part pro rata on what was transferred (tip minus fee).
 * - A refund or dispute of the tip reverses the tip transfer pro rata. A refund of the job never
 *   touches the tip, and a refunded tip never touches the job.
 * Stored on jobs/{jobId}/tips/{tipId} (server-only) with a summary on the job (tipStatus, tipAmountOre).
 * Feature flag: TIPS_ENABLED=on on velio-api (off by default).
 */

export const TIP_MIN_SEK = 10;
/** Card payment fee on a tip: 1,5 % + 1,80 kr (Stripe SE card pricing), deducted from the tip. */
export const TIP_FEE_PERCENT = 0.015;
export const TIP_FEE_FIXED_ORE = 180;

export function tipFeeOre(amountOre) {
  const amount = Math.max(0, Math.round(Number(amountOre) || 0));
  if (!amount) return 0;
  return Math.min(amount, Math.round(amount * TIP_FEE_PERCENT) + TIP_FEE_FIXED_ORE);
}

/** What the helper gets: the tip minus the card fee. */
export function tipNetOre(amountOre) {
  const amount = Math.max(0, Math.round(Number(amountOre) || 0));
  return Math.max(0, amount - tipFeeOre(amount));
}
export const TIP_MAX_SEK = 2000;
const PAID = new Set(["succeeded", "partially_refunded"]);
const CANCELABLE = new Set(["requires_payment_method", "requires_confirmation", "requires_action"]);

function fail(status, message, extra = {}) {
  const error = new Error(message);
  error.status = status;
  Object.assign(error, extra);
  throw error;
}

export function tipsEnabled(env = process.env) {
  return ["on", "1", "true", "yes"].includes(String(env.TIPS_ENABLED || "").trim().toLowerCase());
}

export function tipRef(db, jobId, tipId) {
  return db.collection("jobs").doc(jobId).collection("tips").doc(tipId);
}

/** Whole kronor between TIP_MIN_SEK and TIP_MAX_SEK. */
export function validTipSek(value) {
  const amount = Number(value);
  return Number.isInteger(amount) && amount >= TIP_MIN_SEK && amount <= TIP_MAX_SEK;
}

/** Client retry id -> a safe Firestore document id (letters, digits, - and _). */
export function tipIdFrom(requestId) {
  const id = String(requestId || "").trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(id) ? id : "";
}

export function isTipIntent(intent) {
  return intent?.metadata?.type === "tip" && Boolean(intent.metadata?.jobId) && Boolean(intent.metadata?.tipId);
}

function reply(intent, tipId, customerSessionClientSecret = "", customerId = "") {
  return {
    clientSecret: intent.client_secret,
    paymentIntentId: intent.id,
    amount: intent.amount,
    currency: intent.currency,
    tipId,
    ...(customerId ? { customerId } : {}),
    ...(customerSessionClientSecret ? { customerSessionClientSecret } : {}),
  };
}

/**
 * Customer taps "Skicka dricks": returns a PaymentIntent for the tip, confirmed in the in-app
 * payment sheet (checkout does not save cards, so there is no off-session charge to try first).
 * Only for the job's own customer, a completed job, a helper with a payout account, and no earlier paid tip.
 */
export async function prepareTipPayment({ db, stripe, uid, jobId, amountSek, requestId, platform = "web", env = process.env }) {
  if (!tipsEnabled(env)) fail(404, "Dricks är inte påslaget ännu", { code: "tips_disabled" });
  if (!jobId) fail(400, "jobId krävs");
  if (!validTipSek(amountSek)) fail(400, "Dricks kan vara " + TIP_MIN_SEK + " till " + TIP_MAX_SEK + " kr i hela kronor", { code: "tip_amount" });
  const tipId = tipIdFrom(requestId);
  if (!tipId) fail(400, "requestId krävs");
  const jobSnap = await db.collection("jobs").doc(jobId).get();
  if (!jobSnap.exists) fail(404, "Uppdraget finns inte");
  const job = jobSnap.data();
  if (job.ownerId !== uid) fail(403, "Bara kunden kan ge dricks");
  if (job.status !== "completed") fail(409, "Du kan ge dricks när jobbet är avslutat", { code: "not_completed" });
  if (!PAID.has(job.paymentStatus)) fail(409, "Jobbet är inte betalt");
  if (PAID.has(job.tipStatus)) fail(409, "Du har redan gett dricks för det här jobbet", { code: "tip_already_paid" });
  if (job.tipStatus === "processing") fail(409, "Dricksen behandlas redan", { code: "payment_processing" });
  const helperId = job.workerId || job.assignedWorkerId || "";
  if (!helperId) fail(409, "Jobbet saknar utförare");
  const helper = await db.collection("users").doc(helperId).get();
  const destination = helper.data()?.stripeAccountId || "";
  if (!destination) fail(409, "Utföraren kan inte ta emot dricks just nu", { code: "helper_no_account" });

  const amountOre = Number(amountSek) * 100;
  const ref = tipRef(db, jobId, tipId);
  const existingSnap = await ref.get();
  const existing = existingSnap.exists ? existingSnap.data() : null;
  if (existing && existing.customerId !== uid) fail(403, "Bara kunden kan ge dricks");
  const { customerId, customerSessionClientSecret } = await ensureCustomerAndSession({ db, stripe, uid, platform });
  if (existing?.paymentIntentId) {
    const open = await stripe.paymentIntents.retrieve(existing.paymentIntentId);
    if (open.status === "succeeded") fail(409, "Du har redan gett dricks för det här jobbet", { code: "tip_already_paid" });
    if (open.status === "processing") fail(409, "Dricksen behandlas redan", { code: "payment_processing" });
    if (open.status !== "canceled" && open.amount === amountOre && open.currency === "sek") {
      const reusable = await attachCustomerToReusableIntent({ stripe, intent: open, customerId });
      return reply(reusable, tipId, customerSessionClientSecret, customerId);
    }
    if (CANCELABLE.has(open.status)) await stripe.paymentIntents.cancel(open.id, { cancellation_reason: "abandoned" });
  }
  // A different, unpaid earlier tip attempt on this job: cancel it so only one tip can ever be paid.
  if (job.tipPaymentIntentId && job.tipPaymentIntentId !== existing?.paymentIntentId) {
    const earlier = await stripe.paymentIntents.retrieve(job.tipPaymentIntentId).catch(() => null);
    if (earlier?.status === "succeeded") fail(409, "Du har redan gett dricks för det här jobbet", { code: "tip_already_paid" });
    if (earlier?.status === "processing") fail(409, "Dricksen behandlas redan", { code: "payment_processing" });
    if (earlier && CANCELABLE.has(earlier.status)) await stripe.paymentIntents.cancel(earlier.id, { cancellation_reason: "abandoned" });
  }

  const transferGroup = "tip_" + jobId;
  const intent = await stripe.paymentIntents.create(
    {
      amount: amountOre,
      currency: "sek",
      ...(customerId ? { customer: customerId } : {}),
      automatic_payment_methods: { enabled: true },
      transfer_group: transferGroup,
      description: "Dricks",
      metadata: {
        type: "tip",
        jobId,
        tipId,
        helperId,
        customerId: uid,
        transfer_group: transferGroup,
        feeOre: String(tipFeeOre(amountOre)),
      },
    },
    { idempotencyKey: "tip:" + jobId + ":" + tipId + ":" + amountOre },
  );
  await ref.set(
    {
      jobId,
      tipId,
      customerId: uid,
      helperId,
      amountOre,
      currency: "sek",
      feeOre: tipFeeOre(amountOre),
      netOre: tipNetOre(amountOre),
      paymentIntentId: intent.id,
      status: "requires_payment",
      createdAt: existing?.createdAt || FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await db.collection("jobs").doc(jobId).set(
    { tipId, tipPaymentIntentId: intent.id, tipStatus: "requires_payment", tipAmountOre: amountOre, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  // Server-only lookup so refund and dispute webhooks find the tip from its PaymentIntent.
  await db.collection("tipIntents").doc(intent.id).set({ jobId, tipId, createdAt: FieldValue.serverTimestamp() });
  return reply(intent, tipId, customerSessionClientSecret, customerId);
}

/** Finds the tip a PaymentIntent belongs to (null for job and extra payments). */
export async function findTipByIntent(db, paymentIntentId) {
  if (!paymentIntentId) return null;
  const link = await db.collection("tipIntents").doc(paymentIntentId).get();
  if (!link.exists) return null;
  const { jobId, tipId } = link.data();
  const snap = await tipRef(db, jobId, tipId).get();
  return snap.exists ? { jobId, tipId, ref: snap.ref, tip: snap.data() } : null;
}

async function setJobTip(db, jobId, tipId, patch) {
  const job = await db.collection("jobs").doc(jobId).get();
  // Only mirror the job summary for the tip the job points at (an abandoned attempt never overwrites it).
  if (job.exists && job.data().tipId && job.data().tipId !== tipId) return;
  await db.collection("jobs").doc(jobId).set({ ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

/**
 * payment_intent.succeeded / payment_failed for a tip. On success, sends 100 % of the tip to the
 * helper at once, from the tip's own charge. Idempotent: one transfer per PaymentIntent.
 */
export async function applyTipIntent(db, stripe, intent, status) {
  const { jobId, tipId } = intent.metadata;
  const ref = tipRef(db, jobId, tipId);
  const snap = await ref.get();
  if (!snap.exists) return { handled: false, reason: "tip_not_found" };
  const tip = snap.data();
  if (tip.paymentIntentId && tip.paymentIntentId !== intent.id) {
    if (status === "succeeded") {
      // An abandoned attempt was paid anyway: nothing is sent automatically, a human refunds or pays it out.
      await upsertAlert(db, {
        key: "tip_stale_paid:" + intent.id,
        type: "payment_review",
        severity: "warning",
        title: "Dricks betald på ett gammalt försök",
        body: "Kontrollera och återbetala eller betala ut manuellt: " + intent.id,
        jobId,
      });
    }
    return { handled: false, reason: "stale_intent" };
  }
  if (status === "failed") {
    if (PAID.has(tip.status) || tip.transferId) return { handled: false, reason: "already_settled" };
    await ref.set({ status: "failed", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await setJobTip(db, jobId, tipId, { tipStatus: "failed" });
    return { handled: true, jobId, tipId, status: "failed" };
  }
  const chargeId = typeof intent.latest_charge === "string" ? intent.latest_charge : intent.latest_charge?.id || "";
  const amountOre = intent.amount_received || intent.amount || 0;
  const patch = {
    status: tip.status === "partially_refunded" || tip.status === "refunded" ? tip.status : "succeeded",
    paymentIntentId: intent.id,
    chargeId,
    amountOre,
    paidAt: tip.paidAt || FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };
  await ref.set(patch, { merge: true });
  await setJobTip(db, jobId, tipId, { tipStatus: patch.status, tipAmountOre: amountOre, tipPaymentIntentId: intent.id });
  const transfer = await transferTip(db, stripe, { jobId, tipId, ref, tip: { ...tip, ...patch } });
  return { handled: true, jobId, tipId, status: "succeeded", ...transfer };
}

/** One transfer of the whole tip to the helper's connected account (no fee, no hold). */
export async function transferTip(db, stripe, { jobId, tipId, ref, tip }) {
  if (tip.transferId) return { transferId: tip.transferId, payoutStatus: "paid" };
  const claimed = await db.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    const data = current.exists ? current.data() : null;
    if (!data || data.transferId || data.payoutStatus === "paying") return null;
    tx.set(ref, { payoutStatus: "paying" }, { merge: true });
    return data;
  });
  if (!claimed) return { payoutStatus: "skipped" };
  try {
    await assertAdult(db, claimed.helperId);
    const helper = await db.collection("users").doc(claimed.helperId).get();
    const destination = helper.data()?.stripeAccountId || "";
    if (!destination) throw Object.assign(new Error("Utföraren saknar utbetalningskonto"), { reason: "missing_account" });
    let chargeId = claimed.chargeId || "";
    if (!chargeId) {
      const intent = await stripe.paymentIntents.retrieve(claimed.paymentIntentId);
      chargeId = typeof intent.latest_charge === "string" ? intent.latest_charge : intent.latest_charge?.id || "";
    }
    if (!chargeId) throw Object.assign(new Error("Betalningen är inte klar"), { reason: "charge_not_ready" });
    const grossOre = Number(claimed.amountOre);
    const feeOre = tipFeeOre(grossOre);
    const netOre = tipNetOre(grossOre);
    // Refunded before the transfer: take the helper's pro-rata part (of the net) off.
    const amount = netOre - tipPartOre(claimed.refundedOre, { amountOre: grossOre, transferAmountOre: netOre });
    if (!Number.isInteger(amount) || amount <= 0) throw Object.assign(new Error("Inget kvar att betala ut"), { reason: "nothing_left" });
    const transfer = await stripe.transfers.create(
      {
        amount,
        currency: "sek",
        destination,
        source_transaction: chargeId,
        transfer_group: "tip_" + jobId,
        metadata: { type: "tip", jobId, tipId, helperId: claimed.helperId || "", customerId: claimed.customerId || "" },
      },
      { idempotencyKey: "tip-transfer:" + jobId + ":" + tipId },
    );
    await ref.set({ payoutStatus: "paid", transferId: transfer.id, transferAmountOre: amount, feeOre, netOre, transferredAt: FieldValue.serverTimestamp() }, { merge: true });
    await createTipStatement(db, { jobId, tipId, tip: claimed, transferId: transfer.id, grossOre, feeOre, netOre: amount }).catch(() => null);
    await setJobTip(db, jobId, tipId, { tipTransferId: transfer.id });
    await db.collection("payouts").doc(transfer.id).set({
      ownerId: claimed.helperId || "",
      jobId,
      tipId,
      kind: "tip",
      transferId: transfer.id,
      amount,
      status: "paid",
      createdAt: FieldValue.serverTimestamp(),
    });
    return { transferId: transfer.id, transferAmountOre: amount, payoutStatus: "paid" };
  } catch (error) {
    const reason = error.reason || "transfer_failed";
    await ref.set({ payoutStatus: "failed", payoutFailReason: reason }, { merge: true });
    await upsertAlert(db, {
      key: "tip_payout_failed:" + jobId + ":" + tipId,
      type: "payout_failed",
      severity: "critical",
      title: "Dricks kunde inte betalas ut",
      body: error.message || reason,
      jobId,
      userId: claimed.helperId || "",
    });
    return { payoutStatus: "failed", reason };
  }
}

/**
 * The helper's statement for a tip (invoices/tip_{transferId}): Dricks, "Avgift dricks", total = net.
 * Only the helper (workerId) can read it; no customer is attached and nothing is emailed.
 */
export async function createTipStatement(db, { jobId, tipId, tip, transferId, grossOre, feeOre, netOre }) {
  const ref = db.collection("invoices").doc("tip_" + transferId);
  const existing = await ref.get();
  if (existing.exists) return existing.data();
  const jobSnap = await db.collection("jobs").doc(jobId).get().catch(() => null);
  const job = jobSnap?.exists ? jobSnap.data() : {};
  const statement = {
    kind: "tip",
    buyerId: "",
    workerId: tip.helperId || "",
    jobId,
    tipId,
    transferId,
    title: "Dricks",
    issuedAt: new Date().toISOString(),
    job: { category: "Dricks", title: "Dricks", date: "", address: "" },
    lines: [
      { title: "Dricks", amountOre: grossOre },
      { title: "Avgift dricks", amountOre: -feeOre },
    ],
    totalOre: netOre,
    velio: { name: String(process.env.VELIO_COMPANY_NAME || "").trim() || "VELIO" },
    createdAt: FieldValue.serverTimestamp(),
  };
  await db.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    if (current.exists) return;
    const counterRef = db.collection("counters").doc("invoices");
    const counter = await tx.get(counterRef);
    const year = Number(statement.issuedAt.slice(0, 4));
    const data = counter.exists ? counter.data() : {};
    const value = data.year === year ? Number(data.value || 0) + 1 : 1;
    tx.set(counterRef, { year, value, updatedAt: FieldValue.serverTimestamp() });
    tx.set(ref, { ...statement, number: "VELIO-" + year + "-" + String(value).padStart(6, "0") });
  });
  return statement;
}

/** Reverse the tip transfer until `target` öre in total has been reversed (never more than is left). */
async function reverseTipTo(stripe, found, target, metadata, idempotencyKey) {
  const transfer = await stripe.transfers.retrieve(found.tip.transferId);
  const reversed = transfer.amount_reversed || 0;
  const left = Math.max(0, (transfer.amount || 0) - reversed);
  const missing = Math.min(left, Math.max(0, target - reversed));
  let reversal = null;
  if (missing > 0) {
    reversal = await stripe.transfers.createReversal(
      found.tip.transferId,
      { amount: missing, metadata: { type: "tip", jobId: found.jobId, tipId: found.tipId, ...metadata } },
      { idempotencyKey },
    );
  }
  return { reversal, reversedOre: reversed + missing, leftOre: left - missing };
}

/** Helper's share of a refunded/disputed tip amount: pro rata on what was transferred (tip minus the card fee). */
export function tipPartOre(refundOre, tip) {
  const refund = Math.max(0, Math.round(Number(refundOre) || 0));
  const total = Number(tip?.amountOre) || 0;
  const sent = Number(tip?.transferAmountOre) || total;
  if (!refund || total <= 0 || sent <= 0) return 0;
  return Math.min(sent, Math.round((refund * sent) / total));
}

/** charge.refunded on a tip: mirror it and reverse the helper's part of the tip transfer. Never touches the job's money. */
export async function handleTipRefunded(db, stripe, charge, found) {
  const { jobId, tipId, ref, tip } = found;
  const refundedOre = charge.amount_refunded || 0;
  const captured = tip.amountOre || charge.amount_captured || charge.amount || 0;
  const full = charge.refunded === true || (captured > 0 && refundedOre >= captured);
  const status = full ? "refunded" : "partially_refunded";
  const patch = { status, refundedOre, updatedAt: FieldValue.serverTimestamp() };
  let reversalId = null;
  if (tip.transferId) {
    try {
      const out = await reverseTipTo(stripe, found, tipPartOre(refundedOre, { ...tip, amountOre: captured }), { reason: "refund", chargeId: charge.id }, "tip-refund-reversal:" + charge.id + ":" + refundedOre);
      reversalId = out.reversal?.id || null;
      patch.transferReversedOre = out.reversedOre;
      if (full) patch.payoutStatus = "reversed";
    } catch (error) {
      await upsertAlert(db, {
        key: "tip_refund_reversal_failed:" + jobId + ":" + tipId,
        type: "refund_reversal_failed",
        severity: "critical",
        title: "Återföring av dricks misslyckades",
        body: error.message || "okänt fel",
        jobId,
      });
    }
  } else if (full) {
    patch.payoutStatus = "canceled";
  }
  await ref.set(patch, { merge: true });
  await setJobTip(db, jobId, tipId, { tipStatus: status, tipRefundedOre: refundedOre });
  return { handled: true, jobId, tipId, status, refundedOre, reversalId };
}

/**
 * charge.dispute.* on a tip. The tip was paid out at once, so as soon as the bank pulls the money
 * (dispute created / funds_withdrawn) the disputed part is reversed from the helper. If VELIO wins
 * (closed won / funds_reinstated with status won), the helper gets the tip back once.
 */
export async function handleTipDispute(db, stripe, event, found) {
  const dispute = event.data.object;
  const { jobId, tipId, ref, tip } = found;
  const closed = event.type === "charge.dispute.closed";
  const won = (closed || event.type === "charge.dispute.funds_reinstated") && (dispute.status === "won" || dispute.status === "warning_closed");
  const lost = closed && dispute.status === "lost";
  const withdrawn = event.type === "charge.dispute.created" || event.type === "charge.dispute.funds_withdrawn" || lost;
  const patch = {
    status: won ? (Number(tip.refundedOre) > 0 ? "partially_refunded" : "succeeded") : lost ? "dispute_lost" : "disputed",
    disputeId: dispute.id,
    disputeStatus: dispute.status || "",
    updatedAt: FieldValue.serverTimestamp(),
  };
  let reversalId = null;
  let repayId = null;
  if (withdrawn && tip.transferId && !(won)) {
    try {
      const disputedOre = Number(dispute.amount) || Number(tip.amountOre) || 0;
      const alreadyRefunded = tipPartOre(tip.refundedOre, tip);
      const target = Math.min(Number(tip.transferAmountOre) || Number(tip.amountOre) || 0, alreadyRefunded + tipPartOre(disputedOre, tip));
      const out = await reverseTipTo(stripe, found, target, { reason: "dispute", disputeId: dispute.id }, "tip-dispute-reversal:" + dispute.id);
      reversalId = out.reversal?.id || tip.disputeReversalId || null;
      patch.transferReversedOre = out.reversedOre;
      if (reversalId) patch.disputeReversalId = reversalId;
      if (out.reversal) patch.disputeReversedOre = out.reversal.amount;
      patch.payoutStatus = "reversed";
    } catch (error) {
      patch.payoutStatus = "reversal_failed";
      await upsertAlert(db, {
        key: "tip_dispute_reversal_failed:" + jobId + ":" + tipId,
        type: "dispute_reversal_failed",
        severity: "critical",
        title: "Bestriden dricks kunde inte återföras",
        body: error.message || "okänt fel",
        jobId,
      });
    }
  } else if (withdrawn && !tip.transferId) {
    patch.payoutStatus = "canceled";
  }
  if (won && tip.transferId && Number(tip.disputeReversedOre) > 0 && !tip.disputeRepayTransferId) {
    // VELIO won: the bank returned the money, so the helper gets back what was taken for the dispute.
    try {
      await assertAdult(db, tip.helperId);
      const helper = await db.collection("users").doc(tip.helperId).get();
      const destination = helper.data()?.stripeAccountId || "";
      if (destination) {
        const repay = await stripe.transfers.create(
          {
            amount: Number(tip.disputeReversedOre),
            currency: "sek",
            destination,
            transfer_group: "tip_" + jobId,
            metadata: { type: "tip", jobId, tipId, reason: "dispute_won", disputeId: dispute.id },
          },
          { idempotencyKey: "tip-dispute-won:" + dispute.id },
        );
        repayId = repay.id;
        patch.disputeRepayTransferId = repay.id;
        patch.payoutStatus = "paid";
      }
    } catch (error) {
      await upsertAlert(db, {
        key: "tip_dispute_repay_failed:" + jobId + ":" + tipId,
        type: "payout_failed",
        severity: "critical",
        title: "Dricks efter vunnen tvist kunde inte betalas ut",
        body: error.message || "okänt fel",
        jobId,
      });
    }
  }
  await upsertAlert(db, {
    key: "tip_dispute:" + jobId + ":" + tipId,
    type: lost ? "dispute_lost" : "dispute_opened",
    severity: "warning",
    title: won ? "Tvist om dricks vunnen" : lost ? "Tvist om dricks förlorad" : "Kunden har bestridit en dricks",
    body: dispute.reason || "Dricks bestriden",
    jobId,
  });
  await ref.set(patch, { merge: true });
  await setJobTip(db, jobId, tipId, { tipStatus: patch.status });
  return { handled: true, jobId, tipId, status: patch.status, reversalId, repayId };
}
