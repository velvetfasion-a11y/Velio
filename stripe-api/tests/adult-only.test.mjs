import assert from "node:assert/strict";
import test from "node:test";
import { fakeDb } from "./fakes.mjs";
import {
  ADULT_ONLY_MESSAGE, adultStatus, accountAdultStatus, assertAdult,
  assertHelperMayTakeJob, assertPayoutOnboardingAllowed,
} from "../lib/adult-only.js";
import { completeStripeIdentity, refreshVerifiedDob, retrieveIdentitySession } from "../lib/stripe-identity.js";

const NOW = new Date("2026-12-30T12:00:00Z");
const denied = (e) => e.code === "adult_only" && e.message === "Du behöver vara 18 år för att använda VELIO";

function verified(dob) {
  return {
    id: "vs_1", object: "identity.verification_session", status: "verified", type: "document", livemode: false,
    metadata: { velioUid: "u1", purpose: "identity" },
    options: { document: { allowed_types: ["passport"], require_matching_selfie: true, require_live_capture: true } },
    verified_outputs: { first_name: "Anna", last_name: "Svensson", ...(dob ? { dob } : {}) },
  };
}
function api(fn) {
  const calls = [];
  return { calls, identity: { verificationSessions: { async retrieve(id, params) {
    calls.push({ id, params });
    return fn(calls.length, params);
  } } } };
}

test("age is calculated from the verified birth date on the 18th birthday", () => {
  assert.equal(adultStatus({}, { dob: "2008-12-30" }, NOW), "adult");
  assert.equal(adultStatus({}, { dob: "2008-12-31" }, NOW), "underage");
  assert.equal(adultStatus({ ageBand: "under_18", adultVerified: false }, { dob: "2008-12-30" }, NOW), "adult");
  assert.equal(adultStatus({ dob: "1990-01-01", ageBand: "adult" }, { dob: "2010-01-01" }, NOW), "underage");
  assert.equal(adultStatus({ dob: "1990-01-01" }, { dobDeclared: "1990-01-01" }, NOW), "unknown");
  assert.equal(adultStatus({}, {}, NOW), "unknown");
  assert.equal(ADULT_ONLY_MESSAGE, "Du behöver vara 18 år för att använda VELIO");
});

test("under-18 accounts cannot take missions or set up payouts", async () => {
  const db = fakeDb({
    users: { minor: { uid: "minor" }, adult: { uid: "adult", ageBand: "adult", adultVerified: true } },
    identityPrivate: { minor: { dob: "2010-01-01" } },
  });
  await assert.rejects(assertAdult(db, "minor", { now: NOW }), denied);
  await assert.rejects(assertHelperMayTakeJob({ db, workerId: "minor", job: {} , now: NOW }), denied);
  await assert.rejects(assertPayoutOnboardingAllowed(db, "minor", { now: NOW }), denied);
  await assert.doesNotReject(assertHelperMayTakeJob({ db, workerId: "adult", job: {}, now: NOW }));
});

test("completing identity stores the verified birth date privately", async () => {
  for (const [dob, expected] of [
    [{ year: 1990, month: 1, day: 1 }, "adult"],
    [{ year: 2010, month: 5, day: 2 }, "under_18"],
  ]) {
    const db = fakeDb({
      users: { u1: { uid: "u1" } },
      identitySessions: { u1: { provider: "stripe", sessionId: "vs_1" } },
      businesses: { u1: { published: true } },
      profiles: { u1: { published: true } },
    });
    const stripe = api(() => verified(dob));
    const result = await completeStripeIdentity(stripe, db, "u1", { live: false, now: NOW });
    assert.ok(stripe.calls[0].params.expand.includes("verified_outputs.dob"));
    assert.equal(result.ageBand, expected);
    assert.equal(db.raw("users", "u1").adultVerified, expected === "adult");
    assert.equal(db.raw("identityPrivate", "u1").dob.slice(0, 4), String(dob.year));
    assert.equal(typeof db.raw("users", "u1").dob === "string", false);
    assert.equal(db.raw("businesses", "u1").published, expected === "adult");
  }
});

test("backfill retries Stripe and saves the birth date", async () => {
  const db = fakeDb({ users: { u1: { uid: "u1", idVerified: true, stripeVerificationSessionId: "vs_1" } } });
  const stripe = api((n) => verified(n === 1 ? null : { year: 1991, month: 2, day: 3 }));
  const result = await refreshVerifiedDob(stripe, db, "u1", { live: false, now: NOW, delayMs: 0 });
  assert.equal(result.ok, true);
  assert.equal(stripe.calls.length, 2);
  assert.equal(db.raw("identityPrivate", "u1").dob, "1991-02-03");
  assert.equal(db.raw("users", "u1").adultVerified, true);
});

test("restricted Stripe data falls back without rejecting a verified identity", async () => {
  const stripe = api((n, params) => {
    if (params.expand.includes("verified_outputs.dob")) throw Object.assign(new Error("restricted"), { statusCode: 403 });
    return verified(null);
  });
  const result = await retrieveIdentitySession(stripe, "vs_1", { attempts: 1, delayMs: 0 });
  assert.equal(result.status, "verified");
  assert.equal(stripe.calls.length, 2);
});

test("backfill refuses another user's verification session", async () => {
  const db = fakeDb({ users: { u1: { uid: "u1", idVerified: true, stripeVerificationSessionId: "vs_1" } } });
  const stripe = api(() => ({ ...verified({ year: 1990, month: 1, day: 1 }), metadata: { velioUid: "other" } }));
  assert.deepEqual(await refreshVerifiedDob(stripe, db, "u1", { live: false, now: NOW, delayMs: 0 }), { ok: false, reason: "invalid_session" });
});

test("a previously underage account becomes adult on its 18th birthday", async () => {
  const db = fakeDb({ users: { u1: { ageBand: "under_18", adultVerified: false } }, identityPrivate: { u1: { dob: "2008-12-30" } } });
  assert.equal(await accountAdultStatus(db, "u1", { now: NOW }), "adult");
  assert.equal(db.raw("users", "u1").adultVerified, true);
});
