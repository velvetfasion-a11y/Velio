import assert from "node:assert/strict";
import test from "node:test";
import { acceptDecision, canSeeJob, isJobOpenToWorkers } from "../src/lib/velio/job-availability.ts";

test("an open job is visible to every worker", () => {
  assert.equal(isJobOpenToWorkers({ status: "open" }), true);
  assert.equal(isJobOpenToWorkers({}), true);
  assert.equal(canSeeJob({ status: "open", ownerId: "c" }, "w2"), true);
});

test("an accepted, running, finished or cancelled job is hidden from other workers", () => {
  for (const status of ["assigned", "worker_completed", "completed", "cancelled"]) {
    assert.equal(canSeeJob({ status, ownerId: "c", workerId: "w1" }, "w2"), false, status);
    assert.equal(canSeeJob({ status, ownerId: "c", workerId: "w1" }, "c"), true, status);
    assert.equal(canSeeJob({ status, ownerId: "c", workerId: "w1" }, "w1"), true, status);
  }
});

test("a job being paid for is hidden from others even before the status flips", () => {
  for (const paymentStatus of ["processing", "succeeded", "disputed"]) {
    assert.equal(isJobOpenToWorkers({ status: "open", workerId: "w1", paymentStatus }), false, paymentStatus);
  }
  assert.equal(isJobOpenToWorkers({ status: "open", workerId: "w1", paymentStatus: "requires_payment" }), true);
});

test("signed-out users see nothing", () => {
  assert.equal(canSeeJob({ status: "open" }, ""), false);
});

test("a second worker cannot be accepted on a job that is already taken", () => {
  assert.equal(acceptDecision({ status: "open" }, "w1"), "ok");
  assert.equal(acceptDecision({ status: "open", workerId: "w1", paymentStatus: "requires_payment" }, "w1"), "ok");
  assert.equal(acceptDecision({ status: "assigned", workerId: "w1" }, "w1"), "already");
  assert.equal(acceptDecision({ status: "assigned", workerId: "w1" }, "w2"), "taken");
  assert.equal(acceptDecision({ status: "completed", workerId: "w1" }, "w2"), "taken");
  assert.equal(acceptDecision({ status: "cancelled", workerId: "w1" }, "w1"), "taken");
  assert.equal(acceptDecision({ status: "open", workerId: "w1", paymentStatus: "succeeded" }, "w2"), "taken");
});
