import assert from "node:assert/strict";
import { test } from "node:test";
import { RELEASE_HOLD_MS, WITHDRAW_LOCK_MESSAGE, schedulePayoutOnPayment, releaseDuePayouts } from "../lib/payouts.js";
import { createWithdrawal, walletBalance } from "../lib/wallet.js";
import { reportJobProblem } from "../lib/problem-report.js";
import { fakeDb, fakeStripe } from "./fakes.mjs";

const NOW = Date.UTC(2026, 11, 30, 8);
const intents = { pi_1: { id: "pi_1", status: "succeeded", amount: 55000, amount_received: 55000, latest_charge: "ch_1" } };
const base = (extra = {}) => ({
  ownerId: "cust", workerId: "w1", offerId: "o1", paymentIntentId: "pi_1", paymentStatus: "succeeded",
  amountOre: 55000, workOre: 50000, status: "assigned", ...extra,
});

function stripeWith({ startAvailable = 0 } = {}) {
  const s = fakeStripe({ intents });
  let available = startAvailable;
  const payouts = [];
  const origCreate = s.transfers.create.bind(s.transfers);
  s.transfers.create = async (params, opts) => {
    const out = await origCreate(params, opts);
    available += params.amount;
    return out;
  };
  s.balance = { async retrieve() { return { available: [{ amount: available, currency: "sek" }], pending: [] }; } };
  s.accounts = {
    async retrieve(id) { return { id, capabilities: { transfers: "active" }, requirements: { currently_due: [] }, settings: { payouts: { schedule: { interval: "manual" } } } }; },
    async listExternalAccounts() { return { data: [{ object: "bank_account", last4: "4321", default_for_currency: true }] }; },
    async update() {},
  };
  s.payouts = { async create(params) { payouts.push(params); return { id: "po_" + payouts.length, status: "pending" }; } };
  s.charges = { async create() { return { id: "py_fee" }; } };
  s.payoutCalls = payouts;
  return s;
}

async function paidJob(db, id, now = NOW) {
  await schedulePayoutOnPayment(db, id, { now, current: db.raw("jobs", id), jobPatch: { paymentStatus: "succeeded" } });
}

test("Saldo shows the worker amount immediately after the customer pays; it is locked for 30 minutes", async () => {
  const db = fakeDb({ users: { w1: { stripeAccountId: "acct_w1" } }, jobs: { j1: base() } });
  const stripe = stripeWith();
  await paidJob(db, "j1");
  const bal = await walletBalance({ db, stripe, uid: "w1", now: NOW + 60_000 });
  assert.equal(bal.available, 0);
  assert.equal(bal.credited, 500);
  assert.equal(bal.balance, 500);
  assert.equal(bal.locked, 500);
  assert.equal(bal.lockedUntil, NOW + RELEASE_HOLD_MS);
  assert.equal(stripe.calls.transfers.length, 0);
});

test("withdrawal before 30 minutes is refused with the security message; allowed at 30 minutes; no double transfer", async () => {
  const db = fakeDb({ users: { w1: { stripeAccountId: "acct_w1" } }, jobs: { j1: base() } });
  const stripe = stripeWith();
  await paidJob(db, "j1");
  await assert.rejects(
    createWithdrawal({ db, stripe, uid: "w1", amountSek: 500, method: "standard", requestId: "a", now: NOW + 10 * 60_000 }),
    (e) => e.status === 409 && e.message === "Av säkerhetsskäl kan beloppet tas ut efter 30 minuter.",
  );
  assert.equal(stripe.payoutCalls.length, 0);
  assert.equal(WITHDRAW_LOCK_MESSAGE, "Av säkerhetsskäl kan beloppet tas ut efter 30 minuter.");
  const wd = await createWithdrawal({ db, stripe, uid: "w1", amountSek: 500, method: "standard", requestId: "b", now: NOW + RELEASE_HOLD_MS });
  assert.equal(wd.amount, 500);
  assert.equal(stripe.calls.transfers.length, 1);
  const bal = await walletBalance({ db, stripe, uid: "w1", now: NOW + RELEASE_HOLD_MS + 1000 });
  assert.equal(bal.credited, 0);
  assert.equal(bal.locked, 0);
  assert.equal(bal.balance, 0 + bal.available);
  await releaseDuePayouts(NOW + RELEASE_HOLD_MS + 5000, { db, stripe });
  assert.equal(stripe.calls.transfers.length, 1);
});

test("each payment unlocks on its own 30 minutes; older money stays withdrawable", async () => {
  const db = fakeDb({ users: { w1: { stripeAccountId: "acct_w1" } }, jobs: { j1: base(), j2: base() } });
  const stripe = stripeWith();
  await paidJob(db, "j1", NOW);
  await paidJob(db, "j2", NOW + 20 * 60_000);
  const t = NOW + RELEASE_HOLD_MS + 60_000; // j1 unlocked, j2 still locked
  const bal = await walletBalance({ db, stripe, uid: "w1", now: t });
  assert.equal(bal.available, 500);
  assert.equal(bal.credited, 500);
  assert.equal(bal.balance, 1000);
  assert.equal(bal.locked, 500);
  assert.equal(bal.lockedUntil, NOW + 20 * 60_000 + RELEASE_HOLD_MS);
  const ok = await createWithdrawal({ db, stripe, uid: "w1", amountSek: 500, method: "standard", requestId: "c", now: t });
  assert.equal(ok.amount, 500);
});

test("dispute, refund and cancellation are not credited; a problem report does not change the credit", async () => {
  const db = fakeDb({
    users: { w1: { stripeAccountId: "acct_w1" } },
    jobs: {
      d: base({ disputeId: "dp_1", disputeStatus: "needs_response" }),
      r: base({ paymentStatus: "refunded" }),
      c: base({ status: "cancelled" }),
      p: base({ ownerId: "cust" }),
    },
  });
  const stripe = stripeWith();
  for (const id of ["d", "c", "p"]) await paidJob(db, id);
  await schedulePayoutOnPayment(db, "r", { now: NOW, current: db.raw("jobs", "r") });
  await reportJobProblem({ db, uid: "cust", jobId: "p", reason: "other", note: "" }).catch(() => undefined);
  const bal = await walletBalance({ db, stripe, uid: "w1", now: NOW + 60_000 });
  assert.equal(bal.credited, 500);
  assert.equal(db.raw("jobs", "p").payoutStatus, "scheduled");
});

test("not connected yet: paid amount still shows in Saldo", async () => {
  const db = fakeDb({ users: { w1: {} }, jobs: { j1: base() } });
  await paidJob(db, "j1");
  const bal = await walletBalance({ db, stripe: stripeWith(), uid: "w1", now: NOW + 1000 });
  assert.equal(bal.connected, false);
  assert.equal(bal.balance, 500);
});
