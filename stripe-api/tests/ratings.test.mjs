import assert from "node:assert/strict";
import test from "node:test";
import { fakeDb } from "./fakes.mjs";
import { averageOf, cleanComment, MAX_COMMENT, ratingId, ratingTarget, submitRating } from "../lib/ratings.js";
import { notifyJobStatus } from "../lib/push.js";

const T1 = "a".repeat(64);
const T2 = "b".repeat(64);

const seed = (job = {}) => ({
  users: {
    cust: { uid: "cust", firstName: "Anna", verifiedName: "Anna Svensson", idVerified: true, idMethod: "stripe_identity" },
    w1: { uid: "w1", firstName: "Bo", verifiedName: "Bo Byggare", idVerified: true, idMethod: "stripe_identity" },
  },
  publicIdentity: {
    cust: { shortName: "Anna S.", publicName: "Anna S." },
    w1: { shortName: "Bo B.", publicName: "Bo B." },
  },
  jobs: { j1: { ownerId: "cust", workerId: "w1", title: "Fönsterputs", status: "completed", ...job } },
});

test("ratingTarget: customer rates the worker, worker rates the customer, nobody else", () => {
  const job = { ownerId: "cust", workerId: "w1" };
  assert.deepEqual(ratingTarget(job, "cust"), { role: "customer", rateeId: "w1" });
  assert.deepEqual(ratingTarget(job, "w1"), { role: "worker", rateeId: "cust" });
  assert.equal(ratingTarget(job, "other"), null);
  assert.equal(ratingTarget({ ownerId: "cust" }, "cust"), null, "no worker, nobody to rate");
});

test("customer rates the worker: ledger entry, public review and the worker's average", async () => {
  const db = fakeDb(seed());
  const out = await submitRating(db, "cust", { jobId: "j1", stars: 5, comment: "  Mycket bra  " });
  assert.deepEqual(out, { ok: true, jobId: "j1", role: "customer", stars: 5 });
  const ledger = db.raw("ratings", ratingId("j1", "customer"));
  assert.equal(ledger.raterId, "cust");
  assert.equal(ledger.rateeId, "w1");
  assert.equal(ledger.stars, 5);
  assert.equal(ledger.comment, "Mycket bra");
  assert.equal(ledger.raterName, "Anna S.");
  const review = db.raw("reviews", "j1_customer");
  assert.equal(review.workerId, "w1");
  assert.equal(review.rating, 5);
  assert.equal(review.reviewerName, "Anna S.");
  assert.equal(review.text, "Mycket bra");
  const card = db.raw("publicIdentity", "w1");
  assert.equal(card.ratingAvg, 5);
  assert.equal(card.ratingCount, 1);
  assert.equal(card.customerRatingCount, 0);
});

test("worker rates the customer: stored, never public, and only the customer's card gets numbers", async () => {
  const db = fakeDb(seed());
  await submitRating(db, "w1", { jobId: "j1", stars: 4, comment: "Trevlig" });
  assert.equal(db.raw("ratings", "j1_worker").rateeId, "cust");
  assert.equal(db.raw("reviews", "j1_customer"), undefined, "a customer rating is not copied to the public reviews");
  assert.equal(db.raw("reviews", "j1_worker"), undefined);
  const card = db.raw("publicIdentity", "cust");
  assert.equal(card.customerRatingAvg, 4);
  assert.equal(card.customerRatingCount, 1);
  assert.equal(card.ratingCount, 0, "the helper rating of the customer is untouched");
});

test("the average over several jobs is computed on the server", async () => {
  const db = fakeDb({
    ...seed(),
    jobs: {
      j1: { ownerId: "cust", workerId: "w1", status: "completed" },
      j2: { ownerId: "cust2", workerId: "w1", status: "completed" },
      j3: { ownerId: "cust3", workerId: "w1", status: "completed" },
    },
  });
  await submitRating(db, "cust", { jobId: "j1", stars: 5 });
  await submitRating(db, "cust2", { jobId: "j2", stars: 4 });
  await submitRating(db, "cust3", { jobId: "j3", stars: 4 });
  const card = db.raw("publicIdentity", "w1");
  assert.equal(card.ratingCount, 3);
  assert.equal(card.ratingAvg, 4.3);
});

test("one rating per side per job: a second try is refused and changes nothing", async () => {
  const db = fakeDb(seed());
  await submitRating(db, "cust", { jobId: "j1", stars: 5, comment: "Bra" });
  await assert.rejects(submitRating(db, "cust", { jobId: "j1", stars: 1, comment: "Ångrar mig" }), (e) => e.status === 409);
  assert.equal(db.raw("ratings", "j1_customer").stars, 5);
  assert.equal(db.raw("reviews", "j1_customer").rating, 5);
  // The other side may still rate once.
  await submitRating(db, "w1", { jobId: "j1", stars: 3 });
  await assert.rejects(submitRating(db, "w1", { jobId: "j1", stars: 5 }), (e) => e.status === 409);
  assert.equal(db.raw("ratings", "j1_worker").stars, 3);
});

test("only the two sides of a completed job can rate", async () => {
  const db = fakeDb(seed());
  await assert.rejects(submitRating(db, "stranger", { jobId: "j1", stars: 5 }), (e) => e.status === 403);
  await assert.rejects(submitRating(db, "cust", { jobId: "nope", stars: 5 }), (e) => e.status === 404);
  for (const status of ["open", "assigned", "worker_completed", "cancelled"]) {
    const early = fakeDb(seed({ status }));
    await assert.rejects(submitRating(early, "cust", { jobId: "j1", stars: 5 }), (e) => e.status === 409, status);
    await assert.rejects(submitRating(early, "w1", { jobId: "j1", stars: 5 }), (e) => e.status === 409, status);
    assert.equal(early.raw("ratings", "j1_customer"), undefined);
  }
});

test("stars must be a whole number from 1 to 5", async () => {
  const db = fakeDb(seed());
  for (const stars of [0, 6, 3.5, -1, "abc", null, undefined, NaN]) {
    await assert.rejects(submitRating(db, "cust", { jobId: "j1", stars }), (e) => e.status === 400, String(stars));
  }
  await assert.rejects(submitRating(db, "cust", { jobId: "", stars: 5 }), (e) => e.status === 400);
  await assert.rejects(submitRating(db, "cust", { jobId: "../x", stars: 5 }), (e) => e.status === 400);
  assert.equal(db.raw("ratings", "j1_customer"), undefined);
  const out = await submitRating(db, "cust", { jobId: "j1", stars: "4" });
  assert.equal(out.stars, 4);
});

test("the comment is optional, short and free of markup", () => {
  assert.equal(cleanComment(undefined), "");
  assert.equal(cleanComment("  <b>Bra</b>\n\n jobb  "), "b Bra /b jobb");
  assert.equal(cleanComment("x".repeat(500)).length, MAX_COMMENT);
});

test("averageOf ignores values outside 1 to 5", () => {
  assert.deepEqual(averageOf([5, 4, 4]), { avg: 4.3, count: 3 });
  assert.deepEqual(averageOf([0, 9, "x"]), { avg: 0, count: 0 });
});

test("finished job push: the other side is asked to rate; an auto-release asks both", async () => {
  const calls = [];
  const send = async (devices, payload) => {
    calls.push({ devices, payload });
    return devices.map((d) => ({ token: d.token, status: 200, reason: "" }));
  };
  const db = fakeDb({ ...seed(), pushTokens: { [T1]: { uid: "w1", env: "production" }, [T2]: { uid: "cust", env: "production" } } });
  // The customer approved: they get the prompt in the app, the worker gets the push.
  const approved = await notifyJobStatus(db, "j1", "cust", { send });
  assert.equal(approved.sent, 1);
  assert.deepEqual(calls[0].devices.map((d) => d.token), [T1]);
  assert.match(calls[0].payload.aps.alert.body, /Betygsätt kunden/);
  // Auto-release (cron): nobody tapped, both are told. A new job so the once-only claim is fresh.
  const auto = fakeDb({ ...seed(), jobs: { j9: { ownerId: "cust", workerId: "w1", title: "Städning", status: "completed" } }, pushTokens: { [T1]: { uid: "w1", env: "production" }, [T2]: { uid: "cust", env: "production" } } });
  calls.length = 0;
  const result = await notifyJobStatus(auto, "j9", "", { send });
  assert.equal(result.sent, 2);
  const forCustomer = calls.find((call) => call.devices.some((d) => d.token === T2));
  assert.equal(forCustomer.payload.aps.alert.title, "Hur gick det?");
  assert.equal(forCustomer.payload.aps.alert.body, "Betygsätt Bo B. för Städning.");
  assert.deepEqual(forCustomer.payload.velio, { kind: "job", jobId: "j9", peer: "w1" });
});
