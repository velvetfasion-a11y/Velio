/**
 * VELIO Saldo at checkout. Off unless SALDO_PAY_ENABLED=true.
 * Stripe supports Account Debits for Swedish Connect accounts when the platform bears losses,
 * but documents them for fees, refunds and adjustments. Enable only after Stripe confirms
 * that VELIO may use them for payments between users.
 */
import { randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { breakdownFromSek } from "./money.js";
import { requireVerifiedIdentity } from "./public-identity.js";
import { assertHelperMayTakeJob } from "./adult-only.js";
import { WORKER_NOT_PAYABLE, workerNotPayableReason } from "./connect-gate.js";
import { schedulePayoutOnPayment } from "./payouts.js";

const PENDING = "Betalningen med Saldo behandlas. Försök igen om en stund eller kontakta VELIO om den dröjer.";
const CANCELABLE = new Set(["requires_payment_method", "requires_confirmation", "requires_action", "requires_capture"]);
const merge = { merge: true };

export const saldoPayEnabled = (env = process.env) => ["true", "1"].includes(String(env.SALDO_PAY_ENABLED || "").toLowerCase());

function fail(status, message, code = "saldo_error") {
  throw Object.assign(new Error(message), { status, code });
}

function availableSek(balance) {
  return (balance?.available || []).filter((b) => String(b.currency).toLowerCase() === "sek")
    .reduce((sum, b) => sum + Number(b.amount || 0), 0);
}

export function isSaldoPayment(id) {
  return typeof id === "string" && /^(py_|ch_)/.test(id);
}

async function loadOffer(db, uid, offerId) {
  if (!offerId) fail(400, "offerId saknas");
  const os = await db.collection("offers").doc(String(offerId)).get();
  if (!os.exists) fail(404, "Offerten finns inte");
  const offer = os.data();
  if (offer.jobOwnerId !== uid) fail(403, "Bara kunden kan betala offerten");
  return { offer, offerRef: db.collection("offers").doc(String(offerId)) };
}

async function payerAccount(db, stripe, uid) {
  const u = await db.collection("users").doc(uid).get();
  const accountId = String(u.data()?.stripeAccountId || "");
  if (!accountId) return null;
  const account = await stripe.accounts.retrieve(accountId);
  if (!account || account.deleted) return null;
  const losses = account.controller?.losses?.payments;
  const legacy = ["express", "custom"].includes(account.type);
  if (losses ? losses !== "application" : !legacy) return null;
  if (String(account.country || "").toUpperCase() !== "SE" || String(account.default_currency || "").toLowerCase() !== "sek") return null;
  return accountId;
}

export async function saldoQuote({ db, stripe, uid, offerId, enabled = saldoPayEnabled() }) {
  const { offer } = await loadOffer(db, uid, offerId);
  const prev = await db.collection("saldoPayments").doc(offer.jobId).get();
  const pending = prev.exists && prev.data().uid === uid && !["failed", "succeeded"].includes(prev.data().status);
  if (!enabled && !pending) return { enabled: false, available: false };
  try {
    const accountId = await payerAccount(db, stripe, uid);
    if (!accountId) return { enabled, available: false };
    const { totalOre } = breakdownFromSek(offer.amount);
    const availableOre = availableSek(await stripe.balance.retrieve({ stripeAccount: accountId }));
    return {
      enabled,
      available: (enabled && totalOre >= 300 && availableOre >= totalOre) || pending,
      pending,
      availableOre,
      totalOre: pending ? prev.data().totalOre : totalOre,
    };
  } catch {
    return { enabled, available: false };
  }
}

/** Serialize payments and withdrawals from the same Saldo. */
export async function acquireWalletLock(db, uid, token, kind = "withdrawal") {
  const ref = db.collection("walletLocks").doc(uid);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists && snap.data().token && snap.data().token !== token) {
      fail(409, "En annan betalning eller ett uttag från ditt Saldo pågår. Försök igen.", "saldo_busy");
    }
    tx.set(ref, { token, kind, updatedAt: Date.now() }, merge);
  });
}

export async function releaseWalletLock(db, uid, token) {
  const ref = db.collection("walletLocks").doc(uid);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists && snap.data().token === token) tx.set(ref, { token: "", kind: "", updatedAt: Date.now() }, merge);
  });
}

function definitive(error) {
  const status = Number(error?.statusCode || error?.raw?.statusCode || 0);
  return status >= 400 && status < 500 && status !== 409 && status !== 429 && error?.type !== "StripeIdempotencyError";
}

export async function payWithSaldo({ db, stripe, uid, offerId, consent = false, expectedOre, enabled = saldoPayEnabled(), sideEffects = true }) {
  const { offer, offerRef } = await loadOffer(db, uid, offerId);
  const jobId = offer.jobId;
  const jobRef = db.collection("jobs").doc(jobId);
  const payRef = db.collection("saldoPayments").doc(jobId);
  const lockRef = db.collection("walletLocks").doc(uid);

  const previous = await payRef.get();
  const old = previous.exists ? previous.data() : null;
  if (old?.status === "succeeded") {
    if (old.offerId !== offerId || old.uid !== uid) fail(409, "Uppdraget är redan betalt eller behandlas", "already_paid");
    return { paid: true, paymentIntentId: old.chargeId, amount: old.totalOre, currency: "sek", duplicate: true };
  }
  const resumable = old && old.status !== "failed";
  if (!enabled && !resumable) fail(409, "Betalning med Saldo är inte tillgänglig just nu.", "saldo_disabled");
  if (consent !== true) fail(400, "Godkänn att beloppet dras från ditt Saldo.");

  let accountId;
  let amounts;
  if (resumable) {
    if (old.uid !== uid || old.offerId !== offerId) fail(409, "Uppdraget är redan betalt eller behandlas", "already_paid");
    accountId = old.accountId;
    amounts = { totalOre: old.totalOre, feeOre: old.feeOre, workOre: old.workOre };
  } else {
    await requireVerifiedIdentity(db, uid);
    if (offer.status !== "pending" && offer.status !== "accepted") fail(409, "Offerten kan inte betalas");
    if (!offer.ownerId || offer.ownerId === uid) fail(409, "Du kan inte betala en offert på ditt eget uppdrag.");
    const workerSnap = await db.collection("users").doc(offer.ownerId).get();
    const worker = workerSnap.exists ? workerSnap.data() : null;
    await assertHelperMayTakeJob({ db, workerUser: worker, workerId: offer.ownerId });
    if (workerNotPayableReason(worker)) fail(409, WORKER_NOT_PAYABLE.error, WORKER_NOT_PAYABLE.code);
    amounts = breakdownFromSek(offer.amount);
    if (!Number.isInteger(amounts.totalOre) || amounts.totalOre < 300) fail(400, "Beloppet är för lågt");
    if (expectedOre != null && Number(expectedOre) !== amounts.totalOre) fail(409, "Beloppet har ändrats. Öppna betalningen igen.");
    accountId = await payerAccount(db, stripe, uid);
    if (!accountId) fail(409, "Ditt Saldo kan inte användas för den här betalningen. Välj ett annat betalsätt.");
    if (worker.stripeAccountId === accountId) fail(409, "Du kan inte betala till ditt eget konto.");
    const balance = await stripe.balance.retrieve({ stripeAccount: accountId });
    if (availableSek(balance) < amounts.totalOre) fail(409, "Ditt uttagbara Saldo räcker inte. Välj ett annat betalsätt.", "saldo_insufficient");
  }

  const execution = randomUUID();
  const record = await db.runTransaction(async (tx) => {
    const [js, ps, ls, os] = await Promise.all([tx.get(jobRef), tx.get(payRef), tx.get(lockRef), tx.get(offerRef)]);
    const job = js.exists ? js.data() : null;
    const current = ps.exists ? ps.data() : null;
    if (!job) fail(404, "Uppdraget finns inte");
    if (current?.status === "succeeded") {
      if (current.offerId === offerId && current.uid === uid) return current;
      fail(409, "Uppdraget är redan betalt eller behandlas", "already_paid");
    }
    if (current && current.status !== "failed") {
      if (current.uid !== uid || current.offerId !== offerId) fail(409, "Uppdraget är redan betalt eller behandlas", "already_paid");
      if (Number(current.busyUntil || 0) > Date.now()) fail(409, "Betalningen med Saldo behandlas redan.", "saldo_busy");
      if (ls.exists && ls.data().token && ls.data().token !== current.attempt) fail(409, PENDING, "saldo_busy");
      const next = { ...current, busyUntil: Date.now() + 120000, execution };
      tx.set(payRef, next, merge);
      tx.set(lockRef, { token: current.attempt, kind: "saldo", updatedAt: Date.now() }, merge);
      return next;
    }
    if (resumable) fail(409, "Betalningen har ändrats. Försök igen.");
    if (job.ownerId !== uid) fail(403, "Bara kunden kan betala offerten");
    if (job.status !== "open" || (job.workerId && job.workerId !== offer.ownerId) || (job.assignedWorkerId && job.assignedWorkerId !== offer.ownerId)) {
      fail(409, "Uppdraget kan inte betalas", "job_taken");
    }
    if (["processing", "succeeded", "partially_refunded", "refunded", "disputed", "dispute_lost"].includes(job.paymentStatus)) {
      fail(409, "Uppdraget är redan betalt eller behandlas", "already_paid");
    }
    const currentOffer = os.data();
    if (!currentOffer || !["pending", "accepted"].includes(currentOffer.status) || breakdownFromSek(currentOffer.amount).totalOre !== amounts.totalOre) {
      fail(409, "Offerten har ändrats. Öppna betalningen igen.");
    }
    if (ls.exists && ls.data().token) fail(409, "En annan betalning eller ett uttag från ditt Saldo pågår. Försök igen.", "saldo_busy");
    const next = {
      attempt: randomUUID(), previousWorkerId: job.workerId || "", jobId, offerId, uid, workerId: offer.ownerId, accountId,
      ...amounts, status: "reserved", createdAt: Date.now(), consentAt: Date.now(),
      busyUntil: Date.now() + 120000, execution,
    };
    tx.set(payRef, next);
    tx.set(lockRef, { token: next.attempt, kind: "saldo", updatedAt: Date.now() }, merge);
    tx.set(jobRef, {
      paymentStatus: "processing", paymentMethod: "saldo", workerId: offer.ownerId, offerId,
      updatedAt: FieldValue.serverTimestamp(),
    }, merge);
    return next;
  });
  if (record.status === "succeeded") {
    return { paid: true, paymentIntentId: record.chargeId, amount: record.totalOre, currency: "sek", duplicate: true };
  }

  const abort = async (message, status = 409, code = "saldo_failed", cardPaid = false) => {
    await db.runTransaction(async (tx) => {
      const [js, ls] = await Promise.all([tx.get(jobRef), tx.get(lockRef)]);
      tx.set(payRef, { status: "failed", busyUntil: 0, execution: "", updatedAt: Date.now() }, merge);
      if (ls.exists && ls.data().token === record.attempt) tx.set(lockRef, { token: "", kind: "", updatedAt: Date.now() }, merge);
      if (js.exists && !["succeeded", "refunded", "partially_refunded"].includes(js.data().paymentStatus)) {
        tx.set(jobRef, {
          paymentStatus: cardPaid ? "processing" : "canceled",
          paymentMethod: "",
            ...(cardPaid ? {} : { workerId: record.previousWorkerId || "" }),
          updatedAt: FieldValue.serverTimestamp(),
        }, merge);
      }
    });
    fail(status, message, code);
  };

  let chargeId = record.chargeId || "";
  let debitStarted = Boolean(record.debitStarted);
  try {
    if (!chargeId && !debitStarted) {
      // Cancel any open card payment first so the same mission cannot be paid twice.
      const [js, allOffers] = await Promise.all([
        jobRef.get(),
        db.collection("offers").where("jobId", "==", jobId).get(),
      ]);
      const ids = new Set([js.data()?.paymentIntentId, offer.paymentIntentId, ...allOffers.docs.map((d) => d.data().paymentIntentId)]
        .filter((id) => typeof id === "string" && id.startsWith("pi_")));
      for (const id of ids) {
        let intent = await stripe.paymentIntents.retrieve(id);
        if (intent.status === "succeeded" || intent.status === "processing") {
          const done = intent.status === "succeeded";
          await abort(done ? "Uppdraget är redan betalt" : "En annan betalning behandlas redan", 409, "already_paid", true);
        }
        if (CANCELABLE.has(intent.status)) intent = await stripe.paymentIntents.cancel(id, { cancellation_reason: "abandoned" });
        if (intent.status !== "canceled") fail(409, "En annan betalning behandlas redan");
      }

      const balance = await stripe.balance.retrieve({ stripeAccount: record.accountId });
      if (availableSek(balance) < record.totalOre) {
        await abort("Ditt uttagbara Saldo räcker inte. Välj ett annat betalsätt.", 409, "saldo_insufficient");
      }
      await payRef.set({ status: "debiting", debitStarted: true, debitStartedAt: Date.now() }, merge);
      debitStarted = true;
    }

    if (!chargeId) {
      if (record.debitStartedAt && Date.now() - record.debitStartedAt > 20 * 60 * 60 * 1000) fail(409, PENDING, "saldo_pending");
      let debit;
      try {
        debit = await stripe.charges.create({
          amount: record.totalOre,
          currency: "sek",
          source: record.accountId,
          description: "VELIO betalning med Saldo",
          metadata: {
            type: "saldo", jobId, offerId, workerId: record.workerId, customerId: uid,
            feeModel: "extra", workOre: String(record.workOre), feeOre: String(record.feeOre),
          },
        }, { idempotencyKey: "saldo:" + jobId + ":" + record.attempt });
      } catch (error) {
        if (definitive(error) && !resumable) {
          await abort("Betalningen med Saldo gick inte igenom. Välj ett annat betalsätt eller försök igen.", 409, "saldo_declined");
        }
        throw error;
      }
      if (debit?.status === "failed") {
        await abort("Betalningen med Saldo gick inte igenom. Välj ett annat betalsätt eller försök igen.", 409, "saldo_declined");
      }
      if (!debit?.id || (debit.status && debit.status !== "succeeded")) {
        // Keep the Stripe object id so a retry can read it instead of charging again.
        if (debit?.id) await payRef.set({ chargeId: debit.id }, merge);
        fail(409, PENDING, "saldo_pending");
      }
      chargeId = debit.id;
      await payRef.set({ chargeId, status: "debited" }, merge);
    } else {
      const debit = await stripe.charges.retrieve(chargeId);
      if (debit.status === "failed") await abort("Betalningen med Saldo gick inte igenom.", 409, "saldo_declined");
      if (debit.status !== "succeeded") fail(409, PENDING, "saldo_pending");
    }

    const currentJob = (await jobRef.get()).data();
    const paid = {
      paymentIntentId: chargeId,
      paymentStatus: "succeeded",
      amountOre: record.totalOre,
      workOre: record.workOre,
      feeOre: record.feeOre,
      currency: "sek",
      refundedOre: 0,
      paidAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (currentJob.paymentStatus === "succeeded" && currentJob.paymentIntentId === chargeId) {
      // A previous attempt recorded the job; finish the remaining bookkeeping.
    } else {
      await schedulePayoutOnPayment(db, jobId, {
        current: currentJob,
        jobPatch: { ...paid, paymentMethod: "saldo", offerId, workerId: record.workerId },
      });
    }
    await offerRef.set({ ...paid, status: "accepted" }, merge);
    await db.runTransaction(async (tx) => {
      const ls = await tx.get(lockRef);
      tx.set(payRef, { status: "succeeded", chargeId, busyUntil: 0, execution: "", updatedAt: Date.now() }, merge);
      if (ls.exists && ls.data().token === record.attempt) tx.set(lockRef, { token: "", kind: "", updatedAt: Date.now() }, merge);
    });
  } catch (error) {
    const state = (await payRef.get()).data();
    if (state?.status === "failed") throw error;
    if (!debitStarted && state?.attempt === record.attempt) {
      // Nothing was debited. Don't reopen the mission if the card payment completed meanwhile.
      let cardPaid = false;
      try {
        const js = (await jobRef.get()).data();
        if (js?.paymentIntentId?.startsWith("pi_")) {
          const intent = await stripe.paymentIntents.retrieve(js.paymentIntentId);
          cardPaid = ["succeeded", "processing"].includes(intent.status);
        }
      } catch {
        // Leave the reservation for a safe retry if Stripe cannot be reached.
        await payRef.set({ busyUntil: 0, execution: "" }, merge);
        fail(409, PENDING, "saldo_pending");
      }
      await abort(error.status && error.status < 500 ? error.message : "Betalningen med Saldo kunde inte startas. Försök igen.", 409, "saldo_failed", cardPaid);
    }
    await payRef.set({ busyUntil: 0, execution: "" }, merge).catch(() => undefined);
    console.warn("[saldo-pay]", jobId, String(error?.message || error).slice(0, 200));
    fail(409, PENDING, "saldo_pending");
  }

  if (sideEffects) {
    const intent = saldoIntent({ ...record, chargeId });
    try {
      const { safeRefresh, writeBookingParties } = await import("./public-identity.js");
      const { notifyJobPaid, safePush } = await import("./push.js");
      const { createInvoiceForIntent } = await import("./invoice.js");
      await safePush(() => writeBookingParties(db, { jobId, customerId: uid, workerId: record.workerId }));
      await safePush(() => notifyJobPaid(db, jobId));
      await safeRefresh(db, uid);
      await safeRefresh(db, record.workerId);
      await createInvoiceForIntent(db, stripe, intent);
    } catch (error) {
      console.warn("[saldo-pay] follow-up", jobId, String(error?.message || error).slice(0, 200));
    }
  }
  return { paid: true, paymentIntentId: chargeId, amount: record.totalOre, currency: "sek" };
}

export function saldoIntent(record) {
  return {
    id: record.chargeId,
    status: "succeeded",
    amount: record.totalOre,
    amount_received: record.totalOre,
    currency: "sek",
    latest_charge: record.chargeId,
    created: Math.floor((record.createdAt || Date.now()) / 1000),
    metadata: {
      type: "saldo", jobId: record.jobId, offerId: record.offerId, workerId: record.workerId,
      customerId: record.uid, feeModel: "extra", workOre: String(record.workOre), feeOre: String(record.feeOre),
    },
  };
}
