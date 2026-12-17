import assert from "node:assert/strict";
import test from "node:test";
import { nextToAsk, pendingRatingTasks, RATING_WINDOW_MS, starWord, useRatings } from "../src/lib/velio/ratings.ts";
import { customerRatingLabel, identityFromData, ratingSummary } from "../src/lib/velio/identity.ts";

const at = (ms) => ({ toMillis: () => ms });
const NOW = 1_800_000_000_000;
const job = (id, extra = {}) => ({ id, data: { status: "completed", ownerId: "cust", workerId: "w1", title: "Städning", completedAt: at(NOW - 1000), ...extra } });

test("a finished job I took part in waits for my rating, once per side", () => {
  const asCustomer = pendingRatingTasks("cust", new Set(), [job("j1")], []);
  assert.deepEqual(asCustomer.map((t) => [t.jobId, t.role, t.rateeId]), [["j1", "customer", "w1"]]);
  const asWorker = pendingRatingTasks("w1", new Set(), [], [job("j1")]);
  assert.deepEqual(asWorker.map((t) => [t.jobId, t.role, t.rateeId]), [["j1", "worker", "cust"]]);
  // Already rated from this side: nothing to ask. The other side is independent.
  assert.equal(pendingRatingTasks("cust", new Set(["j1_customer"]), [job("j1")], []).length, 0);
  assert.equal(pendingRatingTasks("w1", new Set(["j1_customer"]), [], [job("j1")]).length, 1);
});

test("only completed jobs with someone to rate are asked about", () => {
  assert.equal(pendingRatingTasks("cust", new Set(), [job("j1", { status: "worker_completed" }), job("j2", { status: "assigned" }), job("j3", { status: "cancelled" })], []).length, 0);
  assert.equal(pendingRatingTasks("cust", new Set(), [job("j4", { workerId: undefined })], []).length, 0);
  assert.equal(pendingRatingTasks("cust", new Set(), [job("j5", { workerId: "cust" })], []).length, 0, "never yourself");
});

test("the newest finished job is asked about first; old ones are dropped", () => {
  const tasks = [
    { jobId: "old", role: "customer", rateeId: "w1", title: "", completedAt: NOW - RATING_WINDOW_MS - 1 },
    { jobId: "a", role: "customer", rateeId: "w1", title: "", completedAt: NOW - 5000 },
    { jobId: "b", role: "worker", rateeId: "c", title: "", completedAt: NOW - 1000 },
  ];
  assert.equal(nextToAsk(tasks, new Set(), NOW).jobId, "b");
  assert.equal(nextToAsk(tasks, new Set(["b"]), NOW).jobId, "a");
  assert.equal(nextToAsk(tasks, new Set(["a", "b"]), NOW), null);
});

test("the sheet opens by itself for a waiting job, and right after an approval", () => {
  const state = useRatings;
  state.getState().reset();
  const task = { jobId: "j1", role: "customer", rateeId: "w1", title: "Städning", completedAt: Date.now() - 1000 };
  state.getState().setTasks([task]);
  assert.equal(state.getState().current, "j1");
  state.getState().done("j1");
  assert.equal(state.getState().current, null);
  assert.equal(state.getState().tasks.length, 0);
  // Approval: open() before the finished job reaches the phone waits for it.
  state.getState().reset();
  state.getState().open("j2");
  assert.equal(state.getState().current, null);
  state.getState().setTasks([{ ...task, jobId: "j2" }]);
  assert.equal(state.getState().current, "j2");
});

test("rating numbers are shown with a comma and never as 0,0 (0)", () => {
  assert.equal(ratingSummary(4.8, 5), "4,8 (5)");
  assert.equal(ratingSummary(0, 0), "");
  assert.equal(customerRatingLabel({ customerRatingAvg: 4.5, customerRatingCount: 2 }), "★ 4,5 (2)");
  assert.equal(customerRatingLabel({ customerRatingAvg: 0, customerRatingCount: 0 }), "");
  assert.equal(customerRatingLabel(null), "");
  const identity = identityFromData("u1", { shortName: "Anna S.", ratingAvg: 4, ratingCount: 3, customerRatingAvg: 5, customerRatingCount: 1 });
  assert.equal(identity.customerRatingCount, 1);
  assert.equal(identityFromData("u2", { shortName: "Bo" }).customerRatingAvg, 0);
  assert.equal(starWord(5), "Utmärkt");
  assert.equal(starWord(0), "");
});
