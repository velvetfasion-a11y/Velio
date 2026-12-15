import assert from "node:assert/strict";
import test from "node:test";
import { jobOfferAmount, jobPriceCard } from "../src/lib/velio/price.ts";
import { jobStage } from "../src/lib/velio/job-stage.ts";
import { payNowSentence, quoteBreakdown, nothingPaidYetSentence } from "../src/lib/stripe/config.ts";
import { unshout, firstNameOf } from "../src/lib/velio/identity.ts";
import { nearestQuarter } from "../src/lib/velio/quarter.ts";

test("one exact total: job price plus 10 % fee, the same number the server charges", () => {
  assert.deepEqual(quoteBreakdown(900), { work: 900, fee: 90, total: 990 });
  assert.equal(payNowSentence(990, "Anna"), "Du betalar 990 kr nu. Pengarna går till Anna först när du godkänt jobbet.");
  assert.match(nothingPaidYetSentence("Anna"), /^Du betalar inget nu\./);
});

test("quote jobs need the worker's own price; priced jobs offer the posted price", () => {
  assert.equal(jobOfferAmount({ priceType: "quote", price: 0 }), 0);
  assert.equal(jobOfferAmount({ priceType: "fixed", price: 500 }), 500);
  assert.equal(jobOfferAmount({ priceType: "budget", price: 800 }), 800);
  assert.equal(jobOfferAmount({ priceType: "hourly", price: 300, estHours: 2 }), 600);
  assert.equal(jobOfferAmount({ priceType: "hourly", price: 300 }), 0);
  assert.equal(jobPriceCard({ priceType: "quote" }), "Pris enligt offert");
  assert.equal(jobPriceCard({ priceType: "fixed", price: 500 }), "500 kr");
});

test("both sides see the same status: Väntar på svar until the customer has paid", () => {
  assert.equal(jobStage({ jobStatus: "open" }).label, "Väntar på svar");
  assert.equal(jobStage({ jobStatus: "open", paid: true }).label, "Bokad och betald");
  assert.equal(jobStage({ jobStatus: "assigned", step: 2 }).label, "På väg");
  assert.equal(jobStage({ jobStatus: "worker_completed" }).label, "Klar – väntar på godkännande");
  assert.equal(jobStage({ jobStatus: "completed" }).label, "Klar");
  assert.equal(jobStage({ cancelled: true, jobStatus: "open" }).label, "Avbokad");
});

test("names are never shown in capitals", () => {
  assert.equal(unshout("OSAUWENSE R."), "Osauwense R.");
  assert.equal(unshout("Anna S."), "Anna S.");
  assert.equal(unshout("ANNA-KARIN Ö."), "Anna-Karin Ö.");
  assert.equal(firstNameOf("JULIA"), "Julia");
});

test("the time picker snaps to quarter hours for its big buttons", () => {
  assert.equal(nearestQuarter(5), 0);
  assert.equal(nearestQuarter(10), 15);
  assert.equal(nearestQuarter(52), 45);
});
