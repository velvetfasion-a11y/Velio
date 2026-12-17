import assert from "node:assert/strict";
import { test } from "node:test";
import * as money from "../lib/money.js";

const { breakdownFromSek, payoutAmountOre, PayoutAmountError, workerPartOfRefundOre } = money;

test("breakdown: worker gets the offer amount, customer pays +10% fee", () => {
  assert.deepEqual(breakdownFromSek(500), { workOre: 50000, feeOre: 5000, totalOre: 55000 });
  assert.deepEqual(breakdownFromSek(199.5), { workOre: 19950, feeOre: 1995, totalOre: 21945 });
});

test("payout uses workOre exactly, never a percentage of the charge", () => {
  assert.equal(payoutAmountOre({ workOre: 50000 }, 55000), 50000);
  assert.notEqual(payoutAmountOre({ workOre: 50000 }, 55000), Math.round(55000 * 0.9));
});

test("payout refuses to guess when workOre is missing/invalid (no 0.9x / 0.99x fallback)", () => {
  for (const job of [{}, { workOre: 0 }, { workOre: -5 }, { workOre: "abc" }, { workOre: 12.5 }]) {
    assert.throws(() => payoutAmountOre(job, 55000), (error) => error instanceof PayoutAmountError && error.reason === "missing_work_amount");
  }
});

test("payout refuses when workOre exceeds what was charged", () => {
  assert.throws(() => payoutAmountOre({ workOre: 60000 }, 55000), (error) => error.reason === "work_exceeds_charge");
  assert.throws(() => payoutAmountOre({ workOre: 100 }, 0), (error) => error.reason === "missing_charge_amount");
});

test("percentage helper workerShareOre is gone", () => {
  assert.equal(money.workerShareOre, undefined);
});

test("worker part of a refund is pro rata on the job's own split and capped at workOre", () => {
  const job = { workOre: 50000, amountOre: 55000 };
  assert.equal(workerPartOfRefundOre(55000, job), 50000);
  assert.equal(workerPartOfRefundOre(11000, job), 10000);
  assert.equal(workerPartOfRefundOre(99999999, job), 50000);
  assert.equal(workerPartOfRefundOre(1000, {}), 0);
});
