import assert from "node:assert/strict";
import { test } from "node:test";
import {
  connectStatusFromAccount,
  ensureConnectAccount,
  isMissingAccountError,
  onboardingLink,
  refreshConnectStatus,
} from "../lib/connect-account.js";
import { preparePaymentIntent } from "../lib/checkout.js";
import { fakeDb, fakeStripe } from "./fakes.mjs";

const missing = () => Object.assign(new Error("No such account: 'acct_test_old'"), { code: "resource_missing", statusCode: 404 });

function connectStripe(accounts = {}, base = fakeStripe()) {
  const links = [];
  return {
    ...base,
    links,
    accounts: {
      async retrieve(id) {
        if (!accounts[id]) throw missing();
        return { id, ...accounts[id] };
      },
    },
    accountLinks: {
      async create(params) {
        links.push(params);
        return { url: `https://connect.stripe.com/setup/e/${params.account}` };
      },
    },
  };
}

function fakeV2() {
  const calls = [];
  let n = 0;
  const fn = async (method, path, body) => {
    calls.push({ method, path, body });
    return { id: `acct_live_new_${++n}` };
  };
  fn.calls = calls;
  return fn;
}

const ACTIVE = { capabilities: { transfers: "active" }, requirements: { currently_due: [], disabled_reason: null }, metadata: { velioUid: "w1" } };

test("isMissingAccountError only matches definitive not-found errors", () => {
  assert.equal(isMissingAccountError(missing()), true);
  assert.equal(isMissingAccountError({ code: "account_invalid", message: "x" }), true);
  assert.equal(isMissingAccountError(new Error("The provided key does not have access to account 'acct_1' (or that account does not exist).")), true);
  assert.equal(isMissingAccountError(Object.assign(new Error("Connection error"), { statusCode: 500 })), false);
  assert.equal(isMissingAccountError(Object.assign(new Error("Rate limited"), { statusCode: 429 })), false);
  assert.equal(isMissingAccountError(Object.assign(new Error("Application access to account revoked"), { statusCode: 403 })), true);
});

test("connectStatusFromAccount maps v1 and v2 shapes", () => {
  assert.deepEqual(connectStatusFromAccount(ACTIVE), { stripeOnboardingStatus: "complete", stripeAccountState: "enabled", stripeRequirements: [] });
  const v2 = { configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status: "active" } } } } } };
  assert.equal(connectStatusFromAccount(v2).stripeOnboardingStatus, "complete");
  const due = { capabilities: { transfers: "inactive" }, requirements: { currently_due: ["external_account"], disabled_reason: "requirements.past_due" } };
  assert.deepEqual(connectStatusFromAccount(due), { stripeOnboardingStatus: "pending", stripeAccountState: "restricted", stripeRequirements: ["external_account"] });
  const rejected = { requirements: { disabled_reason: "rejected.fraud" } };
  assert.equal(connectStatusFromAccount(rejected).stripeAccountState, "rejected");
  // A brand-new account waiting for onboarding is pending, not "rejected".
  assert.equal(connectStatusFromAccount({ requirements: { disabled_reason: "requirements.pending_verification" } }).stripeAccountState, "pending");
});

test("stale test-mode account under live keys is replaced with a fresh account", async () => {
  const db = fakeDb({ users: { w1: { uid: "w1", stripeAccountId: "acct_test_old", stripeOnboardingStatus: "pending" } } });
  const stripe = connectStripe({});
  const v2 = fakeV2();
  const out = await ensureConnectAccount({ db, stripe, stripeV2: v2, user: { uid: "w1", email: "w@example.se" } });
  assert.equal(out.replaced, true);
  assert.equal(out.accountId, "acct_live_new_1");
  assert.equal(v2.calls.length, 1);
  assert.equal(v2.calls[0].body.metadata.velioUid, "w1");
  const saved = db.raw("users", "w1");
  assert.equal(saved.stripeAccountId, "acct_live_new_1");
  assert.equal(saved.stripeOnboardingStatus, "pending");
  assert.equal("stripeEntityType" in saved, false, "must not write fields the users rules reject");
});

test("existing account in the active mode is reused, never recreated", async () => {
  const db = fakeDb({ users: { w1: { uid: "w1", stripeAccountId: "acct_ok" } } });
  const v2 = fakeV2();
  const out = await ensureConnectAccount({ db, stripe: connectStripe({ acct_ok: ACTIVE }), stripeV2: v2, user: { uid: "w1" } });
  assert.equal(out.replaced, false);
  assert.equal(out.accountId, "acct_ok");
  assert.equal(v2.calls.length, 0);
});

test("a temporary Stripe error never wipes the stored account", async () => {
  const db = fakeDb({ users: { w1: { uid: "w1", stripeAccountId: "acct_ok" } } });
  const stripe = connectStripe({});
  stripe.accounts.retrieve = async () => {
    throw Object.assign(new Error("Connection error"), { statusCode: 500 });
  };
  const v2 = fakeV2();
  await assert.rejects(ensureConnectAccount({ db, stripe, stripeV2: v2, user: { uid: "w1" } }));
  assert.equal(v2.calls.length, 0);
  assert.equal(db.raw("users", "w1").stripeAccountId, "acct_ok");
});

test("refreshConnectStatus syncs a finished onboarding to Firestore", async () => {
  const db = fakeDb({ users: { w1: { uid: "w1", stripeAccountId: "acct_ok", stripeOnboardingStatus: "pending" } } });
  const out = await refreshConnectStatus({ db, stripe: connectStripe({ acct_ok: ACTIVE }), uid: "w1" });
  assert.equal(out.stripeOnboardingStatus, "complete");
  assert.equal(db.raw("users", "w1").stripeOnboardingStatus, "complete");
  assert.equal(db.raw("users", "w1").stripeAccountState, "enabled");
});

test("onboarding link returns to velio.nu", async () => {
  const stripe = connectStripe({ acct_ok: ACTIVE });
  const url = await onboardingLink({ stripe, accountId: "acct_ok" });
  assert.match(url, /^https:\/\/connect\.stripe\.com\//);
  assert.equal(stripe.links[0].return_url, "https://velio.nu/?connect=klar");
  assert.equal(stripe.links[0].refresh_url, "https://velio.nu/?connect=igen");
  assert.equal(stripe.links[0].type, "account_onboarding");
});

test("checkout re-checks Stripe when the stored worker status is stale (missed webhook)", async () => {
  const db = fakeDb({
    offers: { o1: { jobId: "j1", jobOwnerId: "cust", ownerId: "w1", status: "accepted", amount: 500 } },
    users: { cust: { idVerified: true, idMethod: "stripe_identity" }, w1: { uid: "w1", stripeAccountId: "acct_ok", stripeOnboardingStatus: "pending" } },
    jobs: { j1: { ownerId: "cust", status: "open" } },
  });
  const stripe = connectStripe({ acct_ok: ACTIVE });
  const out = await preparePaymentIntent({ db, stripe, uid: "cust", offerId: "o1" });
  assert.equal(out.amount, 55000);
  assert.equal(db.raw("users", "w1").stripeOnboardingStatus, "complete");
  assert.equal(stripe.calls.createOpts[0].idempotencyKey, "pi:o1:55000");
});

test("enskild firma opens an individual Connect account, aktiebolag opens a company", async () => {
  const enskild = fakeDb({ users: { w1: { uid: "w1", accountType: "business", companyForm: "enskild_firma", orgNumber: "900101-1239" } } });
  const enskildV2 = fakeV2();
  const enskildOut = await ensureConnectAccount({
    db: enskild,
    stripe: connectStripe({}),
    stripeV2: enskildV2,
    user: { uid: "w1", email: "ada@example.se", name: "Ada" },
  });
  assert.equal(enskildOut.entityType, "individual");
  assert.equal(enskildV2.calls[0].body.identity.entity_type, "individual");
  assert.equal(enskildV2.calls[0].body.metadata.velioCompanyForm, "enskild_firma");
  assert.equal("business_type" in enskildV2.calls[0].body, false);

  const bolag = fakeDb({ users: { w1: { uid: "w1", accountType: "business", companyForm: "aktiebolag", orgNumber: "556677-8899" } } });
  const bolagV2 = fakeV2();
  const bolagOut = await ensureConnectAccount({
    db: bolag,
    stripe: connectStripe({}),
    stripeV2: bolagV2,
    user: { uid: "w1", email: "bolag@example.se", name: "Bolaget" },
  });
  assert.equal(bolagOut.entityType, "company");
  assert.equal(bolagV2.calls[0].body.identity.entity_type, "company");
  assert.equal(bolagV2.calls[0].body.metadata.velioCompanyForm, "aktiebolag");
});

test("checkout still refuses when the worker's account is missing in the active mode", async () => {
  const db = fakeDb({
    offers: { o1: { jobId: "j1", jobOwnerId: "cust", ownerId: "w1", status: "accepted", amount: 500 } },
    users: { cust: { idVerified: true, idMethod: "stripe_identity" }, w1: { uid: "w1", stripeAccountId: "acct_test_old", stripeOnboardingStatus: "pending" } },
    jobs: { j1: { ownerId: "cust", status: "open" } },
  });
  const stripe = connectStripe({});
  await assert.rejects(preparePaymentIntent({ db, stripe, uid: "cust", offerId: "o1" }), (error) => {
    assert.equal(error.code, "worker_payouts_not_ready");
    return true;
  });
  assert.equal(stripe.calls.create.length, 0);
});
