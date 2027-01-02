import assert from "node:assert/strict";
import { test } from "node:test";
import { entityTypeFor, isLegalEntityOrgNumber, workerNotPayableReason } from "../lib/connect-gate.js";
import { JOB_TAKEN_MESSAGE, jobIsTakenFor, preparePaymentIntent } from "../lib/checkout.js";
import { fakeDb, fakeStripe } from "./fakes.mjs";

const COMPLETE = { stripeAccountId: "acct_ok", stripeOnboardingStatus: "complete", stripeAccountState: "enabled" };

function seed(worker, offerExtra = {}) {
  return fakeDb({
    offers: { o1: { jobId: "j1", jobOwnerId: "cust", ownerId: "w1", status: "accepted", amount: 500, ...offerExtra } },
    users: { cust: { idVerified: true, idMethod: "stripe_identity" }, ...(worker ? { w1: worker } : {}) },
    jobs: { j1: { ownerId: "cust", status: "open" } },
  });
}

test("workerNotPayableReason", () => {
  assert.equal(workerNotPayableReason(COMPLETE), "");
  assert.equal(workerNotPayableReason(null), "worker_missing");
  assert.equal(workerNotPayableReason({ stripeOnboardingStatus: "complete" }), "no_connected_account");
  assert.equal(workerNotPayableReason({ stripeAccountId: "acct", stripeOnboardingStatus: "pending" }), "onboarding_incomplete");
  assert.equal(workerNotPayableReason({ ...COMPLETE, stripeAccountState: "restricted" }), "account_restricted");
  assert.equal(workerNotPayableReason({ ...COMPLETE, stripePayoutsEnabled: false }), "payouts_disabled");
});

for (const [name, worker] of [
  ["no user doc", null],
  ["no connected account", { stripeOnboardingStatus: "complete" }],
  ["onboarding pending", { stripeAccountId: "acct_1", stripeOnboardingStatus: "pending" }],
  ["account rejected", { ...COMPLETE, stripeAccountState: "rejected" }],
]) {
  test(`checkout rejects with 409 when worker is not payable: ${name}`, async () => {
    const db = seed(worker);
    const stripe = fakeStripe();
    await assert.rejects(preparePaymentIntent({ db, stripe, uid: "cust", offerId: "o1" }), (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, "worker_payouts_not_ready");
      assert.match(error.message, /Hjälparen håller på att slutföra sin utbetalningsinfo/);
      assert.doesNotMatch(error.message, /Stripe/);
      return true;
    });
    assert.equal(stripe.calls.create.length, 0, "no PaymentIntent may be created");
  });
}

test("checkout creates PaymentIntent for a complete worker with server-computed total", async () => {
  const db = seed(COMPLETE);
  const stripe = fakeStripe();
  const out = await preparePaymentIntent({ db, stripe, uid: "cust", offerId: "o1" });
  assert.equal(out.amount, 55000);
  assert.equal(out.workOre, 50000);
  assert.equal(stripe.calls.create.length, 1);
  assert.equal(stripe.calls.create[0].metadata.workOre, "50000");
  assert.equal(db.raw("jobs", "j1").workOre, 50000);
  assert.equal(db.raw("offers", "o1").paymentIntentId, out.paymentIntentId);
});

test("checkout rejects someone who is not the job's customer", async () => {
  const db = seed(COMPLETE);
  await assert.rejects(preparePaymentIntent({ db, stripe: fakeStripe(), uid: "stranger", offerId: "o1" }), { status: 403 });
});

test("checkout reuses stored intent only when amount still matches", async () => {
  const db = seed(COMPLETE, { paymentIntentId: "pi_old", paymentStatus: "requires_payment" });
  const stripe = fakeStripe({ intents: { pi_old: { id: "pi_old", amount: 55000, currency: "sek", status: "requires_payment_method", client_secret: "s" } } });
  const out = await preparePaymentIntent({ db, stripe, uid: "cust", offerId: "o1" });
  assert.equal(out.paymentIntentId, "pi_old");
  assert.equal(stripe.calls.create.length, 0);
  assert.equal(stripe.calls.cancel.length, 0);
});

test("checkout cancels a stale intent and creates a fresh one when the offer amount changed", async () => {
  const db = seed(COMPLETE, { amount: 800, paymentIntentId: "pi_old", paymentStatus: "requires_payment" });
  const stripe = fakeStripe({ intents: { pi_old: { id: "pi_old", amount: 55000, currency: "sek", status: "requires_payment_method", client_secret: "s" } } });
  const out = await preparePaymentIntent({ db, stripe, uid: "cust", offerId: "o1" });
  assert.deepEqual(stripe.calls.cancel, ["pi_old"]);
  assert.notEqual(out.paymentIntentId, "pi_old");
  assert.equal(out.amount, 88000);
  assert.equal(db.raw("jobs", "j1").amountOre, 88000);
});

test("checkout never creates a second charge when the stored intent already succeeded", async () => {
  const db = seed(COMPLETE, { paymentIntentId: "pi_paid", paymentStatus: "requires_payment" });
  const stripe = fakeStripe({ intents: { pi_paid: { id: "pi_paid", amount: 55000, currency: "sek", status: "succeeded" } } });
  await assert.rejects(preparePaymentIntent({ db, stripe, uid: "cust", offerId: "o1" }), { status: 409, code: "already_paid" });
  assert.equal(stripe.calls.create.length, 0);
});

test("org number: legal entity vs enskild firma", () => {
  assert.equal(isLegalEntityOrgNumber("556677-8899"), true);
  assert.equal(isLegalEntityOrgNumber("16556677-8899"), true);
  assert.equal(isLegalEntityOrgNumber("900101-1234"), false);
  assert.equal(isLegalEntityOrgNumber(""), false);
});

test("entity_type: company sellers vs individuals", () => {
  assert.equal(entityTypeFor({ accountType: "business", orgNumber: "556677-8899" }), "company");
  assert.equal(entityTypeFor({ accountType: "company" }), "company");
  assert.equal(entityTypeFor({ accountType: "private", orgNumber: "559012-3456" }), "company");
  assert.equal(entityTypeFor({ accountType: "business", orgNumber: "900101-1234" }), "individual");
  assert.equal(entityTypeFor({ accountType: "business", companyForm: "enskild_firma", orgNumber: "900101-1239" }), "individual");
  assert.equal(entityTypeFor({ accountType: "business", companyForm: "aktiebolag", orgNumber: "556677-8899" }), "company");
  assert.equal(entityTypeFor({ accountType: "private", fSkatt: true }), "individual");
  assert.equal(entityTypeFor({}), "individual");
  assert.equal(entityTypeFor(undefined), "individual");
});

test("checkout refuses an offer on a job another worker already holds, and says so in Swedish", async () => {
  for (const job of [
    { ownerId: "cust", status: "assigned", workerId: "w2", paymentStatus: "succeeded" },
    { ownerId: "cust", status: "assigned", workerId: "w2" },
    { ownerId: "cust", status: "open", workerId: "w2", paymentStatus: "processing" },
    { ownerId: "cust", status: "completed", workerId: "w2" },
    { ownerId: "cust", status: "cancelled" },
  ]) {
    const db = fakeDb({
      offers: { o1: { jobId: "j1", jobOwnerId: "cust", ownerId: "w1", status: "pending", amount: 500 } },
      users: { cust: { idVerified: true, idMethod: "stripe_identity" }, w1: COMPLETE },
      jobs: { j1: job },
    });
    const stripe = fakeStripe();
    await assert.rejects(preparePaymentIntent({ db, stripe, uid: "cust", offerId: "o1" }), (error) => {
      assert.equal(error.status, 409);
      assert.equal(error.code, ["succeeded", "processing"].includes(job.paymentStatus) ? "already_paid" : "job_taken");
      return true;
    });
    assert.equal(stripe.calls.create.length, 0, "no PaymentIntent may be created");
  }
  assert.match(JOB_TAKEN_MESSAGE, /redan tagits/);
});

test("jobIsTakenFor lets the holder through and open jobs", () => {
  assert.equal(jobIsTakenFor(null, "w1"), false);
  assert.equal(jobIsTakenFor({ status: "open" }, "w1"), false);
  assert.equal(jobIsTakenFor({ status: "open", workerId: "w1", paymentStatus: "requires_payment" }, "w1"), false);
  assert.equal(jobIsTakenFor({ status: "open", workerId: "w2", paymentStatus: "requires_payment" }, "w1"), false);
  assert.equal(jobIsTakenFor({ status: "assigned", workerId: "w1" }, "w1"), false);
  assert.equal(jobIsTakenFor({ status: "assigned", workerId: "w2" }, "w1"), true);
});
