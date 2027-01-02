import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { jobStage } from "../src/lib/velio/job-stage.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("paid jobs no longer show the old mark-done / customer-approval prompts", () => {
  const extras = read("src/components/velio/extra-charges.tsx");
  assert.ok(!extras.includes("Markera jobbet som klart"));
  assert.ok(!extras.includes("när kunden godkänt jobbet"));
  const profile = read("src/components/velio/profile.tsx");
  assert.ok(!profile.includes("Väntar på kundens godkännande"));
  assert.ok(profile.includes('job.status === "assigned" && !job.priceLocked'));
});

test("both customer and helper get Betygsätt on a completed paid job in the chat panel", () => {
  const extras = read("src/components/velio/extra-charges.tsx");
  assert.ok(extras.includes('job.status === "completed" ? ('));
  assert.ok(extras.includes("<RateJobButton jobId={jobId} />"));
  // The panel renders for either role (customer = owner, worker = helper).
  assert.ok(extras.includes('job.ownerId === accountId ? "customer" : job.workerId === accountId ? "worker" : null'));
  const profile = read("src/components/velio/profile.tsx");
  assert.ok(profile.includes('job.status === "completed" || job.status === "worker_completed" ? <RateJobButton'));
});

test("legacy worker_completed reads as Klar, and the automatic payout sentence is unchanged", () => {
  assert.equal(jobStage({ jobStatus: "worker_completed" }).label, "Klar");
  assert.ok(read("src/lib/stripe/config.ts").includes('AUTO_RELEASE_NOTE = "Beloppet syns i ditt saldo när kunden betalar. Av säkerhetsskäl kan det tas ut efter 30 minuter."'));
});
