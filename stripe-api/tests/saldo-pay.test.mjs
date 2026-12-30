import assert from "node:assert/strict";
import test from "node:test";
import { fakeDb } from "./fakes.mjs";
import { payWithSaldo, saldoQuote } from "../lib/saldo-pay.js";
import { transferJob } from "../lib/payouts.js";
import { shouldApplyPaymentUpdate } from "../lib/stripe-events.js";

function setup({ balance = 100000, jobs = 1 } = {}) {
  const seed = {
    users: {
      cust: { uid: "cust", status: "active", idVerified: true, idMethod: "stripe_identity", ageBand: "adult", stripeAccountId: "acct_cust", stripeOnboardingStatus: "complete" },
      worker: { uid: "worker", status: "active", idVerified: true, idMethod: "stripe_identity", ageBand: "adult", stripeAccountId: "acct_worker", stripeOnboardingStatus: "complete" },
    },
    jobs: {}, offers: {},
  };
  for (let i = 1; i <= jobs; i++) {
    seed.jobs["j" + i] = { ownerId: "cust", status: "open", title: "Städning", ...(i === 1 ? { paymentIntentId: "pi_1", paymentStatus: "requires_payment", workerId: "worker", offerId: "o1" } : {}) };
    seed.offers["o" + i] = { ownerId: "worker", jobId: "j" + i, jobOwnerId: "cust", amount: 500, status: "pending", ...(i === 1 ? { paymentIntentId: "pi_1", paymentStatus: "requires_payment" } : {}) };
  }
  const db = fakeDb(seed);
  let queue = Promise.resolve();
  const run = db.runTransaction;
  db.runTransaction = (fn) => {
    const result = queue.then(() => run(fn));
    queue = result.catch(() => undefined);
    return result;
  };
  const state = { balance, charges: [], transfers: [], card: { id: "pi_1", status: "requires_payment_method" }, byKey: new Map(), mode: "" };
  const stripe = {
    accounts: { retrieve: async (id) => ({ id, country: "SE", default_currency: "sek", type: "express", controller: { losses: { payments: "application" } } }) },
    balance: { retrieve: async () => ({ available: [{ currency: "sek", amount: state.balance }], pending: [{ currency: "sek", amount: 1000000 }] }) },
    paymentIntents: {
      retrieve: async () => ({ ...state.card }),
      cancel: async () => { state.card.status = "canceled"; return { ...state.card }; },
    },
    charges: {
      create: async (params, { idempotencyKey }) => {
        if (state.byKey.has(idempotencyKey)) return state.byKey.get(idempotencyKey);
        if (state.mode === "declined") throw Object.assign(new Error("declined"), { statusCode: 402 });
        const charge = { id: "py_" + (state.charges.length + 1), status: "succeeded", ...params };
        state.balance -= params.amount;
        state.charges.push(charge);
        state.byKey.set(idempotencyKey, charge);
        if (state.mode === "timeout") {
          state.mode = "";
          throw new Error("connection lost");
        }
        return charge;
      },
      retrieve: async (id) => state.charges.find((c) => c.id === id),
    },
    transfers: { create: async (params) => { const t = { id: "tr_1", ...params }; state.transfers.push(t); return t; } },
  };
  const pay = (offer = "o1", extra = {}) => payWithSaldo({ db, stripe, uid: "cust", offerId: offer, consent: true, enabled: true, sideEffects: false, ...extra });
  return { db, stripe, state, pay };
}

test("Saldo is hidden and refused by default", async () => {
  const previous = process.env.SALDO_PAY_ENABLED;
  delete process.env.SALDO_PAY_ENABLED;
  try {
    const { db, stripe, state } = setup();
    assert.equal((await saldoQuote({ db, stripe, uid: "cust", offerId: "o1" })).available, false);
    await assert.rejects(payWithSaldo({ db, stripe, uid: "cust", offerId: "o1", consent: true, sideEffects: false }), /inte tillgänglig/);
    assert.equal(state.charges.length, 0);
  } finally {
    if (previous !== undefined) process.env.SALDO_PAY_ENABLED = previous;
  }
});

test("only withdrawable Saldo covering the full amount is offered", async () => {
  const low = setup({ balance: 54999 });
  assert.equal((await saldoQuote({ db: low.db, stripe: low.stripe, uid: "cust", offerId: "o1", enabled: true })).available, false);
  await assert.rejects(low.pay(), /räcker inte/);
  const ok = setup({ balance: 55000 });
  const q = await saldoQuote({ db: ok.db, stripe: ok.stripe, uid: "cust", offerId: "o1", enabled: true });
  assert.equal(q.available, true);
  assert.equal(q.totalOre, 55000);
  await assert.rejects(ok.pay("o1", { uid: "worker" }), /Bara kunden/);
  await assert.rejects(ok.pay("o1", { consent: false }), /Godkänn/);
});

test("Saldo payment cancels the card payment, debits once and schedules the normal payout", async () => {
  const { db, stripe, state, pay } = setup();
  const result = await pay();
  assert.equal(result.paid, true);
  assert.equal(state.card.status, "canceled");
  assert.equal(state.charges.length, 1);
  assert.equal(state.charges[0].source, "acct_cust");
  const job = db.raw("jobs", "j1");
  assert.equal(job.paymentStatus, "succeeded");
  assert.equal(job.paymentMethod, "saldo");
  assert.equal(job.payoutStatus, "scheduled");
  assert.equal(db.raw("offers", "o1").status, "accepted");
  assert.equal((await pay()).duplicate, true);
  assert.equal(state.charges.length, 1);
  await transferJob(stripe, db, "j1");
  assert.equal(state.transfers.length, 1);
  assert.equal(state.transfers[0].destination, "acct_worker");
  assert.equal(state.transfers[0].amount, 50000);
  assert.equal(shouldApplyPaymentUpdate(db.raw("jobs", "j1"), "pi_1", "failed"), false);
});

test("concurrent payments cannot double-spend the same Saldo", async () => {
  const { db, state, pay } = setup({ balance: 55000, jobs: 2 });
  const results = await Promise.allSettled([pay("o1"), pay("o1"), pay("o2")]);
  assert.equal(state.charges.length, 1);
  assert.equal(state.balance, 0);
  assert.ok(results.some((r) => r.status === "fulfilled"));
  assert.equal(db.raw("walletLocks", "cust").token, "");
});

test("an already paid card payment is never charged again from Saldo", async () => {
  const { state, pay } = setup();
  state.card.status = "succeeded";
  await assert.rejects(pay(), /redan betald|redan betalt/);
  assert.equal(state.charges.length, 0);
});

test("balance is checked again on the server before debiting", async () => {
  const { db, stripe, state, pay } = setup();
  let reads = 0;
  stripe.balance.retrieve = async () => ({ available: [{ currency: "sek", amount: ++reads === 1 ? 100000 : 100 }] });
  await assert.rejects(pay(), /räcker inte/);
  assert.equal(state.charges.length, 0);
  assert.equal(db.raw("jobs", "j1").status, "open");
  assert.equal(db.raw("jobs", "j1").paymentStatus, "canceled");
  assert.equal(db.raw("walletLocks", "cust").token, "");
});

test("a declined debit releases the mission; an uncertain debit is retried idempotently", async () => {
  const declined = setup();
  declined.state.mode = "declined";
  await assert.rejects(declined.pay(), /gick inte igenom/);
  assert.equal(declined.db.raw("saldoPayments", "j1").status, "failed");
  declined.state.mode = "";
  assert.equal((await declined.pay()).paid, true);

  const timeout = setup();
  timeout.state.mode = "timeout";
  await assert.rejects(timeout.pay(), /behandlas/);
  assert.equal(timeout.state.charges.length, 1);
  assert.ok(timeout.db.raw("walletLocks", "cust").token);
  assert.equal((await timeout.pay()).paid, true);
  assert.equal(timeout.state.charges.length, 1);
  assert.equal(timeout.db.raw("walletLocks", "cust").token, "");
});

test("archived missions and under-18 helpers cannot be paid with Saldo", async () => {
  const archived = setup();
  await archived.db.collection("jobs").doc("j1").set({ status: "archived" }, { merge: true });
  await assert.rejects(archived.pay(), /kan inte betalas/);
  assert.equal(archived.state.charges.length, 0);

  const minor = setup();
  await minor.db.collection("users").doc("worker").set({ ageBand: "under_18", adultVerified: false }, { merge: true });
  await assert.rejects(minor.pay());
  assert.equal(minor.state.charges.length, 0);
});
