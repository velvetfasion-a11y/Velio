import assert from "node:assert/strict";
import { test } from "node:test";
import { handleChargeRefunded, handleDisputeEvent, shouldApplyPaymentUpdate, trustedSplit } from "../lib/stripe-events.js";
import { fakeDb, fakeStripe } from "./fakes.mjs";

const paidJob = (extra = {}) => ({
  ownerId: "cust", workerId: "w1", offerId: "o1", paymentIntentId: "pi_1",
  paymentStatus: "succeeded", amountOre: 55000, workOre: 50000, feeOre: 5000, ...extra,
});

function setup(job, stripeOpts) {
  const db = fakeDb({ jobs: { j1: job }, offers: { o1: { jobId: "j1", paymentStatus: "succeeded" } } });
  return { db, stripe: fakeStripe(stripeOpts) };
}

test("charge.refunded (full, before payout): job+offer refunded, payout cancelled, no reversal", async () => {
  const { db, stripe } = setup(paidJob());
  const out = await handleChargeRefunded(db, stripe, { id: "ch_1", payment_intent: "pi_1", amount: 55000, amount_refunded: 55000, refunded: true });
  assert.equal(out.handled, true);
  const job = db.raw("jobs", "j1");
  assert.equal(job.paymentStatus, "refunded");
  assert.equal(job.refundedOre, 55000);
  assert.equal(job.payoutStatus, "canceled");
  assert.equal(db.raw("offers", "o1").paymentStatus, "refunded");
  assert.equal(stripe.calls.reversals.length, 0);
});

test("charge.refunded (partial): partially_refunded, payout not cancelled", async () => {
  const { db, stripe } = setup(paidJob());
  await handleChargeRefunded(db, stripe, { id: "ch_1", payment_intent: "pi_1", amount: 55000, amount_refunded: 11000, refunded: false });
  const job = db.raw("jobs", "j1");
  assert.equal(job.paymentStatus, "partially_refunded");
  assert.equal(job.refundedOre, 11000);
  assert.equal(job.payoutStatus, undefined);
});

test("charge.refunded after payout (dashboard refund): reverses worker's pro-rata part once", async () => {
  const { db, stripe } = setup(paidJob({ transferId: "tr_1", payoutStatus: "paid" }), { transfers: { tr_1: { id: "tr_1", amount: 50000, amount_reversed: 0 } } });
  await handleChargeRefunded(db, stripe, { id: "ch_1", payment_intent: "pi_1", amount: 55000, amount_refunded: 55000, refunded: true });
  assert.equal(stripe.calls.reversals.length, 1);
  assert.equal(stripe.calls.reversals[0].params.amount, 50000);
  assert.equal(db.raw("jobs", "j1").payoutStatus, "reversed");
  // Redelivered webhook must not reverse twice.
  await handleChargeRefunded(db, stripe, { id: "ch_1", payment_intent: "pi_1", amount: 55000, amount_refunded: 55000, refunded: true });
  assert.equal(stripe.calls.reversals.length, 1);
});

test("charge.refunded after admin refund already reversed: no double reversal", async () => {
  const { db, stripe } = setup(paidJob({ transferId: "tr_1", payoutStatus: "paid" }), { transfers: { tr_1: { id: "tr_1", amount: 50000, amount_reversed: 10000 } } });
  await handleChargeRefunded(db, stripe, { id: "ch_1", payment_intent: "pi_1", amount: 55000, amount_refunded: 11000, refunded: false });
  assert.equal(stripe.calls.reversals.length, 0);
  assert.equal(db.raw("jobs", "j1").transferReversedOre, 10000);
});

test("charge.refunded for an unknown payment is ignored safely", async () => {
  const { db, stripe } = setup(paidJob());
  const out = await handleChargeRefunded(db, stripe, { id: "ch_x", payment_intent: "pi_other", amount_refunded: 100 });
  assert.equal(out.handled, false);
});

const disputeEvent = (type, status) => ({ type, data: { object: { id: "dp_1", payment_intent: "pi_1", status, reason: "fraudulent" } } });

test("dispute created: job disputed + critical alert", async () => {
  const { db, stripe } = setup(paidJob());
  await handleDisputeEvent(db, stripe, disputeEvent("charge.dispute.created", "needs_response"));
  const job = db.raw("jobs", "j1");
  assert.equal(job.paymentStatus, "disputed");
  assert.equal(job.disputeStatus, "needs_response");
  assert.equal(db.raw("alerts", "dispute_opened:j1").severity, "critical");
});

test("dispute closed lost with transfer sent: reverses remaining transfer amount", async () => {
  const { db, stripe } = setup(paidJob({ transferId: "tr_1", payoutStatus: "paid" }), { transfers: { tr_1: { id: "tr_1", amount: 50000, amount_reversed: 0 } } });
  const out = await handleDisputeEvent(db, stripe, disputeEvent("charge.dispute.closed", "lost"));
  assert.equal(stripe.calls.reversals.length, 1);
  assert.equal(stripe.calls.reversals[0].id, "tr_1");
  assert.equal(stripe.calls.reversals[0].params.amount, 50000);
  assert.equal(stripe.calls.reversals[0].opts.idempotencyKey, "dispute-lost:dp_1");
  const job = db.raw("jobs", "j1");
  assert.equal(job.paymentStatus, "dispute_lost");
  assert.equal(job.payoutStatus, "reversed");
  assert.equal(job.transferReversalId, out.reversalId);
  assert.ok(db.raw("alerts", "dispute_lost:j1"));
});

test("dispute closed lost, reversal fails: reversal_failed + critical alert, no throw", async () => {
  const { db, stripe } = setup(paidJob({ transferId: "tr_1", payoutStatus: "paid" }), { transfers: { tr_1: { id: "tr_1", amount: 50000 } }, failReversal: true });
  await handleDisputeEvent(db, stripe, disputeEvent("charge.dispute.closed", "lost"));
  assert.equal(db.raw("jobs", "j1").payoutStatus, "reversal_failed");
  const alert = db.raw("alerts", "dispute_reversal_failed:j1");
  assert.equal(alert.severity, "critical");
  assert.match(alert.body, /insufficient funds/);
});

test("dispute closed lost before payout: payout cancelled, nothing reversed", async () => {
  const { db, stripe } = setup(paidJob({ payoutStatus: "scheduled" }));
  await handleDisputeEvent(db, stripe, disputeEvent("charge.dispute.closed", "lost"));
  assert.equal(db.raw("jobs", "j1").payoutStatus, "canceled");
  assert.equal(stripe.calls.reversals.length, 0);
});

test("dispute closed won: payment back to succeeded, no reversal", async () => {
  const { db, stripe } = setup(paidJob({ transferId: "tr_1", payoutStatus: "paid" }), { transfers: { tr_1: { id: "tr_1", amount: 50000 } } });
  await handleDisputeEvent(db, stripe, disputeEvent("charge.dispute.closed", "won"));
  assert.equal(db.raw("jobs", "j1").paymentStatus, "succeeded");
  assert.equal(db.raw("jobs", "j1").payoutStatus, "paid");
  assert.equal(stripe.calls.reversals.length, 0);
});

test("dispute closed won before payout: an on-hold job is scheduled again", async () => {
  const { db, stripe } = setup(paidJob({ payoutStatus: "on_hold", disputeId: "dp_1", disputeStatus: "under_review" }));
  await handleDisputeEvent(db, stripe, disputeEvent("charge.dispute.closed", "won"));
  assert.equal(db.raw("jobs", "j1").paymentStatus, "succeeded");
  assert.equal(db.raw("jobs", "j1").payoutStatus, "scheduled");
});

test("payment updates ignore a stale failure and a bad fee split", () => {
  const settled = { paymentIntentId: "pi_new", paymentStatus: "succeeded" };
  assert.equal(shouldApplyPaymentUpdate(settled, "pi_old", "failed"), false);
  assert.equal(shouldApplyPaymentUpdate(settled, "pi_new", "failed"), false);
  assert.equal(shouldApplyPaymentUpdate({ paymentIntentId: "pi_old", paymentStatus: "failed" }, "pi_new", "succeeded"), true);
  const split = trustedSplit({ amount_received: 55000, metadata: { feeModel: "extra", workOre: "50000", feeOre: "5000" } });
  assert.equal(split.workOre, 50000);
  assert.equal(split.feeOre, 5000);
  assert.equal(trustedSplit({ amount_received: 55000, metadata: { feeModel: "extra", workOre: "40000", feeOre: "5000" } }).workOre, null);
});
