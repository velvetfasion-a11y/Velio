import assert from "node:assert/strict";
import { test } from "node:test";
import { helperPayoutReady, syncPayoutReady } from "../lib/payout-ready.js";
import { offerPayoutReadiness, preparePaymentIntent } from "../lib/checkout.js";
import { fakeDb, fakeStripe } from "./fakes.mjs";

const COMPLETE = { stripeAccountId: "acct_ok", stripeOnboardingStatus: "complete", stripeAccountState: "enabled" };

test("helperPayoutReady mirrors the payment-start guard", () => {
  assert.equal(helperPayoutReady(COMPLETE), true);
  assert.equal(helperPayoutReady({ stripeAccountId: "acct_1", stripeOnboardingStatus: "pending" }), false);
  assert.equal(helperPayoutReady(null), false);
});

test("syncPayoutReady writes only the boolean to publicIdentity", async () => {
  const db = fakeDb({ publicIdentity: { w1: { shortName: "Velvet" } } });
  await syncPayoutReady(db, "w1", { stripeAccountId: "acct_1", stripeOnboardingStatus: "pending" });
  assert.deepEqual(db.raw("publicIdentity", "w1"), { shortName: "Velvet", payoutReady: false });
});

test("payout_ready answers booleans only for the customer's own offers", async () => {
  const db = fakeDb({
    offers: {
      o1: { jobId: "j1", jobOwnerId: "cust", ownerId: "w1", status: "pending", amount: 375 },
      o2: { jobId: "j2", jobOwnerId: "other", ownerId: "w1", status: "pending", amount: 375 },
      o3: { jobId: "j3", jobOwnerId: "cust", ownerId: "w2", status: "pending", amount: 375 },
    },
    users: { w1: { stripeAccountId: "acct_1", stripeOnboardingStatus: "pending" }, w2: COMPLETE },
  });
  const out = await offerPayoutReadiness({ db, stripe: {}, uid: "cust", offerIds: ["o1", "o2", "o3"] });
  assert.deepEqual(out, { offers: { o1: false, o3: true } });
  assert.equal(db.raw("publicIdentity", "w1").payoutReady, false);
  assert.equal(db.raw("publicIdentity", "w2").payoutReady, true);
});

test("payment-start refuses a self-offer", async () => {
  const db = fakeDb({
    offers: { o1: { jobId: "j1", jobOwnerId: "cust", ownerId: "cust", status: "pending", amount: 375 } },
    users: { cust: { idVerified: true, idMethod: "stripe_identity", ...COMPLETE } },
    jobs: { j1: { ownerId: "cust", status: "open" } },
  });
  const stripe = fakeStripe();
  await assert.rejects(preparePaymentIntent({ db, stripe, uid: "cust", offerId: "o1" }), (error) => error.code === "self_offer" && error.status === 409);
  assert.equal(stripe.calls.create.length, 0);
});
