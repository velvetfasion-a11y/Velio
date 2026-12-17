import test from "node:test";
import assert from "node:assert/strict";
import { fakeDb, fakeStripe } from "./fakes.mjs";
import { youthPayoutAllowed } from "../lib/hidden-onboarding.js";
import {
  YOUTH_ALLOWED_SERVICES,
  YOUTH_BLOCKED_SUBCATEGORIES,
  ageFromDob,
  answerGuardianConsent,
  assertHelperMayTakeJob,
  assertPayoutOnboardingAllowed,
  declareDob,
  hashToken,
  helperAgeStatus,
  helperBlock,
  mentionsNightTime,
  requestGuardianConsent,
  viewGuardianConsent,
  youthJobBlockReason,
  youthServiceAllowed,
  youthStatusForUser,
} from "../lib/youth.js";
import { preparePaymentIntent } from "../lib/checkout.js";

// 2026-12-17 12:00 in Stockholm (11:00 UTC)
const NOON = new Date("2026-12-17T11:00:00Z");
const NIGHT = new Date("2026-12-17T22:30:00Z"); // 23:30 in Stockholm
const TOKEN = "t".repeat(32);

test("age bands: under 16 never, 16-17 youth, 18+ adult (Stockholm date, birthdays count)", () => {
  assert.equal(ageFromDob("2010-12-17", NOON), 16);
  assert.equal(ageFromDob("2010-12-18", NOON), 15);
  assert.equal(helperAgeStatus({ dob: "2010-12-18" }, NOON), "too_young");
  assert.equal(helperAgeStatus({ dob: "2010-12-17" }, NOON), "youth");
  assert.equal(helperAgeStatus({ dob: "2008-12-18" }, NOON), "youth");
  assert.equal(helperAgeStatus({ dob: "2008-12-17" }, NOON), "adult");
  assert.equal(helperAgeStatus({ dob: "2012-01-01" }, NOON), "too_young");
  // dob beats a stale band from the day of the ID check
  assert.equal(helperAgeStatus({ dob: "2010-12-17", ageBand: "minor_13_15" }, NOON), "youth");
  assert.equal(helperAgeStatus({ ageBand: "youth_16_17" }, NOON), "youth");
  assert.equal(helperAgeStatus({ ageBand: "minor_13_15" }, NOON), "too_young");
  assert.equal(helperAgeStatus({ ageBand: "under_13" }, NOON), "too_young");
  assert.equal(helperAgeStatus({ ageBand: "adult" }, NOON), "adult");
  assert.equal(helperAgeStatus({}, NOON), "unknown");
  assert.equal(helperAgeStatus({ dob: "not-a-date" }, NOON), "unknown");
});

test("youth categories: light tasks allowed, dangerous ones blocked", () => {
  for (const ok of ["stad:hemstad", "trad:grasklippning", "handla:handla-mat", "oms:hundrastning", "oms:barnvakt", "mon:mobelmontering", "it:wifi", "til:vattna", "rep:cykel"]) {
    const [s, c] = ok.split(":");
    assert.equal(youthServiceAllowed(s, c), true, ok);
  }
  for (const no of ["el:installation", "vvs:rormokare", "ren:malning", "flytt:flytthjalp", "flytt:barhjalp", "rep:vitvaror", "sak:larm", "stad:fonsterputs", "stad:ugn-kok", "trad:beskarning", "trad:hack", "mon:hanga-tv", "oms:hamtning", "per:servering", "eko:deklaration", "annat:", ":"]) {
    const [s, c] = no.split(":");
    assert.equal(youthServiceAllowed(s, c), false, no);
  }
  assert.ok(YOUTH_ALLOWED_SERVICES.length > 0 && YOUTH_BLOCKED_SUBCATEGORIES.length > 0);
});

test("night window 22:00-06:00 and the 8 h day cap", () => {
  assert.equal(mentionsNightTime("Idag 22:30"), true);
  assert.equal(mentionsNightTime("18 dec, 05:59"), true);
  assert.equal(mentionsNightTime("Imorgon 23.15"), true);
  assert.equal(mentionsNightTime("Idag 06:00"), false);
  assert.equal(mentionsNightTime("Idag 21:59"), false);
  assert.equal(mentionsNightTime("12 dec, 15:00"), false);
  assert.equal(mentionsNightTime("Så snart som möjligt"), false);
  const job = (when, extra = {}) => ({ schedule: { serviceId: "stad", subcategoryId: "hemstad", when }, ...extra });
  assert.equal(youthJobBlockReason(job("Idag 14:00"), NOON), "");
  assert.match(youthJobBlockReason(job("Idag 22:00"), NOON), /22:00 och 06:00/);
  assert.match(youthJobBlockReason(job("Så snart som möjligt"), NIGHT), /22:00 och 06:00/);
  assert.equal(youthJobBlockReason(job("Så snart som möjligt"), NOON), "");
  assert.match(youthJobBlockReason(job("Idag 09:00", { estHours: 9 }), NOON), /8 timmar/);
  assert.match(youthJobBlockReason({ schedule: { serviceId: "el", when: "Idag 10:00" } }, NOON), /passar inte/);
});

test("helperBlock: under 16 refused, 16-17 needs guardian approval, adults and unknown untouched", () => {
  assert.equal(helperBlock({ dob: "2011-05-01" }, NOON).code, "helper_too_young");
  assert.equal(helperBlock({ dob: "2009-05-01" }, NOON).code, "guardian_consent_required");
  assert.equal(helperBlock({ dob: "2009-05-01", youthApproval: { status: "pending" } }, NOON).code, "guardian_consent_required");
  assert.equal(helperBlock({ dob: "2009-05-01", youthApproval: { status: "approved" } }, NOON), null);
  assert.equal(helperBlock({ dob: "1990-05-01" }, NOON), null);
  assert.equal(helperBlock({}, NOON), null);
});

test("checkout gate: category, night and the 40 h week cap for an approved youth helper", async () => {
  const youth = { dob: "2009-05-01", youthApproval: { status: "approved" } };
  const db = fakeDb({
    jobs: {
      a: { workerId: "teen", status: "assigned", paymentStatus: "succeeded", estHours: 8 },
      b: { workerId: "teen", status: "assigned", paymentStatus: "succeeded", estHours: 8 },
      c: { workerId: "teen", status: "assigned", paymentStatus: "succeeded", estHours: 8 },
      d: { workerId: "teen", status: "worker_completed", paymentStatus: "succeeded", estHours: 8 },
      old: { workerId: "teen", status: "completed", paymentStatus: "succeeded", estHours: 8 },
    },
  });
  const ok = { schedule: { serviceId: "stad", subcategoryId: "hemstad", when: "Idag 10:00" }, estHours: 4 };
  await assert.doesNotReject(assertHelperMayTakeJob({ db, workerUser: youth, workerId: "teen", job: { ...ok, estHours: 8 }, jobId: "new", now: NOON }));
  await assert.rejects(assertHelperMayTakeJob({ db, workerUser: youth, workerId: "teen", job: { ...ok, estHours: 9 }, jobId: "new", now: NOON }), /8 timmar/);
  await db.collection("jobs").doc("e").set({ workerId: "teen", status: "assigned", paymentStatus: "succeeded", estHours: 4 });
  await assert.rejects(assertHelperMayTakeJob({ db, workerUser: youth, workerId: "teen", job: { ...ok, estHours: 5 }, jobId: "new", now: NOON }), (e) => e.code === "youth_week_cap");
  await assert.rejects(assertHelperMayTakeJob({ db, workerUser: youth, workerId: "teen", job: { schedule: { serviceId: "vvs", when: "Idag 10:00" } }, jobId: "x", now: NOON }), (e) => e.code === "youth_job_blocked");
  await assert.rejects(assertHelperMayTakeJob({ db, workerUser: { dob: "2009-05-01" }, workerId: "teen", job: ok, jobId: "x", now: NOON }), (e) => e.status === 409 && e.code === "guardian_consent_required");
  await assert.doesNotReject(assertHelperMayTakeJob({ db, workerUser: { ageBand: "adult" }, workerId: "adult", job: { schedule: { serviceId: "el", when: "Idag 23:00" }, estHours: 12 }, jobId: "x", now: NOON }));
});

test("preparePaymentIntent refuses to charge for a youth helper without guardian approval (no Stripe call)", async () => {
  const db = fakeDb({
    users: {
      cust: { idVerified: true, idMethod: "stripe_identity" },
      teen: { dob: "2009-05-01", ageBand: "youth_16_17", stripeAccountId: "acct_x", stripeOnboardingStatus: "complete" },
    },
    offers: { o1: { ownerId: "teen", jobOwnerId: "cust", jobId: "j1", amount: 300, status: "pending" } },
    jobs: { j1: { ownerId: "cust", status: "open", schedule: { serviceId: "stad", subcategoryId: "hemstad", when: "Idag 10:00" } } },
  });
  const stripe = fakeStripe();
  await assert.rejects(preparePaymentIntent({ db, stripe, uid: "cust", offerId: "o1" }), (e) => e.status === 409 && e.code === "guardian_consent_required");
});

test("guardian request: only 16-17, guardian contact validated, token stored only as a hash", async () => {
  const db = fakeDb({ users: { teen: { dob: "2009-05-01", firstName: "Elsa", email: "elsa@example.com" }, kid: { dob: "2012-05-01" }, adult: { dob: "1990-01-01" } } });
  const deps = { token: TOKEN, sendEmail: async () => false };
  await assert.rejects(requestGuardianConsent(db, "kid", { name: "Anna Svensson", email: "anna@example.com", phone: "0701234567" }, NOON, deps), (e) => e.status === 403);
  await assert.rejects(requestGuardianConsent(db, "adult", { name: "Anna Svensson", email: "anna@example.com", phone: "0701234567" }, NOON, deps), (e) => e.status === 409);
  await assert.rejects(requestGuardianConsent(db, "teen", { name: "Anna", email: "anna@example.com", phone: "0701234567" }, NOON, deps), /för- och efternamn/);
  await assert.rejects(requestGuardianConsent(db, "teen", { name: "Anna Svensson", email: "elsa@example.com", phone: "0701234567" }, NOON, deps), /inte din egen/);
  await assert.rejects(requestGuardianConsent(db, "teen", { name: "Anna Svensson", email: "anna@example.com", phone: "123" }, NOON, deps), /mobilnummer/);
  const out = await requestGuardianConsent(db, "teen", { name: "Anna Svensson", email: "Anna@Example.com", phone: "070-123 45 67" }, NOON, deps);
  assert.equal(out.emailed, false);
  assert.ok(out.link.endsWith("/vardnadshavare/?t=" + TOKEN));
  assert.match(out.shareText, /Elsa vill bli ung hjälpare/);
  const stored = db.raw("guardianConsents", hashToken(TOKEN));
  assert.equal(stored.teenUid, "teen");
  assert.equal(stored.guardianEmail, "anna@example.com");
  assert.equal(stored.guardianPhone, "+46701234567");
  assert.equal(db.raw("guardianConsents", TOKEN), undefined);
  assert.equal(db.raw("users", "teen").youthApproval.status, "pending");
  assert.equal(db.raw("users", "teen").guardianApproval.status, "pending");
  assert.equal(db.raw("users", "teen").ageBand, "youth_16_17");
  const status = await youthStatusForUser(db, "teen", NOON);
  assert.equal(status.age, "youth");
  assert.equal(status.approval.status, "pending");
  assert.equal(status.approval.guardianEmail, "a***@example.com");
});

test("guardian answer: teen cannot approve, name + confirm required, approve publishes, revoke hides", async () => {
  const db = fakeDb({
    users: { teen: { dob: "2009-05-01", firstName: "Elsa" } },
    businesses: { teen: { uid: "teen", published: false } },
    profiles: { teen: { uid: "teen", published: false } },
  });
  await requestGuardianConsent(db, "teen", { name: "Anna Svensson", email: "anna@example.com", phone: "0701234567" }, NOON, { token: TOKEN, sendEmail: async () => true });
  const view = await viewGuardianConsent(db, { token: TOKEN }, NOON);
  assert.equal(view.status, "pending");
  assert.equal(view.teenFirstName, "Elsa");
  assert.equal(view.teenAge, 17);
  assert.ok(view.allowed.length && view.blocked.length && view.limits.length && view.risks.length);
  assert.equal(JSON.stringify(view).includes("anna@example.com"), false);
  await assert.rejects(viewGuardianConsent(db, { token: "x".repeat(32) }, NOON), (e) => e.status === 404);
  await assert.rejects(answerGuardianConsent(db, { token: TOKEN, decision: "approve", guardianName: "Anna Svensson", confirm: true }, { signedInUid: "teen", now: NOON }), (e) => e.code === "teen_cannot_answer");
  await assert.rejects(answerGuardianConsent(db, { token: TOKEN, decision: "approve", guardianName: "", confirm: true }, { now: NOON }), /för- och efternamn/);
  await assert.rejects(answerGuardianConsent(db, { token: TOKEN, decision: "approve", guardianName: "Anna Svensson" }, { now: NOON }), /Bekräfta/);
  const req = { headers: { "x-forwarded-for": "1.2.3.4", "user-agent": "Test" } };
  const approved = await answerGuardianConsent(db, { token: TOKEN, decision: "approve", guardianName: "Anna Svensson", confirm: true }, { req, now: NOON });
  assert.equal(approved.status, "approved");
  assert.equal(db.raw("users", "teen").youthApproval.status, "approved");
  // The payout sign-up (lib/hidden-onboarding.js) reads guardianApproval.
  assert.equal(youthPayoutAllowed(db.raw("users", "teen"), { YOUTH_PAYOUTS_ENABLED: "on" }), true);
  assert.equal(youthPayoutAllowed(db.raw("users", "teen"), {}), false);
  assert.equal(db.raw("businesses", "teen").published, true);
  assert.equal(db.raw("profiles", "teen").published, true);
  const consent = db.raw("guardianConsents", hashToken(TOKEN));
  assert.equal(consent.answeredName, "Anna Svensson");
  assert.ok(consent.answeredIpHash && !consent.answeredIpHash.includes("1.2.3.4"));
  await assert.rejects(answerGuardianConsent(db, { token: TOKEN, decision: "approve", guardianName: "Anna Svensson", confirm: true }, { now: NOON }), (e) => e.code === "consent_closed");
  const revoked = await answerGuardianConsent(db, { token: TOKEN, decision: "revoke" }, { now: NOON });
  assert.equal(revoked.status, "revoked");
  assert.equal(db.raw("users", "teen").youthApproval.status, "revoked");
  assert.equal(youthPayoutAllowed(db.raw("users", "teen"), { YOUTH_PAYOUTS_ENABLED: "on" }), false);
  assert.equal(db.raw("businesses", "teen").published, false);
});

test("guardian link expires after 14 days", async () => {
  const db = fakeDb({ users: { teen: { dob: "2009-05-01" } } });
  await requestGuardianConsent(db, "teen", { name: "Anna Svensson", email: "anna@example.com", phone: "0701234567" }, NOON, { token: TOKEN, sendEmail: async () => false });
  const later = new Date(NOON.getTime() + 15 * 24 * 3600 * 1000);
  assert.equal((await viewGuardianConsent(db, { token: TOKEN }, later)).status, "expired");
  await assert.rejects(answerGuardianConsent(db, { token: TOKEN, decision: "approve", guardianName: "Anna Svensson", confirm: true }, { now: later }), /gått ut/);
});

test("self-declared birth date only when the ID check gave none, and only once", async () => {
  const db = fakeDb({ users: { a: { idVerified: true }, b: { idVerified: true } }, identityPrivate: { b: { dob: "1990-01-01" } } });
  const out = await declareDob(db, "a", { dob: "2009-05-01" }, NOON);
  assert.equal(out.age, "youth");
  assert.equal(out.dobSource, "self_declared");
  await assert.rejects(declareDob(db, "a", { dob: "1990-05-01" }, NOON), (e) => e.status === 409);
  await assert.rejects(declareDob(db, "b", { dob: "2009-05-01" }, NOON), (e) => e.code === "dob_known");
  await assert.rejects(declareDob(fakeDb({ users: { c: {} } }), "c", { dob: "2009-02-30" }, NOON), (e) => e.status === 400);
});

test("payout onboarding: under 16 and unapproved youth refused; adults untouched", async () => {
  const db = fakeDb({ users: { kid: { dob: "2012-01-01" }, teen: { dob: "2009-05-01" }, ok: { dob: "2009-05-01", youthApproval: { status: "approved" } }, adult: { dob: "1990-01-01" }, legacy: {} } });
  await assert.rejects(assertPayoutOnboardingAllowed(db, "kid", { now: NOON }), (e) => e.code === "helper_too_young");
  await assert.rejects(assertPayoutOnboardingAllowed(db, "teen", { now: NOON }), (e) => e.code === "guardian_consent_required");
  await assert.rejects(assertPayoutOnboardingAllowed(db, "ok", { now: NOON, env: {} }), (e) => e.code === "youth_payouts_unavailable");
  await assert.doesNotReject(assertPayoutOnboardingAllowed(db, "ok", { now: NOON, env: { YOUTH_PAYOUTS_ENABLED: "on" } }));
  await assert.rejects(assertPayoutOnboardingAllowed(db, "teen", { now: NOON, env: { YOUTH_PAYOUTS_ENABLED: "on" } }), (e) => e.code === "guardian_consent_required");
  await assert.rejects(assertPayoutOnboardingAllowed(db, "kid", { now: NOON, env: { YOUTH_PAYOUTS_ENABLED: "on" } }), (e) => e.code === "helper_too_young");
  await assert.doesNotReject(assertPayoutOnboardingAllowed(db, "adult", { now: NOON, env: {} }));
  await assert.doesNotReject(assertPayoutOnboardingAllowed(db, "legacy", { now: NOON }));
});
