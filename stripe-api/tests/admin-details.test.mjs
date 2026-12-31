import test from "node:test";
import assert from "node:assert/strict";
import { fakeDb } from "./fakes.mjs";
import { addOfferPrices, enrichAlerts, getJobDetail } from "../lib/admin-details.js";

function db() {
  return fakeDb({
    users: {
      c1: { displayName: "Kund", email: "c@velio.test", phone: "0700000000" },
      h1: { displayName: "Hjälpare", stripeAccountState: "restricted", stripeRequirements: ["external_account"] },
    },
    jobs: {
      j1: { title: "Trädgård", category: "Garden", ownerId: "c1", workerId: "h1", status: "assigned", priceType: "budget", budget: 500, createdAt: "2026-12-30T10:00:00Z", schedule: { when: "Idag" }, photos: ["https://example.com/a.jpg", "javascript:alert(1)"] },
      j2: { title: "Offert", ownerId: "c1", status: "open", priceType: "quote" },
    },
    offers: {
      o1: { jobId: "j2", ownerId: "h1", amount: 300, status: "pending" },
    },
    chats: {
      ch1: { jobId: "j1", participantIds: ["c1", "h1"] },
    },
  });
}

test("job detail includes creator, helper, chat and safe photos", async () => {
  const d = await getJobDetail(db(), "j1");
  assert.equal(d.customer.uid, "c1");
  assert.equal(d.customer.email, "c@velio.test");
  assert.equal(d.helper.uid, "h1");
  assert.equal(d.job.budget, 500);
  assert.equal(d.schedule, "Idag");
  assert.deepEqual(d.photos, ["https://example.com/a.jpg"]);
  assert.equal(d.chats[0].id, "ch1");
  assert.equal(d.timeline[0].label, "Skapat");
});

test("offer prices are display-only", async () => {
  const [j] = await addOfferPrices(db(), [{ id: "j2", priceType: "quote" }]);
  assert.equal(j.lowestOffer, 300);
  assert.equal(j.amountOre, undefined);
});

test("legacy alerts resolve the person and the job", async () => {
  const [payment, connect] = await enrichAlerts(db(), [
    { id: "payment_failed:j1", key: "payment_failed:j1", type: "payment_failed", body: "Kortet nekades" },
    { id: "connect_requirements:h1", key: "connect_requirements:h1", type: "connect_requirements", body: "external_account" },
  ], null, true);
  assert.equal(payment.reason, "Betalning misslyckad");
  assert.equal(payment.jobId, "j1");
  assert.equal(payment.userId, "c1");
  assert.equal(payment.source, "payment");
  assert.equal(connect.userId, "h1");
  assert.equal(connect.jobId, "");
  assert.equal(connect.connectState, "restricted");
  assert.equal(connect.detail, "Bankkonto saknas");
  assert.equal(connect.relatedJobs[0].id, "j1");
});
