import assert from "node:assert/strict";
import { test } from "node:test";
import { markWorkerCompleted } from "../lib/completion.js";
import { AUTO_RELEASE_MS, isAutoReleaseDue, payoutBlockedReason, releaseDuePayouts, transferJob } from "../lib/payouts.js";
import { fakeDb, fakeStripe } from "./fakes.mjs";

const NOW = Date.UTC(2026, 11, 11, 12);
const ts = (ms) => ({ toMillis: () => ms });
const intents = { pi_1: { id: "pi_1", status: "succeeded", amount: 55000, amount_received: 55000, latest_charge: "ch_1" } };
const users = { w1: { stripeAccountId: "acct_w1" } };
const base = (extra = {}) => ({
  ownerId: "cust", workerId: "w1", offerId: "o1", paymentIntentId: "pi_1", paymentStatus: "succeeded",
  amountOre: 55000, workOre: 50000, status: "assigned", ...extra,
});

test("worker can mark a paid job done; customer/stranger cannot use the worker path", async () => {
  const db = fakeDb({ jobs: { j1: base() } });
  const out = await markWorkerCompleted(db, "w1", "j1");
  assert.equal(out.status, "worker_completed");
  const job = db.raw("jobs", "j1");
  assert.equal(job.status, "worker_completed");
  assert.ok(job.workerCompletedAt, "workerCompletedAt recorded");
  assert.equal(job.payoutStatus, "awaiting_customer");
  await assert.rejects(markWorkerCompleted(db, "stranger", "j1"), { status: 403 });
});

test("worker cannot mark an unpaid job done", async () => {
  const db = fakeDb({ jobs: { j1: base({ paymentStatus: "requires_payment" }) } });
  await assert.rejects(markWorkerCompleted(db, "w1", "j1"), { status: 409 });
});

test("auto-release only after 48h and with no open dispute/refund", () => {
  const done = (ms, extra) => base({ status: "worker_completed", workerCompletedAt: ts(NOW - ms), ...extra });
  assert.equal(isAutoReleaseDue(done(AUTO_RELEASE_MS + 1), NOW), true);
  assert.equal(isAutoReleaseDue(done(AUTO_RELEASE_MS - 60_000), NOW), false);
  assert.equal(isAutoReleaseDue(done(AUTO_RELEASE_MS + 1, { disputeId: "dp", disputeStatus: "needs_response" }), NOW), false);
  assert.equal(isAutoReleaseDue(done(AUTO_RELEASE_MS + 1, { paymentStatus: "refunded" }), NOW), false);
  assert.equal(isAutoReleaseDue(done(AUTO_RELEASE_MS + 1, { paymentStatus: "partially_refunded", refundedOre: 1000 }), NOW), true);
  assert.equal(isAutoReleaseDue(done(AUTO_RELEASE_MS + 1, { transferId: "tr" }), NOW), false);
});

test("cron auto-releases a 48h-old worker_completed job with exactly workOre", async () => {
  const db = fakeDb({
    users,
    jobs: {
      due: base({ status: "worker_completed", workerCompletedAt: ts(NOW - AUTO_RELEASE_MS - 1000) }),
      fresh: base({ status: "worker_completed", workerCompletedAt: ts(NOW - 3600_000) }),
      disputed: base({ status: "worker_completed", workerCompletedAt: ts(NOW - AUTO_RELEASE_MS - 1000), disputeId: "dp", disputeStatus: "under_review" }),
    },
  });
  const stripe = fakeStripe({ intents });
  const results = await releaseDuePayouts(NOW, { db, stripe });
  assert.equal(results.length, 1);
  assert.equal(results[0].jobId, "due");
  assert.equal(results[0].autoReleased, true);
  assert.equal(stripe.calls.transfers.length, 1);
  assert.equal(stripe.calls.transfers[0].params.amount, 50000);
  assert.equal(stripe.calls.transfers[0].params.destination, "acct_w1");
  assert.equal(stripe.calls.transfers[0].opts.idempotencyKey, "payout:due");
  assert.equal(db.raw("jobs", "due").status, "completed");
  assert.equal(db.raw("jobs", "due").payoutStatus, "paid");
  assert.equal(db.raw("jobs", "fresh").status, "worker_completed");
});

test("transfer without workOre fails safely with an alert instead of paying a percentage", async () => {
  const db = fakeDb({ users, jobs: { j1: base({ workOre: undefined }) } });
  const stripe = fakeStripe({ intents });
  const out = await transferJob(stripe, db, "j1", db.raw("jobs", "j1"));
  assert.equal(out.payoutStatus, "failed");
  assert.equal(out.reason, "missing_work_amount");
  assert.equal(stripe.calls.transfers.length, 0);
  assert.equal(db.raw("alerts", "payout_failed:j1").severity, "critical");
});

test("transfer is held while a dispute is open", async () => {
  const db = fakeDb({ users, jobs: { j1: base({ disputeId: "dp", disputeStatus: "needs_response" }) } });
  const stripe = fakeStripe({ intents });
  const out = await transferJob(stripe, db, "j1", db.raw("jobs", "j1"));
  assert.equal(out.payoutStatus, "on_hold");
  assert.equal(stripe.calls.transfers.length, 0);
});

test("partial refund before payout reduces the transfer pro rata", async () => {
  const db = fakeDb({ users, jobs: { j1: base({ refundedOre: 11000, paymentStatus: "succeeded" }) } });
  const stripe = fakeStripe({ intents });
  const out = await transferJob(stripe, db, "j1", db.raw("jobs", "j1"));
  assert.equal(out.amount, 40000);
});

test("a second payout for the same job does not create another transfer", async () => {
  const db = fakeDb({ users, jobs: { j1: base() } });
  const stripe = fakeStripe({ intents });
  const first = await transferJob(stripe, db, "j1");
  const again = await transferJob(stripe, db, "j1");
  assert.equal(first.payoutStatus, "paid");
  assert.equal(again.payoutStatus, "paid");
  assert.equal(stripe.calls.transfers.length, 1);
  assert.equal(stripe.calls.transfers[0].opts.idempotencyKey, "payout:j1");
});

test("payoutBlockedReason", () => {
  assert.equal(payoutBlockedReason(base()), "");
  assert.equal(payoutBlockedReason(base({ disputeStatus: "lost", disputeId: "dp" })), "dispute_lost");
  assert.equal(payoutBlockedReason(base({ disputeId: "dp", disputeStatus: "won" })), "");
  assert.equal(payoutBlockedReason(base({ paymentStatus: "refunded" })), "refunded");
});
