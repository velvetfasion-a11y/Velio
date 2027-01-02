import test from "node:test";
import assert from "node:assert/strict";
import { preparePaymentIntent } from "../lib/checkout.js";
import { prepareExtraChargePayment } from "../lib/extra-charges.js";
import { prepareTipPayment } from "../lib/tips.js";
import { MOBILE_PAYMENT_ELEMENT_CUSTOMER_SESSION_COMPONENTS, PAYMENT_ELEMENT_CUSTOMER_SESSION_COMPONENTS } from "../lib/customer.js";
import { fakeDb, fakeStripe } from "./fakes.mjs";

function seedOfferDb({ customerExtra = {}, offerExtra = {} } = {}) {
  return fakeDb({
    users: {
      cust1: {
        email: "julia@example.se",
        firstName: "Julia",
        lastName: "Rense",
        idVerified: true, idMethod: "stripe_identity",
        ...customerExtra,
      },
      work1: {
        stripeAccountId: "acct_worker_1",
        stripeOnboardingStatus: "complete",
        stripeChargesEnabled: true,
        stripePayoutsEnabled: true,
      },
    },
    jobs: {
      job1: { ownerId: "cust1", status: "open", title: "Städning" },
    },
    offers: {
      offer1: {
        jobId: "job1",
        jobOwnerId: "cust1",
        ownerId: "work1",
        amount: 500,
        status: "pending",
        ...offerExtra,
      },
    },
  });
}

test("preparePaymentIntent creates Stripe Customer + CustomerSession and keeps Klarna/Apple Pay/Card eligible in SEK", async () => {
  const db = seedOfferDb();
  const stripe = fakeStripe();

  const res = await preparePaymentIntent({ db, stripe, uid: "cust1", offerId: "offer1" });

  assert.equal(stripe.calls.customers.length, 1);
  assert.equal(stripe.calls.customers[0].params.email, "julia@example.se");
  assert.equal(stripe.calls.customers[0].params.name, "Julia Rense");
  assert.equal(stripe.calls.customers[0].params.metadata.firebaseUid, "cust1");
  assert.equal(stripe.calls.customers[0].opts?.idempotencyKey, "cus:cust1");

  const storedCustomerId = db.raw("users", "cust1")?.stripeCustomerId;
  assert.ok(storedCustomerId, "stripeCustomerId should be persisted on users/{uid}");

  assert.equal(stripe.calls.customerSessions.length, 1);
  assert.equal(stripe.calls.customerSessions[0].customer, storedCustomerId);
  assert.deepEqual(stripe.calls.customerSessions[0].components, PAYMENT_ELEMENT_CUSTOMER_SESSION_COMPONENTS);

  assert.equal(stripe.calls.create.length, 1);
  const pi = stripe.calls.create[0];
  assert.equal(pi.currency, "sek");
  assert.equal(pi.customer, storedCustomerId);
  assert.deepEqual(pi.automatic_payment_methods, { enabled: true });
  // Top-level setup_future_usage would hide Klarna in SEK; saved cards must use CustomerSession instead.
  assert.equal(pi.setup_future_usage, undefined);

  assert.ok(res.clientSecret);
  assert.ok(res.customerSessionClientSecret?.startsWith(`cuss_${storedCustomerId}_secret_`));
});

test("preparePaymentIntent reuses stored stripeCustomerId and attaches customer to legacy reusable PaymentIntent", async () => {
  const db = seedOfferDb({
    customerExtra: { stripeCustomerId: "cus_existing_99" },
    offerExtra: { paymentIntentId: "pi_legacy", paymentStatus: "requires_payment" },
  });
  const stripe = fakeStripe({
    intents: {
      pi_legacy: {
        id: "pi_legacy",
        client_secret: "pi_legacy_secret",
        status: "requires_payment_method",
        amount: 55000,
        currency: "sek",
      },
    },
  });

  const res = await preparePaymentIntent({ db, stripe, uid: "cust1", offerId: "offer1" });

  assert.equal(stripe.calls.customers.length, 0, "should not create a duplicate Customer");
  assert.equal(stripe.calls.create.length, 0, "should reuse existing PaymentIntent");
  assert.equal(stripe.calls.update.length, 1, "should attach customer to legacy unpaid PaymentIntent");
  assert.deepEqual(stripe.calls.update[0], { id: "pi_legacy", params: { customer: "cus_existing_99" } });
  assert.equal(res.paymentIntentId, "pi_legacy");
  assert.ok(res.customerSessionClientSecret?.startsWith("cuss_cus_existing_99_secret_"));
});

test("stale stripeCustomerId (resource_missing) automatically recreates Customer and CustomerSession", async () => {
  const db = seedOfferDb({ customerExtra: { stripeCustomerId: "cus_deleted_old" } });
  const stripe = fakeStripe({ missingCustomers: ["cus_deleted_old"] });

  const res = await preparePaymentIntent({ db, stripe, uid: "cust1", offerId: "offer1" });

  assert.equal(stripe.calls.customers.length, 1);
  const newId = db.raw("users", "cust1")?.stripeCustomerId;
  assert.notEqual(newId, "cus_deleted_old");
  assert.equal(stripe.calls.create[0].customer, newId);
  assert.ok(res.customerSessionClientSecret?.startsWith(`cuss_${newId}_secret_`));
});

test("prepareExtraChargePayment and prepareTipPayment attach customer and return customerSessionClientSecret", async () => {
  const db = fakeDb({
    users: {
      cust1: { email: "julia@example.se", idVerified: true, idMethod: "stripe_identity", stripeCustomerId: "cus_saved_1" },
      work1: { stripeAccountId: "acct_worker_1", stripeOnboardingStatus: "complete", stripePayoutsEnabled: true },
    },
    jobs: {
      jobExtra: { ownerId: "cust1", workerId: "work1", status: "assigned", paymentStatus: "succeeded" },
      jobTip: { ownerId: "cust1", workerId: "work1", status: "completed", paymentStatus: "succeeded" },
    },
    "jobs/jobExtra/extraCharges": {
      ex1: { customerId: "cust1", workerId: "work1", status: "pending", amount: 200, reason: "Extra material" },
    },
  });
  const stripe = fakeStripe();

  const extraRes = await prepareExtraChargePayment({ db, stripe, uid: "cust1", jobId: "jobExtra", extraId: "ex1" });
  assert.equal(stripe.calls.create[0].customer, "cus_saved_1");
  assert.equal(stripe.calls.create[0].setup_future_usage, undefined);
  assert.ok(extraRes.customerSessionClientSecret?.startsWith("cuss_cus_saved_1_secret_"));

  const tipRes = await prepareTipPayment({
    db,
    stripe,
    uid: "cust1",
    jobId: "jobTip",
    amountSek: 50,
    requestId: "tipreq_12345678",
    env: { TIPS_ENABLED: "on" },
  });
  assert.equal(stripe.calls.create[1].customer, "cus_saved_1");
  assert.equal(stripe.calls.create[1].setup_future_usage, undefined);
  assert.ok(tipRes.customerSessionClientSecret?.startsWith("cuss_cus_saved_1_secret_"));
});

test("preparePaymentIntent with platform='ios' uses mobile_payment_element CustomerSession and returns customerId", async () => {
  const db = seedOfferDb();
  const stripe = fakeStripe();

  const res = await preparePaymentIntent({ db, stripe, uid: "cust1", offerId: "offer1", platform: "ios" });

  const storedCustomerId = db.raw("users", "cust1")?.stripeCustomerId;
  assert.ok(storedCustomerId);
  assert.equal(res.customerId, storedCustomerId);
  assert.equal(stripe.calls.customerSessions.length, 1);
  assert.deepEqual(stripe.calls.customerSessions[0].components, MOBILE_PAYMENT_ELEMENT_CUSTOMER_SESSION_COMPONENTS);
  assert.ok(res.customerSessionClientSecret?.startsWith(`cuss_${storedCustomerId}_secret_`));
});
