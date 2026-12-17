import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("no screen claims a tip was sent unless a payment succeeded", () => {
  const store = read("src/lib/velio/store.ts");
  assert.doesNotMatch(store, /i dricks är skickat/);
  assert.match(store, /Tack för betyget!/);
  // The only "sent" copy lives in the payment sheet's success screen and the after-payment toast.
  const sheet = read("src/components/velio/payment-sheet.tsx");
  assert.match(sheet, /Dricksen är skickad till/);
  const rating = read("src/components/velio/rating-prompt.tsx");
  assert.match(rating, /checkoutAfter: \(\) => showToast\("Dricksen är skickad till "/);
});

test("tip pickers: real one behind TIPS_ENABLED, demo ones never shown", () => {
  const flags = read("src/lib/velio/flags.ts");
  assert.match(flags, /TIPS_ENABLED = process\.env\.NEXT_PUBLIC_TIPS_ENABLED !== "0"/);
  assert.match(flags, /DEMO_TIP_PICKERS = false/);
  const flows = read("src/components/velio/flows.tsx");
  assert.doesNotMatch(flows, /TIPS_ENABLED/);
  assert.match(flows, /DEMO_TIP_PICKERS \? \(/);
  const rating = read("src/components/velio/rating-prompt.tsx");
  assert.match(rating, /const canTip = TIPS_ENABLED && task\.role === "customer"/);
});

test("a tip payment has no service fee, its own receipt line, and never accepts an offer", () => {
  const sheet = read("src/components/velio/payment-sheet.tsx");
  assert.match(sheet, /payTip\(order\.jobId/);
  assert.match(sheet, /Dricks till \{first\}/);
  assert.match(sheet, /fee: 0/);
  const app = read("src/components/velio/VelioApp.tsx");
  assert.match(app, /!checkout\.extraChargeId && !checkout\.tipRequestId\) acceptOffer/);
});

test("terms: one neutral sentence on the tip card fee, no 100 % claims, VELIO carries chargeback losses after payout", () => {
  const terms = read("app/terms/page.tsx");
  assert.equal(terms.split("En avgift för kortbetalningen dras från dricksen innan den betalas ut till hjälparen.").length - 1, 1);
  assert.match(terms, /står Velio för förlusten/);
  assert.match(terms, /bedrägeri eller brott mot villkoren får Velio dra beloppet från hjälparens kommande utbetalningar/);
  for (const file of ["app/terms/page.tsx", "src/components/velio/legal-sheet.tsx", "src/components/velio/payment-sheet.tsx", "src/components/velio/rating-prompt.tsx", "src/components/velio/wallet.tsx", "src/components/velio/history.tsx"]) {
    assert.doesNotMatch(read(file), /[Hh]ela dricksen|100 % till (utföraren|hjälparen)|Dricks går till 100/, file);
  }
});
