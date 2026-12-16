import assert from "node:assert/strict";
import { test } from "node:test";
import { buildInvoice, receiptSplit } from "../lib/invoice.js";
import { breakdownFromSek } from "../lib/money.js";

const lines = (invoice) => Object.fromEntries(invoice.lines.map((l) => [l.title, l.amountOre]));

test("receipt: 11 000 kr charge is 10 000 kr work + 1 000 kr fee (not 9 900 + 1 100)", () => {
  const invoice = buildInvoice({ intent: { id: "pi_1", amount: 1_100_000, metadata: {} }, job: {}, buyer: {}, workerUser: {}, business: {} });
  assert.deepEqual(lines(invoice), { Jobbpris: 1_000_000, Serviceavgift: 100_000 });
});

test("receipt split matches money.js breakdownFromSek for every job price 1..20 000 kr", () => {
  for (let sek = 1; sek <= 20_000; sek++) {
    const b = breakdownFromSek(sek);
    assert.deepEqual(receiptSplit({ metadata: {} }, b.totalOre), { workOre: b.workOre, feeOre: b.feeOre }, String(sek));
  }
});

test("receipt uses workOre/feeOre from intent metadata when they add up to the total", () => {
  const intent = { id: "pi_2", amount: 1_100_000, metadata: { feeModel: "extra", workOre: "1000000", feeOre: "100000" } };
  assert.deepEqual(lines(buildInvoice({ intent, job: {}, buyer: {}, workerUser: {}, business: {} })), { Jobbpris: 1_000_000, Serviceavgift: 100_000 });
  // metadata that does not add up is ignored
  assert.deepEqual(receiptSplit({ metadata: { workOre: "5", feeOre: "5" } }, 11000), { workOre: 10000, feeOre: 1000 });
  // older intents without feeModel but with a valid split
  assert.deepEqual(receiptSplit({ metadata: { workOre: "10000", feeOre: "1000" } }, 11000), { workOre: 10000, feeOre: 1000 });
});
