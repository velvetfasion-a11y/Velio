import assert from "node:assert/strict";
import { test } from "node:test";
import { instantFeeSek, createWithdrawal, manageLink, pickPayoutAccount, planWithdrawal, walletBalance } from "../lib/wallet.js";
import { fakeDb } from "./fakes.mjs";

const COMPLETE = { capabilities: { transfers: "active" }, requirements: { currently_due: [] } };

function walletStripe({ available = 250000, pending = 64000, account = COMPLETE, externals = [{ object: "bank_account", last4: "4321", bank_name: "Nordea", default_for_currency: true }], failPayout = null, failDebit = null } = {}) {
  const calls = { payouts: [], balance: [], updates: [], debits: [] };
  let n = 0;
  return {
    calls,
    balance: {
      async retrieve(opts) {
        calls.balance.push(opts);
        return { available: [{ amount: available, currency: "sek" }, { amount: 999, currency: "eur" }], pending: [{ amount: pending, currency: "sek" }] };
      },
    },
    accounts: {
      async retrieve(id) {
        return { id, settings: { payouts: { schedule: { interval: "daily" } } }, ...account };
      },
      async listExternalAccounts() {
        return { data: externals };
      },
      async update(id, params) {
        calls.updates.push({ id, params });
        return { id };
      },
    },
    charges: {
      async create(params, opts) {
        if (failDebit) throw failDebit;
        calls.debits.push({ params, opts });
        return { id: "py_fee_" + calls.debits.length, object: "payment", ...params };
      },
    },
    payouts: {
      async create(params, opts) {
        if (failPayout) throw failPayout;
        calls.payouts.push({ params, opts });
        return { id: `po_${++n}`, status: "pending", arrival_date: 1800000000, ...params };
      },
    },
  };
}

const seed = () => fakeDb({ users: { w1: { stripeAccountId: "acct_1" } } });

test("planWithdrawal: standard is free, instant costs 15 kr + 1,5 % rounded-up, taken from the amount", () => {
  assert.deepEqual(planWithdrawal({ amountSek: 500, method: "standard" }), { method: "standard", grossOre: 50000, feeOre: 0, netOre: 50000 });
  // 15 + 7,50 = 22,50 -> 23 kr
  assert.deepEqual(planWithdrawal({ amountSek: 500, method: "instant" }), { method: "instant", grossOre: 50000, feeOre: 2300, netOre: 47700 });
});

test("instant fee always covers Stripe's cost (1,25 % of the payout + 5 kr) and matches the app formula", async () => {
  const { instantPayoutFee } = await import("../../src/lib/velio/wallet.ts");
  const rows = [];
  for (const amount of [20, 50, 100, 500, 1000, 2000, 9999, 10000, 50000]) {
    const plan = planWithdrawal({ amountSek: amount, method: "instant" });
    const fee = plan.feeOre / 100;
    assert.equal(fee, instantFeeSek(amount));
    assert.equal(fee, instantPayoutFee(amount), "app shows the fee the server deducts");
    assert.equal(fee, Math.ceil(fee), "whole kronor");
    const net = plan.netOre / 100;
    // Stripe: 0,25 % + 5 kr per payout + 1 % Instant Payouts (on the payout sent) + 1,4 % Account Debit on the fee.
    const payoutCost = 5 + 0.0125 * net;
    const debitCost = 0.014 * fee;
    const cost = payoutCost + debitCost;
    // Conservative bound: percentages on the gross withdrawal instead of the payout sent.
    const costGross = 5 + 0.0125 * amount + debitCost;
    assert.ok(fee - costGross >= 0, amount + ": fee " + fee + " < cost " + costGross);
    rows.push({ amount, fee, payoutCost: +payoutCost.toFixed(3), debitCost: +debitCost.toFixed(3), stripeCost: +cost.toFixed(3), margin: +(fee - cost).toFixed(3), marginGross: +(fee - costGross).toFixed(3) });
  }
  console.table(rows);
  for (let amount = 1; amount <= 1_000_000; amount++) {
    const fee = instantFeeSek(amount);
    assert.ok(fee - (5 + 0.0125 * amount + 0.014 * fee) >= 0, String(amount));
    assert.equal(fee, instantPayoutFee(amount));
  }
});

test("planWithdrawal rejects bad amounts, tiny instant amounts and unknown methods", () => {
  for (const amountSek of [0, -5, 1.5, "abc", undefined, 2_000_000]) assert.throws(() => planWithdrawal({ amountSek, method: "standard" }), /belopp|stort/i);
  assert.throws(() => planWithdrawal({ amountSek: 16, method: "instant" }), /avgiften/); // fee 16 kr
  assert.equal(planWithdrawal({ amountSek: 17, method: "instant" }).netOre, 100);
  assert.throws(() => planWithdrawal({ amountSek: 100, method: "fast" }), /Välj/);
});

test("pickPayoutAccount prefers the default account and reports card or bank", () => {
  assert.deepEqual(pickPayoutAccount([{ object: "card", last4: "1111", brand: "Visa" }, { object: "bank_account", last4: "4321", bank_name: "Nordea", default_for_currency: true }]), { last4: "4321", kind: "bank", bankName: "Nordea" });
  assert.equal(pickPayoutAccount([{ object: "card", last4: "1111", brand: "Visa" }]).kind, "card");
  assert.deepEqual(pickPayoutAccount([]), { last4: "", kind: "", bankName: "" });
});

test("walletBalance: not connected returns zero and no Stripe balance call", async () => {
  const stripe = walletStripe({ account: { capabilities: { transfers: "inactive" }, requirements: { currently_due: ["external_account"] } } });
  const out = await walletBalance({ db: seed(), stripe, uid: "w1" });
  assert.equal(out.connected, false);
  assert.equal(out.onboardingStatus, "pending");
  assert.equal(out.available, 0);
  assert.equal(stripe.calls.balance.length, 0);
});

test("walletBalance: no account at all is 'none'", async () => {
  const out = await walletBalance({ db: fakeDb({ users: { w1: {} } }), stripe: walletStripe(), uid: "w1" });
  assert.equal(out.onboardingStatus, "none");
  assert.equal(out.connected, false);
});

test("walletBalance: connected sums SEK only, floors to kr, returns last 4 and switches payouts to manual", async () => {
  const stripe = walletStripe({ available: 250099 });
  const out = await walletBalance({ db: seed(), stripe, uid: "w1" });
  assert.equal(out.connected, true);
  assert.equal(out.available, 2500);
  assert.equal(out.pending, 640);
  assert.equal(out.last4, "4321");
  assert.equal(out.accountKind, "bank");
  assert.deepEqual(stripe.calls.balance[0], { stripeAccount: "acct_1" });
  assert.deepEqual(stripe.calls.updates, [{ id: "acct_1", params: { settings: { payouts: { schedule: { interval: "manual" } } } } }]);
});

test("createWithdrawal standard: pays the full amount on the connected account and records it", async () => {
  const stripe = walletStripe();
  const db = seed();
  const out = await createWithdrawal({ db, stripe, uid: "w1", amountSek: 1000, method: "standard", requestId: "req-1" });
  assert.deepEqual(stripe.calls.payouts[0].params, { amount: 100000, currency: "sek", method: "standard", metadata: { velioUid: "w1", grossOre: "100000", feeOre: "0" } });
  assert.deepEqual(stripe.calls.payouts[0].opts, { stripeAccount: "acct_1", idempotencyKey: "withdraw:w1:req-1" });
  assert.deepEqual({ amount: out.amount, fee: out.fee, net: out.net }, { amount: 1000, fee: 0, net: 1000 });
  const saved = db.raw("payouts", out.payoutId);
  assert.equal(saved.ownerId, "w1");
  assert.equal(saved.kind, "withdrawal");
  assert.equal(saved.amount, 100000);
});

test("createWithdrawal instant: sends the amount minus the 15 kr + 1,5 % fee instantly", async () => {
  const stripe = walletStripe();
  const out = await createWithdrawal({ db: seed(), stripe, uid: "w1", amountSek: 1000, method: "instant", requestId: "req-2" });
  // 15 + 15 = 30 kr
  assert.equal(stripe.calls.payouts[0].params.amount, 97000);
  assert.equal(stripe.calls.payouts[0].params.method, "instant");
  assert.deepEqual({ amount: out.amount, fee: out.fee, net: out.net }, { amount: 1000, fee: 30, net: 970 });
});

test("createWithdrawal refuses more than available, an unconnected account and a missing requestId", async () => {
  const stripe = walletStripe({ available: 50000 });
  await assert.rejects(createWithdrawal({ db: seed(), stripe, uid: "w1", amountSek: 501, method: "standard", requestId: "r" }), (e) => e.status === 409 && /högre/.test(e.message));
  await assert.rejects(createWithdrawal({ db: seed(), stripe, uid: "w1", amountSek: 100, method: "standard", requestId: "" }), /requestId/);
  const pending = walletStripe({ account: { capabilities: { transfers: "inactive" } } });
  await assert.rejects(createWithdrawal({ db: seed(), stripe: pending, uid: "w1", amountSek: 100, method: "standard", requestId: "r" }), (e) => e.status === 409 && /Koppla/.test(e.message));
  assert.equal(stripe.calls.payouts.length + pending.calls.payouts.length, 0);
});

test("createWithdrawal: an instant payout Stripe refuses becomes a clear Swedish message and nothing is recorded", async () => {
  const stripe = walletStripe({ failPayout: new Error("Instant payouts are not supported for this external account") });
  const db = seed();
  await assert.rejects(createWithdrawal({ db, stripe, uid: "w1", amountSek: 500, method: "instant", requestId: "r3" }), (e) => e.status === 409 && /betalkort/.test(e.message));
  assert.equal(db.raw("payouts", "po_1"), undefined);
});

test("manageLink returns the Stripe dashboard link and refuses without an account", async () => {
  const stripe = walletStripe();
  stripe.accounts.createLoginLink = async (id) => ({ url: `https://connect.stripe.com/express/${id}` });
  assert.deepEqual(await manageLink({ db: seed(), stripe, uid: "w1" }), { url: "https://connect.stripe.com/express/acct_1" });
  await assert.rejects(manageLink({ db: fakeDb({ users: { w1: {} } }), stripe, uid: "w1" }), (e) => e.status === 409);
});

test("createWithdrawal instant: pulls the fee to the platform with an Account Debit, idempotently", async () => {
  const stripe = walletStripe();
  const db = seed();
  const out = await createWithdrawal({ db, stripe, uid: "w1", amountSek: 1000, method: "instant", requestId: "req-9" });
  assert.equal(stripe.calls.debits.length, 1);
  assert.deepEqual(stripe.calls.debits[0].params, {
    amount: 3000,
    currency: "sek",
    source: "acct_1",
    description: "VELIO avgift direktutbetalning",
    metadata: { velioUid: "w1", payoutId: out.payoutId, kind: "instant_payout_fee" },
  });
  assert.deepEqual(stripe.calls.debits[0].opts, { idempotencyKey: "instant-fee:w1:req-9" });
  assert.equal(out.feeStatus, "collected");
  const saved = db.raw("payouts", out.payoutId);
  assert.equal(saved.feeStatus, "collected");
  assert.equal(saved.feePaymentId, "py_fee_1");
  assert.equal(saved.feeOre, 3000);
  assert.equal(saved.netOre, 97000);
});

test("createWithdrawal standard: no fee, no Account Debit", async () => {
  const stripe = walletStripe();
  const out = await createWithdrawal({ db: seed(), stripe, uid: "w1", amountSek: 400, method: "standard", requestId: "req-10" });
  assert.equal(stripe.calls.debits.length, 0);
  assert.equal(out.feeStatus, "none");
});

test("createWithdrawal instant: a failed fee debit keeps the payout, records feeStatus failed and raises an alert", async () => {
  const stripe = walletStripe({ failDebit: new Error("debits not enabled") });
  const db = seed();
  const out = await createWithdrawal({ db, stripe, uid: "w1", amountSek: 500, method: "instant", requestId: "req-11" });
  assert.equal(stripe.calls.payouts.length, 1);
  assert.equal(out.feeStatus, "failed");
  assert.equal(db.raw("payouts", out.payoutId).feeStatus, "failed");
  assert.ok(db.raw("alerts", "instant_fee_failed:" + out.payoutId), "alert written");
});

test("createWithdrawal instant: a refused instant payout takes no fee", async () => {
  const stripe = walletStripe({ failPayout: new Error("Instant payouts are not supported for this external account") });
  await assert.rejects(createWithdrawal({ db: seed(), stripe, uid: "w1", amountSek: 500, method: "instant", requestId: "r12" }));
  assert.equal(stripe.calls.debits.length, 0);
});
