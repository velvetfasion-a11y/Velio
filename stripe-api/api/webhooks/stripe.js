import { buffer } from "node:stream/consumers";
import { FieldValue } from "firebase-admin/firestore";
import { upsertAlert } from "../../lib/alerts.js";
import { adminDb } from "../../lib/firebase.js";
import { connectStatusFromAccount } from "../../lib/connect-account.js";
import { syncPayoutReady } from "../../lib/payout-ready.js";
import { handleChargeRefunded, handleDisputeEvent, shouldApplyPaymentUpdate, trustedSplit } from "../../lib/stripe-events.js";
import { applyStripeIdentityEvent } from "../../lib/stripe-identity.js";
import { applyExtraChargeIntent, findExtraByIntent, handleExtraChargeRefunded, handleExtraDispute, isExtraIntent } from "../../lib/extra-charges.js";
import { applyTipIntent, findTipByIntent, handleTipDispute, handleTipRefunded, isTipIntent } from "../../lib/tips.js";
import { stripeClient, stripeIsLive, webhookSecrets } from "../../lib/stripe.js";
import { notifyJobPaid, safePush } from "../../lib/push.js";
import { safeRefresh, writeBookingParties } from "../../lib/public-identity.js";
import { schedulePayoutOnPayment } from "../../lib/payouts.js";

export const config = { api: { bodyParser: false } };

async function rawBody(req) {
  // Read the stream before anything touches req.body, so the signature is
  // checked against the exact bytes Stripe sent.
  if (req.readable !== false && !req.readableEnded) {
    const raw = Buffer.from(await buffer(req));
    if (raw.length) return raw;
  }
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === "string") return Buffer.from(req.body);
  return Buffer.alloc(0);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const stripe = stripeClient();
  const signature = req.headers["stripe-signature"];
  let event;
  const body = await rawBody(req);
  // Platform events and connected-account (Connect) events use two endpoints
  // with separate signing secrets.
  const secrets = webhookSecrets();
  let lastError;
  for (const secret of secrets) {
    try {
      event = stripe.webhooks.constructEvent(body, signature, secret);
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!event) {
    console.error("stripe webhook signature verification failed", safeWebhookDetail(lastError));
    return res.status(400).json({ error: lastError?.message || "Invalid signature" });
  }
  // A test-mode event must not write live payment state, and the reverse.
  if (Boolean(event.livemode) !== stripeIsLive()) {
    return res.status(200).json({ received: true, ignored: "livemode" });
  }
  const db = adminDb();
  try {
    const intentEvent = event.type === "payment_intent.succeeded" || event.type === "payment_intent.payment_failed";
    const tipIntentEvent = intentEvent && (isTipIntent(event.data.object) || event.data.object?.metadata?.type === "tip");
    if (tipIntentEvent && isTipIntent(event.data.object)) {
      // Dricks: its own PaymentIntent, paid straight on to the helper, never on the job's payment fields.
      await applyTipIntent(db, stripe, event.data.object, event.type === "payment_intent.succeeded" ? "succeeded" : "failed");
    }
    const extraIntentEvent = intentEvent && !tipIntentEvent && isExtraIntent(event.data.object);
    if (extraIntentEvent) {
      // Tilläggsbelopp: its own PaymentIntent, recorded on the extra, never on the job's payment fields.
      await applyExtraChargeIntent(db, stripe, event.data.object, event.type === "payment_intent.succeeded" ? "succeeded" : "failed");
    }
    if (!extraIntentEvent && !tipIntentEvent && intentEvent) {
      const intent = event.data.object;
      const status = event.type === "payment_intent.succeeded" ? "succeeded" : "failed";
      const jobId = intent.metadata?.jobId;
      const offerId = intent.metadata?.offerId;
      const jobSnap = jobId ? await db.collection("jobs").doc(jobId).get() : null;
      const current = jobSnap?.exists ? jobSnap.data() : null;
      const apply = !jobId || shouldApplyPaymentUpdate(current || {}, intent.id, status);
      if (apply) {
        const patch = {
          paymentIntentId: intent.id,
          paymentStatus: status,
          updatedAt: FieldValue.serverTimestamp(),
        };
        if (status === "succeeded") {
          patch.paidAt = FieldValue.serverTimestamp();
          const split = trustedSplit(intent);
          patch.amountOre = split.totalOre;
          // Only trust the explicit split from create-payment-intent. Without a matching
          // split we keep the job's stored workOre; payouts refuse rather than guess.
          if (split.workOre != null) {
            patch.workOre = split.workOre;
            patch.feeOre = split.feeOre;
          }
          patch.currency = "sek";
        }
        if (status === "failed" && jobId) {
          await upsertAlert(db, {
            key: `payment_failed:${jobId}`,
            type: "payment_failed",
            severity: "critical",
            title: "Betalning misslyckades",
            body: intent.last_payment_error?.message || "Betalningen gick inte igenom",
            jobId,
            userId: intent.metadata.customerId || "",
            paymentIntentId: intent.id,
          });
        }
        if (jobId) {
          const jobPatch = { ...patch };
          if (offerId) jobPatch.offerId = offerId;
          if (intent.metadata?.workerId) jobPatch.workerId = intent.metadata.workerId;
          if (status === "succeeded") {
            // Paying IS the approval: complete immediately (unlocking mutual ratings for both sides)
            // and schedule payout release for 30 minutes after payment receipt.
            await schedulePayoutOnPayment(db, jobId, { current, jobPatch });
            // Paid: now the two sides may see each other's full name (jobs/{id}/private/parties, rules: owner + booked worker).
            const customerId = intent.metadata?.customerId || current?.ownerId || "";
            const workerId = intent.metadata?.workerId || current?.workerId || "";
            await safePush(() => writeBookingParties(db, { jobId, customerId, workerId }));
            await safePush(() => notifyJobPaid(db, jobId));
            await safeRefresh(db, customerId);
            await safeRefresh(db, workerId);
          } else {
            await db.collection("jobs").doc(jobId).set(jobPatch, { merge: true });
          }
        }
        if (offerId) {
          const offerPatch = { ...patch };
          if (status === "succeeded") offerPatch.status = "accepted";
          await db.collection("offers").doc(offerId).set(offerPatch, { merge: true });
        }
        if (status === "succeeded") {
          const { createInvoiceForIntent } = await import("../../lib/invoice.js");
          await createInvoiceForIntent(db, stripe, intent);
        }
      }
    }
    if (event.type === "account.updated") {
      const account = event.data.object;
      const uid = account.metadata?.velioUid;
      if (uid) {
        const userRef = db.collection("users").doc(uid);
        const existing = await userRef.get();
        const currentAccount = existing.data()?.stripeAccountId;
        // An update for an abandoned Connect account must not replace the one the worker finished.
        if (!currentAccount || currentAccount === account.id) {
        const status = connectStatusFromAccount(account);
        const state = status.stripeAccountState;
        const due = status.stripeRequirements;
        await userRef.set(
          { stripeAccountId: account.id, ...status, updatedAt: FieldValue.serverTimestamp() },
          { merge: true },
        );
        await syncPayoutReady(db, uid, { ...(existing.data() || {}), stripeAccountId: account.id, ...status });
        if (state === "restricted" || state === "rejected") {
          await upsertAlert(db, {
            key: `connect_requirements:${uid}`,
            type: "connect_requirements",
            severity: state === "rejected" ? "critical" : "warning",
            title: "Kontot behöver åtgärdas",
            body: due.slice(0, 3).join(", ") || state,
            userId: uid,
          });
        }
        }
      }
    }
    const tipDisputeOnly = event.type === "charge.dispute.funds_withdrawn" || event.type === "charge.dispute.funds_reinstated";
    if (event.type === "charge.dispute.created" || event.type === "charge.dispute.updated" || event.type === "charge.dispute.closed" || tipDisputeOnly) {
      const disputed = event.data.object;
      const disputedIntent = typeof disputed.payment_intent === "string" ? disputed.payment_intent : disputed.payment_intent?.id;
      const tipFound = await findTipByIntent(db, disputedIntent);
      if (tipFound) await handleTipDispute(db, stripe, event, tipFound);
      else if (!tipDisputeOnly) {
        const extraFound = await findExtraByIntent(db, disputedIntent);
        if (extraFound) await handleExtraDispute(db, stripe, event, extraFound);
        else await handleDisputeEvent(db, stripe, event);
      }
    }
    if (event.type === "charge.refunded") {
      const refunded = event.data.object;
      const refundedIntent = typeof refunded.payment_intent === "string" ? refunded.payment_intent : refunded.payment_intent?.id;
      const tipFound = await findTipByIntent(db, refundedIntent);
      if (tipFound) await handleTipRefunded(db, stripe, refunded, tipFound);
      else if (refunded.metadata?.type !== "tip") {
        const extraFound = await findExtraByIntent(db, refundedIntent);
        if (extraFound) await handleExtraChargeRefunded(db, stripe, refunded, extraFound);
        else await handleChargeRefunded(db, stripe, refunded);
      }
    }
    if (event.type === "transfer.created" || event.type === "transfer.updated" || event.type === "transfer.reversed") {
      const transfer = event.data.object;
      // transfer_group is also set on the PaymentIntent, so it is not a payout id.
      const tipTransfer = transfer.metadata?.type === "tip";
      // Tip transfers are recorded by lib/tips.js and must never touch the job's own payout fields.
      const jobId = tipTransfer ? "" : transfer.metadata?.jobId;
      const extraTransferId = transfer.metadata?.extraId;
      if (jobId && extraTransferId) {
        // A Tilläggsbelopp transfer: update the extra, never the job's own transferId.
        await db.collection("jobs").doc(jobId).collection("extraCharges").doc(extraTransferId).set(
          { transferId: transfer.id, payoutStatus: transfer.reversed ? "reversed" : "paid" },
          { merge: true },
        );
      }
      if (jobId && !extraTransferId) {
        const jobSnap = await db.collection("jobs").doc(jobId).get();
        const job = jobSnap.exists ? jobSnap.data() : {};
        const frozen = ["reversed", "canceled", "reversal_failed"].includes(job.payoutStatus)
          || job.paymentStatus === "refunded"
          || job.paymentStatus === "dispute_lost";
        const markPaid = !transfer.reversed && !frozen;
        await db.collection("jobs").doc(jobId).set(
          {
            transferId: transfer.id,
            ...(markPaid ? { payoutStatus: "paid" } : transfer.reversed ? { payoutStatus: "reversed" } : {}),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        await db.collection("payouts").doc(transfer.id).set(
          {
            ownerId: transfer.metadata?.workerId || "",
            jobId,
            transferId: transfer.id,
            amount: transfer.amount || 0,
            status: transfer.reversed ? "reversed" : markPaid ? "paid" : job.payoutStatus || "paid",
            createdAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        if (transfer.reversed) {
          await upsertAlert(db, {
            key: `payout_failed:${jobId}`,
            type: "payout_failed",
            severity: "critical",
            title: "Utbetalning misslyckades",
            body: "Överföringen återfördes",
            jobId,
            userId: transfer.metadata?.workerId || "",
          });
        }
      }
    }
    if (String(event.type || "").startsWith("identity.verification_session.")) {
      await applyStripeIdentityEvent(db, event, { live: stripeIsLive(), stripe });
    }
    return res.status(200).json({ received: true });
  } catch (error) {
    console.error("stripe webhook handler failed", safeWebhookDetail(error));
    return res.status(500).json({ error: error.message || "Webhook failed" });
  }
}

/** Log a short failure reason. Never include secrets, signatures, or document data. */
function safeWebhookDetail(error) {
  const message = String(error?.message || "unknown").replace(/\s+/g, " ").slice(0, 240);
  if (/sk_(live|test)_|whsec_|rk_(live|test)_|client_secret|id_number/i.test(message)) return "redacted";
  return message;
}
