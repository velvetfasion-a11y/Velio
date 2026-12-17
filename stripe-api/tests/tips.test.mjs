import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyTipIntent,
  findTipByIntent,
  handleTipDispute,
  handleTipRefunded,
  isTipIntent,
  prepareTipPayment,
  tipPartOre,
  tipsEnabled,
  validTipSek,
} from "../lib/tips.js";
import { handleChargeRefunded } from "../lib/stripe-events.js";
import { fakeDb, fakeStripe } from "./fakes.mjs";

const ON = { TIPS_ENABLED: "on" };
const TIPS = "jobs/j1/tips";
const RID = "req_abc12345";
const job = (extra = {}) => ({
  ownerId: "cust", workerId: "w1", offerId: "o1", paymentIntentId: "pi_job", paymentStatus: "succeeded",
  amountOre: 55000, workOre: 50000, status: "completed", transferId: "tr_job", payoutStatus: "paid", ...extra,
});
const seed = (jobExtra = {}, users = {}) => ({
  users: { w1: { stripeAccountId: "acct_w1" }, cust: {}, ...users },
  jobs: { j1: job(jobExtra) },
});
const create = (db, stripe, over = {}) =>
  prepareTipPayment({ db, stripe, uid: "cust", jobId: "j1", amountSek: 50, requestId: RID, env: ON, ...over });

test("flag: TIPS_ENABLED must be on, otherwise nothing is created", async () => {
  assert.equal(tipsEnabled({}), false);
  assert.equal(tipsEnabled({ TIPS_ENABLED: "off" }), false);
  assert.equal(tipsEnabled({ TIPS_ENABLED: "on" }), true);
  const stripe = fakeStripe();
  await assert.rejects(create(fakeDb(seed()), stripe, { env: {} }), { status: 404, code: "tips_disabled" });
  assert.equal(stripe.calls.create.length, 0);
});

test("validTipSek: whole kronor 10..2000", () => {
  assert.equal(validTipSek(10), true);
  assert.equal(validTipSek(2000), true);
  assert.equal(validTipSek(9), false);
  assert.equal(validTipSek(2001), false);
  assert.equal(validTipSek(25.5), false);
  assert.equal(validTipSek("abc"), false);
});

test("create: separate PaymentIntent for the tip, no fee, tip metadata, idempotency per job+tip", async () => {
  const db = fakeDb(seed());
  const stripe = fakeStripe();
  const out = await create(db, stripe);
  assert.equal(out.amount, 5000);
  assert.ok(out.clientSecret);
  const params = stripe.calls.create[0];
  assert.equal(params.amount, 5000);
  assert.equal(params.currency, "sek");
  assert.equal(params.application_fee_amount, undefined);
  assert.equal(params.metadata.type, "tip");
  assert.equal(params.metadata.jobId, "j1");
  assert.equal(params.metadata.helperId, "w1");
  assert.equal(params.metadata.transfer_group, "tip_j1");
  assert.equal(params.metadata.feeOre, "255");
  assert.equal(params.transfer_group, "tip_j1");
  assert.equal(stripe.calls.createOpts[0].idempotencyKey, "tip:j1:" + RID + ":5000");
  const tip = db.raw(TIPS, RID);
  assert.equal(tip.amountOre, 5000);
  assert.equal(tip.status, "requires_payment");
  assert.equal(db.raw("tipIntents", out.paymentIntentId).tipId, RID);
  // The job's own payment is untouched.
  const j = db.raw("jobs", "j1");
  assert.equal(j.paymentIntentId, "pi_job");
  assert.equal(j.amountOre, 55000);
  assert.equal(j.tipStatus, "requires_payment");
  assert.ok(isTipIntent({ metadata: params.metadata }));
});

test("create again with the same request reuses the open intent", async () => {
  const db = fakeDb(seed());
  const stripe = fakeStripe();
  const a = await create(db, stripe);
  const b = await create(db, stripe);
  assert.equal(a.paymentIntentId, b.paymentIntentId);
  assert.equal(stripe.calls.create.length, 1);
});

test("a new tip attempt cancels the earlier unpaid one", async () => {
  const db = fakeDb(seed());
  const stripe = fakeStripe();
  const a = await create(db, stripe);
  const b = await create(db, stripe, { requestId: "req_other999", amountSek: 100 });
  assert.notEqual(a.paymentIntentId, b.paymentIntentId);
  assert.deepEqual(stripe.calls.cancel, [a.paymentIntentId]);
  assert.equal(db.raw("jobs", "j1").tipPaymentIntentId, b.paymentIntentId);
});

test("create refuses: not the customer, not completed, unpaid job, no helper account, already tipped, bad amount", async () => {
  const cases = [
    [seed(), { uid: "w1" }, 403],
    [seed(), { uid: "stranger" }, 403],
    [seed({ status: "worker_completed" }), {}, 409],
    [seed({ status: "assigned" }), {}, 409],
    [seed({ paymentStatus: "refunded" }), {}, 409],
    [seed({}, { w1: {} }), {}, 409],
    [seed({ tipStatus: "succeeded" }), {}, 409],
    [seed(), { amountSek: 5 }, 400],
    [seed(), { amountSek: 5000 }, 400],
    [seed(), { amountSek: 12.5 }, 400],
    [seed(), { requestId: "x" }, 400],
  ];
  for (const [s, over, status] of cases) {
    const stripe = fakeStripe();
    await assert.rejects(create(fakeDb(s), stripe, over), { status }, JSON.stringify(over));
    assert.equal(stripe.calls.create.length, 0);
  }
});

async function paidTip() {
  const db = fakeDb(seed());
  const intents = {};
  const transfers = { tr_job: { id: "tr_job", amount: 50000, amount_reversed: 0 } };
  const stripe = fakeStripe({ intents, transfers });
  const out = await create(db, stripe);
  const intent = { ...intents[out.paymentIntentId], status: "succeeded", amount_received: 5000, latest_charge: "ch_tip" };
  intents[out.paymentIntentId] = intent;
  return { db, stripe, intents, transfers, intent, piId: out.paymentIntentId };
}

test("webhook payment_intent.succeeded (tip): tip minus card fee transferred at once from the tip charge, idempotent", async () => {
  const { db, stripe, intent, piId } = await paidTip();
  const out = await applyTipIntent(db, stripe, intent, "succeeded");
  assert.equal(out.handled, true);
  assert.equal(stripe.calls.transfers.length, 1);
  const { params, opts } = stripe.calls.transfers[0];
  assert.equal(params.amount, 4745, "50 kr minus 1,5 % + 1,80 kr = 47,45 kr");
  assert.equal(params.destination, "acct_w1");
  assert.equal(params.source_transaction, "ch_tip");
  assert.equal(params.metadata.type, "tip");
  assert.equal(opts.idempotencyKey, "tip-transfer:j1:" + RID);
  const tip = db.raw(TIPS, RID);
  assert.equal(tip.status, "succeeded");
  assert.equal(tip.chargeId, "ch_tip");
  assert.equal(tip.paymentIntentId, piId);
  assert.equal(tip.transferId, out.transferId);
  assert.equal(tip.payoutStatus, "paid");
  const j = db.raw("jobs", "j1");
  assert.equal(j.tipStatus, "succeeded");
  assert.equal(j.tipTransferId, out.transferId);
  assert.equal(j.transferId, "tr_job", "job transfer untouched");
  assert.equal(db.raw("payouts", out.transferId).kind, "tip");
  // Stripe retries the webhook: no second transfer.
  await applyTipIntent(db, stripe, intent, "succeeded");
  assert.equal(stripe.calls.transfers.length, 1);
});

test("webhook payment_failed (tip): marked failed, no transfer", async () => {
  const { db, stripe, intent } = await paidTip();
  await applyTipIntent(db, stripe, { ...intent, status: "requires_payment_method" }, "failed");
  assert.equal(db.raw(TIPS, RID).status, "failed");
  assert.equal(stripe.calls.transfers.length, 0);
});

test("helper without payout account at payment time: transfer held with an alert", async () => {
  const { db, stripe, intent } = await paidTip();
  await db.collection("users").doc("w1").set({ stripeAccountId: "" }, { merge: true });
  const out = await applyTipIntent(db, stripe, intent, "succeeded");
  assert.equal(out.payoutStatus, "failed");
  assert.equal(stripe.calls.transfers.length, 0);
  assert.equal(db.raw(TIPS, RID).payoutFailReason, "missing_account");
});

async function transferredTip() {
  const ctx = await paidTip();
  const out = await applyTipIntent(ctx.db, ctx.stripe, ctx.intent, "succeeded");
  ctx.transfers[out.transferId] = { id: out.transferId, amount: 4745, amount_reversed: 0 };
  ctx.tipTransferId = out.transferId;
  return ctx;
}

test("tip refund (full): reverses the whole tip transfer, job untouched", async () => {
  const { db, stripe, piId, tipTransferId } = await transferredTip();
  const found = await findTipByIntent(db, piId);
  assert.ok(found);
  const out = await handleTipRefunded(db, stripe, { id: "ch_tip", payment_intent: piId, amount: 5000, amount_refunded: 5000, refunded: true }, found);
  assert.equal(out.status, "refunded");
  assert.equal(stripe.calls.reversals.length, 1);
  assert.equal(stripe.calls.reversals[0].id, tipTransferId);
  assert.equal(stripe.calls.reversals[0].params.amount, 4745);
  const tip = db.raw(TIPS, RID);
  assert.equal(tip.payoutStatus, "reversed");
  assert.equal(tip.transferReversedOre, 4745);
  const j = db.raw("jobs", "j1");
  assert.equal(j.paymentStatus, "succeeded");
  assert.equal(j.payoutStatus, "paid");
  assert.equal(j.refundedOre, undefined);
  assert.equal(j.tipStatus, "refunded");
});

test("tip refund (partial, then rest): reverses pro rata, never twice", async () => {
  const { db, stripe, piId } = await transferredTip();
  await handleTipRefunded(db, stripe, { id: "ch_tip", payment_intent: piId, amount: 5000, amount_refunded: 2000, refunded: false }, await findTipByIntent(db, piId));
  assert.equal(stripe.calls.reversals[0].params.amount, 1898, "40 % of the 47,45 kr transferred");
  assert.equal(db.raw(TIPS, RID).status, "partially_refunded");
  // Same event again: nothing more.
  await handleTipRefunded(db, stripe, { id: "ch_tip", payment_intent: piId, amount: 5000, amount_refunded: 2000, refunded: false }, await findTipByIntent(db, piId));
  assert.equal(stripe.calls.reversals.length, 1);
  await handleTipRefunded(db, stripe, { id: "ch_tip", payment_intent: piId, amount: 5000, amount_refunded: 5000, refunded: true }, await findTipByIntent(db, piId));
  assert.equal(stripe.calls.reversals.length, 2);
  assert.equal(stripe.calls.reversals[1].params.amount, 2847);
});

test("tip dispute created: disputed amount reversed from the helper; won: paid back once", async () => {
  const { db, stripe, piId, tipTransferId } = await transferredTip();
  const dispute = { id: "dp_1", payment_intent: piId, amount: 5000, status: "needs_response", reason: "fraudulent" };
  await handleTipDispute(db, stripe, { type: "charge.dispute.created", data: { object: dispute } }, await findTipByIntent(db, piId));
  assert.equal(stripe.calls.reversals.length, 1);
  assert.equal(stripe.calls.reversals[0].id, tipTransferId);
  assert.equal(stripe.calls.reversals[0].params.amount, 4745);
  assert.equal(stripe.calls.reversals[0].opts.idempotencyKey, "tip-dispute-reversal:dp_1");
  assert.equal(db.raw(TIPS, RID).status, "disputed");
  // funds_withdrawn for the same dispute: nothing more to reverse.
  await handleTipDispute(db, stripe, { type: "charge.dispute.funds_withdrawn", data: { object: dispute } }, await findTipByIntent(db, piId));
  assert.equal(stripe.calls.reversals.length, 1);
  const transfersBefore = stripe.calls.transfers.length;
  await handleTipDispute(db, stripe, { type: "charge.dispute.closed", data: { object: { ...dispute, status: "won" } } }, await findTipByIntent(db, piId));
  assert.equal(stripe.calls.transfers.length, transfersBefore + 1);
  const repay = stripe.calls.transfers.at(-1);
  assert.equal(repay.params.amount, 4745);
  assert.equal(repay.params.destination, "acct_w1");
  assert.equal(repay.opts.idempotencyKey, "tip-dispute-won:dp_1");
  assert.equal(db.raw(TIPS, RID).status, "succeeded");
  // A retried closed event does not pay twice.
  await handleTipDispute(db, stripe, { type: "charge.dispute.closed", data: { object: { ...dispute, status: "won" } } }, await findTipByIntent(db, piId));
  assert.equal(stripe.calls.transfers.length, transfersBefore + 1);
  // The job was never touched.
  assert.equal(db.raw("jobs", "j1").payoutStatus, "paid");
  assert.equal(db.raw("jobs", "j1").disputeId, undefined);
});

test("tip dispute lost: stays reversed, no repayment", async () => {
  const { db, stripe, piId } = await transferredTip();
  const dispute = { id: "dp_2", payment_intent: piId, amount: 5000, status: "needs_response" };
  await handleTipDispute(db, stripe, { type: "charge.dispute.created", data: { object: dispute } }, await findTipByIntent(db, piId));
  const n = stripe.calls.transfers.length;
  await handleTipDispute(db, stripe, { type: "charge.dispute.closed", data: { object: { ...dispute, status: "lost" } } }, await findTipByIntent(db, piId));
  assert.equal(stripe.calls.transfers.length, n);
  assert.equal(stripe.calls.reversals.length, 1);
  assert.equal(db.raw(TIPS, RID).status, "dispute_lost");
});

test("job refund never touches the tip: only the job transfer is reversed", async () => {
  const { db, stripe, tipTransferId } = await transferredTip();
  // The webhook routes by PaymentIntent: the job's PI is not a tip.
  assert.equal(await findTipByIntent(db, "pi_job"), null);
  await handleChargeRefunded(db, stripe, { id: "ch_job", payment_intent: "pi_job", amount: 55000, amount_refunded: 55000, refunded: true });
  assert.equal(stripe.calls.reversals.length, 1);
  assert.equal(stripe.calls.reversals[0].id, "tr_job");
  assert.ok(stripe.calls.reversals.every((r) => r.id !== tipTransferId));
  const tip = db.raw(TIPS, RID);
  assert.equal(tip.status, "succeeded");
  assert.equal(tip.payoutStatus, "paid");
  assert.equal(tip.refundedOre, undefined);
  assert.equal(db.raw("jobs", "j1").paymentStatus, "refunded");
});

test("tipPartOre: pro rata on the transferred amount, capped", () => {
  assert.equal(tipPartOre(2500, { amountOre: 5000, transferAmountOre: 5000 }), 2500);
  assert.equal(tipPartOre(9000, { amountOre: 5000, transferAmountOre: 5000 }), 5000);
  assert.equal(tipPartOre(0, { amountOre: 5000 }), 0);
});

test("tip fee: 1,5 % + 1,80 kr, rounded to whole öre; helper gets the rest", async () => {
  const { tipFeeOre, tipNetOre } = await import("../lib/tips.js");
  assert.equal(tipFeeOre(1000), 195);
  assert.equal(tipNetOre(1000), 805);
  assert.equal(tipFeeOre(2000), 210);
  assert.equal(tipFeeOre(5000), 255);
  assert.equal(tipFeeOre(10000), 330);
  assert.equal(tipFeeOre(1100), 197, "16,5 öre rounds to 17");
  assert.equal(tipFeeOre(200000), 3180);
});

test("helper statement: Dricks, Avgift dricks, net total; helper-only, payout record is the net", async () => {
  const { db, stripe, intent } = await paidTip();
  const out = await applyTipIntent(db, stripe, intent, "succeeded");
  const st = db.raw("invoices", "tip_" + out.transferId);
  assert.ok(st, "statement created");
  assert.equal(st.kind, "tip");
  assert.equal(st.workerId, "w1");
  assert.equal(st.buyerId, "");
  assert.deepEqual(st.lines, [{ title: "Dricks", amountOre: 5000 }, { title: "Avgift dricks", amountOre: -255 }]);
  assert.equal(st.totalOre, 4745);
  assert.match(st.number, /^VELIO-\d{4}-\d{6}$/);
  assert.equal(db.raw("payouts", out.transferId).amount, 4745);
  const { renderInvoicePdf } = await import("../lib/invoice.js");
  const pdf = await renderInvoicePdf(st);
  const text = pdf.toString("latin1");
  assert.ok(pdf.length > 500);
  assert.match(text, /7667696674206472/); // "vgift dr"
});
