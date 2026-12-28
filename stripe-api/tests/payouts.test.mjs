import assert from "node:assert/strict";
import { test } from "node:test";
import { markWorkerCompleted } from "../lib/completion.js";
import {
  AUTO_RELEASE_MS,
  RELEASE_HOLD_MS,
  isAutoReleaseDue,
  isReleaseDue,
  payoutBlockedReason,
  releaseDuePayouts,
  releaseDuePayoutsForWorker,
  scheduleOrTransfer,
  schedulePayoutOnPayment,
  transferJob,
} from "../lib/payouts.js";
import { submitRating } from "../lib/ratings.js";
import { createWithdrawal, walletBalance } from "../lib/wallet.js";
import { reportJobProblem } from "../lib/problem-report.js";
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

test("payment completes job immediately (no approval gate) and schedules 30-minute release idempotently", async () => {
  const db = fakeDb({
    users,
    jobs: { j1: base({ status: "open", paymentStatus: "requires_payment" }) },
  });
  const t0 = NOW;
  const first = await schedulePayoutOnPayment(db, "j1", {
    now: t0,
    current: db.raw("jobs", "j1"),
    jobPatch: { paymentStatus: "succeeded", paymentIntentId: "pi_1", amountOre: 55000, workOre: 50000, feeOre: 5000 },
  });
  assert.equal(first.status, "completed");
  assert.equal(first.payoutStatus, "scheduled");
  assert.equal(first.releaseAtMs, t0 + RELEASE_HOLD_MS);
  assert.equal(RELEASE_HOLD_MS, 30 * 60 * 1000);

  const job = db.raw("jobs", "j1");
  assert.equal(job.status, "completed");
  assert.equal(job.payoutStatus, "scheduled");
  assert.ok(job.completedAt, "completedAt written immediately on payment");
  const hold = db.raw("payoutHolds", "j1");
  assert.equal(hold.startedAt, t0);
  assert.equal(hold.releaseAt, t0 + RELEASE_HOLD_MS);

  // Webhook retry 15 minutes later must not push releaseAt forward.
  const retry = await schedulePayoutOnPayment(db, "j1", {
    now: t0 + 15 * 60 * 1000,
    current: db.raw("jobs", "j1"),
    jobPatch: { paymentStatus: "succeeded", paymentIntentId: "pi_1" },
  });
  assert.equal(retry.releaseAtMs, t0 + RELEASE_HOLD_MS);
  assert.equal(db.raw("payoutHolds", "j1").releaseAt, t0 + RELEASE_HOLD_MS);

  // Webhook retry after already paid must never reset payoutStatus to scheduled.
  await db.collection("jobs").doc("j1").set({ payoutStatus: "paid", transferId: "tr_existing" }, { merge: true });
  await schedulePayoutOnPayment(db, "j1", {
    now: t0 + 40 * 60 * 1000,
    current: db.raw("jobs", "j1"),
    jobPatch: { paymentStatus: "succeeded" },
  });
  assert.equal(db.raw("jobs", "j1").payoutStatus, "paid");
});

test("mutual ratings (customer -> helper AND helper -> customer) work immediately after payment", async () => {
  const db = fakeDb({
    users,
    publicIdentity: { cust: { shortName: "Julia R." }, w1: { shortName: "Alex B." } },
    jobs: { j1: base({ status: "assigned" }) },
  });
  await schedulePayoutOnPayment(db, "j1", { now: NOW, current: db.raw("jobs", "j1"), jobPatch: { paymentStatus: "succeeded" } });

  // Both sides can rate immediately — even while inside the 30-minute payout hold.
  const custRating = await submitRating(db, "cust", { jobId: "j1", stars: 5, comment: "Superbra!" });
  const workerRating = await submitRating(db, "w1", { jobId: "j1", stars: 5, comment: "Trevlig kund" });
  assert.equal(custRating.role, "customer");
  assert.equal(workerRating.role, "worker");
  assert.equal(db.raw("ratings", "j1_customer").stars, 5);
  assert.equal(db.raw("ratings", "j1_worker").stars, 5);
  assert.equal(db.raw("publicIdentity", "w1").ratingAvg, 5);
  assert.equal(db.raw("publicIdentity", "cust").customerRatingAvg, 5);
});

test("30-minute window: held before t+30m, released at t+30m on-demand and idempotent on repeat", async () => {
  const db = fakeDb({ users, jobs: { j1: base({ status: "open" }) } });
  await schedulePayoutOnPayment(db, "j1", { now: NOW, current: db.raw("jobs", "j1"), jobPatch: { paymentStatus: "succeeded" } });
  const stripe = fakeStripe({ intents });

  // 29m59s: not due yet.
  assert.equal(isReleaseDue(db.raw("jobs", "j1"), db.raw("payoutHolds", "j1"), NOW + RELEASE_HOLD_MS - 1000), false);
  const early = await releaseDuePayoutsForWorker("w1", NOW + RELEASE_HOLD_MS - 1000, { db, stripe });
  assert.equal(early.length, 0);
  assert.equal(stripe.calls.transfers.length, 0);

  // 30m00s: released immediately with exact workOre (fees untouched).
  assert.equal(isReleaseDue(db.raw("jobs", "j1"), db.raw("payoutHolds", "j1"), NOW + RELEASE_HOLD_MS), true);
  const released = await releaseDuePayoutsForWorker("w1", NOW + RELEASE_HOLD_MS, { db, stripe });
  assert.equal(released.length, 1);
  assert.equal(released[0].payoutStatus, "paid");
  assert.equal(stripe.calls.transfers.length, 1);
  assert.equal(stripe.calls.transfers[0].params.amount, 50000);
  assert.equal(stripe.calls.transfers[0].opts.idempotencyKey, "payout:j1");
  assert.equal(db.raw("jobs", "j1").payoutStatus, "paid");

  // Repeat call and cron call never double-transfer.
  const repeat = await releaseDuePayoutsForWorker("w1", NOW + RELEASE_HOLD_MS + 60_000, { db, stripe });
  const cron = await releaseDuePayouts(NOW + RELEASE_HOLD_MS + 60_000, { db, stripe });
  assert.equal(repeat.length, 0);
  assert.equal(cron.length, 0);
  assert.equal(stripe.calls.transfers.length, 1);
});

test("walletBalance and createWithdrawal release due 30-min payouts on demand before checking Stripe balance", async () => {
  const db = fakeDb({
    users: { w1: { stripeAccountId: "acct_w1" } },
    jobs: { j1: base({ status: "open" }) },
  });
  await schedulePayoutOnPayment(db, "j1", { now: NOW, current: db.raw("jobs", "j1"), jobPatch: { paymentStatus: "succeeded" } });

  const events = [];
  let availableOre = 0;
  const stripe = {
    paymentIntents: {
      async retrieve(id) {
        return intents[id];
      },
    },
    transfers: {
      async create(params, opts) {
        events.push("transfer:" + opts.idempotencyKey);
        availableOre += params.amount;
        return { id: "tr_on_demand", ...params };
      },
    },
    balance: {
      async retrieve() {
        events.push("balance");
        return { available: [{ amount: availableOre, currency: "sek" }], pending: [] };
      },
    },
    accounts: {
      async retrieve(id) {
        return { id, capabilities: { transfers: "active" }, requirements: { currently_due: [] }, settings: { payouts: { schedule: { interval: "manual" } } } };
      },
      async listExternalAccounts() {
        return { data: [{ object: "bank_account", last4: "4321", bank_name: "SEB", default_for_currency: true }] };
      },
      async update() {},
    },
    payouts: {
      async create(params) {
        events.push("payout:" + params.amount);
        return { id: "po_1", status: "pending", arrival_date: 1800000000 };
      },
    },
  };

  // Opening wallet at t+30m releases the transfer BEFORE reading balance -> worker sees 500 kr immediately!
  const bal = await walletBalance({ db, stripe, uid: "w1", now: NOW + RELEASE_HOLD_MS });
  assert.equal(bal.available, 500);
  assert.deepEqual(events.slice(0, 2), ["transfer:payout:j1", "balance"]);

  // Now test createWithdrawal directly on a second due job without calling walletBalance first.
  await db.collection("jobs").doc("j2").set(base({ status: "open", paymentIntentId: "pi_1", workOre: 50000 }));
  await schedulePayoutOnPayment(db, "j2", { now: NOW, current: db.raw("jobs", "j2"), jobPatch: { paymentStatus: "succeeded" } });
  const wd = await createWithdrawal({ db, stripe, uid: "w1", amountSek: 1000, method: "standard", requestId: "req-30m", now: NOW + RELEASE_HOLD_MS });
  assert.equal(wd.amount, 1000);
  assert.equal(db.raw("jobs", "j2").payoutStatus, "paid");
});

test("dispute opened during 30-min window holds payout at t+30m; transient Stripe error resets to scheduled for retry", async () => {
  const db = fakeDb({
    users,
    jobs: {
      disputed: base({ status: "open" }),
      flaky: base({ status: "open" }),
    },
  });
  await schedulePayoutOnPayment(db, "disputed", { now: NOW, current: db.raw("jobs", "disputed"), jobPatch: { paymentStatus: "succeeded" } });
  await schedulePayoutOnPayment(db, "flaky", { now: NOW, current: db.raw("jobs", "flaky"), jobPatch: { paymentStatus: "succeeded" } });
  // Customer opens dispute 10 minutes after payment.
  await db.collection("jobs").doc("disputed").set({ disputeId: "dp_1", disputeStatus: "needs_response", paymentStatus: "disputed" }, { merge: true });

  let failOnce = true;
  const baseStripe = fakeStripe({ intents });
  const flakyStripe = {
    ...baseStripe,
    transfers: {
      async create(params, opts) {
        if (failOnce) {
          failOnce = false;
          throw new Error("Stripe temporary 503");
        }
        return baseStripe.transfers.create(params, opts);
      },
    },
  };

  // First pass at t+30m: disputed -> on_hold, flaky -> transient error resets back to scheduled.
  const firstPass = await releaseDuePayoutsForWorker("w1", NOW + RELEASE_HOLD_MS, { db, stripe: flakyStripe });
  assert.equal(firstPass.length, 1);
  assert.equal(firstPass[0].payoutStatus, "on_hold");
  assert.equal(db.raw("jobs", "disputed").payoutStatus, "on_hold");
  assert.equal(db.raw("jobs", "flaky").payoutStatus, "scheduled");
  assert.equal(baseStripe.calls.transfers.length, 0);

  // Second pass retries flaky and succeeds idempotently.
  const secondPass = await releaseDuePayoutsForWorker("w1", NOW + RELEASE_HOLD_MS + 1000, { db, stripe: flakyStripe });
  assert.equal(secondPass.length, 1);
  assert.equal(secondPass[0].payoutStatus, "paid");
  assert.equal(db.raw("jobs", "flaky").payoutStatus, "paid");
  assert.equal(baseStripe.calls.transfers.length, 1);
});

test("scheduleOrTransfer respects 30-minute window", async () => {
  const db = fakeDb({ users, jobs: { j1: base({ status: "completed" }) } });
  await schedulePayoutOnPayment(db, "j1", { now: NOW, current: db.raw("jobs", "j1"), jobPatch: { paymentStatus: "succeeded" } });
  const stripe = fakeStripe({ intents });
  const held = await scheduleOrTransfer("j1", { db, stripe, now: NOW + 10 * 60 * 1000 });
  assert.equal(held.payoutStatus, "scheduled");
  assert.equal(stripe.calls.transfers.length, 0);
  const paid = await scheduleOrTransfer("j1", { db, stripe, now: NOW + RELEASE_HOLD_MS });
  assert.equal(paid.payoutStatus, "paid");
  assert.equal(stripe.calls.transfers.length, 1);
});

test("customer reportJobProblem is contact-only: it never pauses the payout and the 30-min release still happens", async () => {
  const db = fakeDb({
    users,
    payoutHolds: { j1: { jobId: "j1", startedAt: NOW, releaseAt: NOW + RELEASE_HOLD_MS } },
    jobs: { j1: base({ status: "completed", payoutStatus: "scheduled", releaseAt: ts(NOW + RELEASE_HOLD_MS) }) },
  });
  const stripe = fakeStripe({ intents });

  await assert.rejects(
    reportJobProblem({ db, uid: "w1", jobId: "j1", reason: "quality", note: "nope" }),
    { status: 403 },
  );

  const reported = await reportJobProblem({
    db,
    uid: "cust",
    jobId: "j1",
    reason: "quality",
    note: "Arbetet blev inte klart",
  });
  assert.equal(reported.ok, true);
  assert.equal(reported.payoutPaused, false);

  const job = db.raw("jobs", "j1");
  assert.equal(job.problemReported, true);
  assert.equal(job.problemReportStatus, "open");
  assert.equal(job.payoutStatus, "scheduled");
  assert.notEqual(job.payoutHoldReason, "problem_reported");
  assert.equal(payoutBlockedReason(job), "");
  // Even a stale flag from the old pause behaviour must not block.
  assert.equal(payoutBlockedReason({ ...job, problemReported: true, problemReportStatus: "open" }), "");

  // Before 30 minutes nothing is released yet.
  const early = await releaseDuePayoutsForWorker("w1", NOW + 10 * 60 * 1000, { db, stripe });
  assert.equal(early.length, 0);
  assert.equal(stripe.calls.transfers.length, 0);

  const workerRelease = await releaseDuePayoutsForWorker("w1", NOW + RELEASE_HOLD_MS + 60_000, { db, stripe });
  assert.equal(workerRelease.length, 1);
  assert.equal(db.raw("jobs", "j1").payoutStatus, "paid");
  assert.equal(stripe.calls.transfers.length, 1);
});

test("customer report does not stop the cron release, and real disputes still block", async () => {
  const db = fakeDb({
    users,
    payoutHolds: { j1: { jobId: "j1", startedAt: NOW, releaseAt: NOW + RELEASE_HOLD_MS } },
    jobs: { j1: base({ status: "completed", payoutStatus: "scheduled", releaseAt: ts(NOW + RELEASE_HOLD_MS) }) },
  });
  const stripe = fakeStripe({ intents });
  await reportJobProblem({ db, uid: "cust", jobId: "j1", reason: "other", note: "" });
  const cronRelease = await releaseDuePayouts(NOW + RELEASE_HOLD_MS + 60_000, { db, stripe });
  assert.equal(cronRelease.length, 1);
  assert.equal(db.raw("jobs", "j1").payoutStatus, "paid");

  assert.equal(payoutBlockedReason({ disputeId: "dp_1", disputeStatus: "needs_response" }), "dispute_open");
  assert.equal(payoutBlockedReason({ paymentStatus: "refunded" }), "refunded");
});

test("legacy jobs held only for a problem report go back on the normal schedule and release", async () => {
  const db = fakeDb({
    users,
    payoutHolds: {
      legacy: { jobId: "legacy", startedAt: NOW, releaseAt: NOW + RELEASE_HOLD_MS },
      disputed: { jobId: "disputed", startedAt: NOW, releaseAt: NOW + RELEASE_HOLD_MS },
    },
    jobs: {
      legacy: base({
        status: "completed", payoutStatus: "on_hold", payoutHoldReason: "problem_reported",
        problemReported: true, problemReportStatus: "open", releaseAt: ts(NOW + RELEASE_HOLD_MS),
      }),
      disputed: base({ status: "completed", payoutStatus: "on_hold", payoutHoldReason: "dispute_open", disputeId: "dp_1", disputeStatus: "needs_response" }),
    },
  });
  const stripe = fakeStripe({ intents });
  const out = await releaseDuePayouts(NOW + RELEASE_HOLD_MS + 60_000, { db, stripe });
  assert.equal(out.length, 1);
  assert.equal(db.raw("jobs", "legacy").payoutStatus, "paid");
  assert.equal(db.raw("jobs", "disputed").payoutStatus, "on_hold");
  assert.equal(stripe.calls.transfers.length, 1);
});
