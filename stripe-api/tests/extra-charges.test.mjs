import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyExtraChargeIntent,
  findExtraByIntent,
  handleExtraChargeRefunded,
  isExtraIntent,
  prepareExtraChargePayment,
  transferPaidExtras,
  validExtra,
} from "../lib/extra-charges.js";
import { transferJob } from "../lib/payouts.js";
import { fakeDb, fakeStripe } from "./fakes.mjs";

const EX = "jobs/j1/extraCharges";
const job = (extra = {}) => ({
  ownerId: "cust", workerId: "w1", offerId: "o1", paymentIntentId: "pi_1", paymentStatus: "succeeded",
  amountOre: 55000, workOre: 50000, status: "assigned", ...extra,
});
const pending = (extra = {}) => ({ jobId: "j1", workerId: "w1", customerId: "cust", amount: 300, reason: "Byte av rör", status: "pending", ...extra });
const seed = (jobExtra, exExtra) => ({ users: { w1: { stripeAccountId: "acct_w1" }, cust: { idVerified: true, idMethod: "stripe_identity" } }, jobs: { j1: job(jobExtra) }, [EX]: { e1: pending(exExtra) } });

test("validExtra: whole kronor 1..100000 and a 1..200 char reason", () => {
  assert.equal(validExtra({ amount: 300, reason: "Rör" }), true);
  assert.equal(validExtra({ amount: 0, reason: "Rör" }), false);
  assert.equal(validExtra({ amount: 12.5, reason: "Rör" }), false);
  assert.equal(validExtra({ amount: 100001, reason: "Rör" }), false);
  assert.equal(validExtra({ amount: 300, reason: "   " }), false);
  assert.equal(validExtra({ amount: 300, reason: "x".repeat(201) }), false);
});

test("customer approves: extra PaymentIntent with 10% fee, own metadata, job payment untouched", async () => {
  const db = fakeDb(seed());
  const stripe = fakeStripe();
  const out = await prepareExtraChargePayment({ db, stripe, uid: "cust", jobId: "j1", extraId: "e1" });
  assert.equal(out.amount, 33000);
  assert.equal(out.workOre, 30000);
  assert.equal(out.feeOre, 3000);
  assert.ok(out.clientSecret);
  const params = stripe.calls.create[0];
  assert.equal(params.metadata.kind, "extra_charge");
  assert.equal(params.metadata.extraJobId, "j1");
  assert.equal(params.metadata.jobId, undefined, "no jobId so the job webhook path never overwrites the job");
  assert.equal(params.transfer_group, "j1");
  assert.equal(stripe.calls.createOpts[0].idempotencyKey, "extra:j1:e1:33000");
  const extra = db.raw(EX, "e1");
  assert.equal(extra.status, "approved");
  assert.equal(extra.paymentIntentId, out.paymentIntentId);
  assert.equal(extra.paymentStatus, "requires_payment");
  assert.deepEqual(db.raw("extraChargeIntents", out.paymentIntentId).extraId, "e1");
  assert.equal(db.raw("jobs", "j1").paymentIntentId, "pi_1");
  assert.equal(db.raw("jobs", "j1").workOre, 50000);
});

test("approve again reuses the open intent instead of creating a second charge", async () => {
  const db = fakeDb(seed());
  const stripe = fakeStripe();
  const first = await prepareExtraChargePayment({ db, stripe, uid: "cust", jobId: "j1", extraId: "e1" });
  const second = await prepareExtraChargePayment({ db, stripe, uid: "cust", jobId: "j1", extraId: "e1" });
  assert.equal(second.paymentIntentId, first.paymentIntentId);
  assert.equal(stripe.calls.create.length, 1);
});

test("only the customer may approve; worker and strangers get 403", async () => {
  const db = fakeDb(seed());
  await assert.rejects(prepareExtraChargePayment({ db, stripe: fakeStripe(), uid: "w1", jobId: "j1", extraId: "e1" }), { status: 403 });
  await assert.rejects(prepareExtraChargePayment({ db, stripe: fakeStripe(), uid: "x", jobId: "j1", extraId: "e1" }), { status: 403 });
});

test("refuses declined extras, unpaid jobs, finished payouts and forged extras", async () => {
  const cases = [
    [seed({}, { status: "declined" }), 409],
    [seed({ paymentStatus: "requires_payment" }), 409],
    [seed({ status: "completed" }), 409],
    [seed({ transferId: "tr_1", payoutStatus: "paid" }), 409],
    [seed({ payoutStatus: "scheduled" }), 409],
    [seed({}, { workerId: "someone_else" }), 409],
    [seed({}, { amount: 0 }), 400],
    [seed({}, { paymentStatus: "succeeded" }), 409],
  ];
  for (const [data, status] of cases) {
    await assert.rejects(prepareExtraChargePayment({ db: fakeDb(data), stripe: fakeStripe(), uid: "cust", jobId: "j1", extraId: "e1" }), { status });
  }
  await assert.rejects(prepareExtraChargePayment({ db: fakeDb(seed()), stripe: fakeStripe(), uid: "cust", jobId: "j1", extraId: "nope" }), { status: 404 });
});

const paidIntent = (id, extra = {}) => ({
  id, status: "succeeded", amount: 33000, amount_received: 33000, latest_charge: "ch_" + id,
  metadata: { kind: "extra_charge", extraJobId: "j1", extraId: "e1", workOre: "30000", feeOre: "3000" }, ...extra,
});

test("webhook success marks the extra paid and leaves the job's payment fields alone", async () => {
  const db = fakeDb(seed({}, { status: "approved", paymentIntentId: "pi_x", paymentStatus: "requires_payment" }));
  const stripe = fakeStripe();
  assert.equal(isExtraIntent(paidIntent("pi_x")), true);
  assert.equal(isExtraIntent({ metadata: { jobId: "j1" } }), false);
  const out = await applyExtraChargeIntent(db, stripe, paidIntent("pi_x"), "succeeded");
  assert.equal(out.handled, true);
  const extra = db.raw(EX, "e1");
  assert.equal(extra.paymentStatus, "succeeded");
  assert.equal(extra.workOre, 30000);
  assert.equal(db.raw("jobs", "j1").paymentIntentId, "pi_1");
  assert.equal(stripe.calls.transfers.length, 0, "job not paid out yet: extra waits for the job payout");
});

test("a failed retry never overwrites a paid extra; a stale intent is ignored", async () => {
  const db = fakeDb(seed({}, { status: "approved", paymentIntentId: "pi_x", paymentStatus: "succeeded" }));
  await applyExtraChargeIntent(db, fakeStripe(), paidIntent("pi_x"), "failed");
  assert.equal(db.raw(EX, "e1").paymentStatus, "succeeded");
  const out = await applyExtraChargeIntent(db, fakeStripe(), paidIntent("pi_old"), "succeeded");
  assert.equal(out.reason, "stale_intent");
});

test("job payout also transfers paid extras from their own charge with their own idempotency key", async () => {
  const db = fakeDb(seed({}, { status: "approved", paymentIntentId: "pi_x", paymentStatus: "succeeded", amountOre: 33000, workOre: 30000 }));
  db.collection(EX).doc("e2").set(pending({ amount: 999 }));
  const intents = {
    pi_1: { id: "pi_1", status: "succeeded", amount: 55000, amount_received: 55000, latest_charge: "ch_1" },
    pi_x: paidIntent("pi_x"),
  };
  const stripe = fakeStripe({ intents });
  const out = await transferJob(stripe, db, "j1");
  assert.equal(out.payoutStatus, "paid");
  assert.equal(stripe.calls.transfers.length, 2, "main + one paid extra; the pending one is not paid");
  const extraTransfer = stripe.calls.transfers[1];
  assert.equal(extraTransfer.params.amount, 30000);
  assert.equal(extraTransfer.params.source_transaction, "ch_pi_x");
  assert.equal(extraTransfer.params.destination, "acct_w1");
  assert.equal(extraTransfer.params.metadata.extraId, "e1");
  assert.equal(extraTransfer.opts.idempotencyKey, "payout-extra:j1:e1");
  assert.equal(db.raw(EX, "e1").payoutStatus, "paid");
  // Running it again does not pay twice.
  await transferPaidExtras(stripe, db, "j1", db.raw("jobs", "j1"));
  assert.equal(stripe.calls.transfers.length, 2);
});

test("an extra paid after the job payout is transferred right away", async () => {
  const db = fakeDb(seed({ transferId: "tr_main", payoutStatus: "paid", status: "completed" }, { status: "approved", paymentIntentId: "pi_x", paymentStatus: "requires_payment" }));
  const stripe = fakeStripe({ intents: { pi_x: paidIntent("pi_x") } });
  const out = await applyExtraChargeIntent(db, stripe, paidIntent("pi_x"), "succeeded");
  assert.equal(out.transfers.length, 1);
  assert.equal(stripe.calls.transfers[0].params.amount, 30000);
});

test("extra transfer is held without a valid split and raises an alert", async () => {
  const db = fakeDb(seed({}, { status: "approved", paymentIntentId: "pi_x", paymentStatus: "succeeded", amountOre: 33000 }));
  const stripe = fakeStripe({ intents: { pi_x: paidIntent("pi_x") } });
  const out = await transferPaidExtras(stripe, db, "j1", db.raw("jobs", "j1"));
  assert.equal(out[0].payoutStatus, "failed");
  assert.equal(stripe.calls.transfers.length, 0);
  assert.ok(db.raw("alerts", "extra_payout_failed:j1:e1"));
});

test("refund of an extra is found via its intent and reverses the worker's part", async () => {
  const db = fakeDb({
    ...seed({}, { status: "approved", paymentIntentId: "pi_x", paymentStatus: "succeeded", amountOre: 33000, workOre: 30000, transferId: "tr_e" }),
    extraChargeIntents: { pi_x: { jobId: "j1", extraId: "e1" } },
  });
  const stripe = fakeStripe({ transfers: { tr_e: { id: "tr_e", amount: 30000, amount_reversed: 0 } } });
  const found = await findExtraByIntent(db, "pi_x");
  assert.equal(found.extraId, "e1");
  assert.equal(await findExtraByIntent(db, "pi_1"), null);
  await handleExtraChargeRefunded(db, stripe, { id: "ch_x", payment_intent: "pi_x", amount: 33000, amount_refunded: 33000, refunded: true }, found);
  assert.equal(stripe.calls.reversals[0].params.amount, 30000);
  assert.equal(db.raw(EX, "e1").paymentStatus, "refunded");
  assert.equal(db.raw(EX, "e1").payoutStatus, "reversed");
});
