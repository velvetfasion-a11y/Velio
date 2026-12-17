/**
 * Youth helpers (firestore.rules: helperAgeOf, helperMayWork, youthJobAllowed, mayPublish, offers create, job assignment).
 * Needs the emulator:
 *   npx firebase emulators:exec --only firestore --project velio-rules-test "node --test tests/firestore-youth.rules.test.mjs"
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { before, after, beforeEach } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, runTransaction, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";

const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
  env = await initializeTestEnvironment({ projectId: "velio-rules-test", firestore: { rules, host, port: Number(port) } });
});
after(async () => env?.cleanup());

const T = Timestamp.fromMillis(1_800_000_000_000);
const day = (n) => String(n).padStart(2, "0");
// Birthdays about half a year away from today, so the age does not depend on the date the tests run.
const dob = (age) => {
  const d = new Date(Date.now() - 182 * 86400 * 1000);
  return d.getUTCFullYear() - age + "-" + day(d.getUTCMonth() + 1) + "-" + day(d.getUTCDate());
};
const turnsToday = (age) => {
  const now = new Date(Date.now() - 2 * 3600 * 1000); // a little earlier today (UTC) so "today" is stable
  return now.getUTCFullYear() - age + "-" + day(now.getUTCMonth() + 1) + "-" + day(now.getUTCDate());
};
const job = (schedule, extra = {}) => ({ ownerId: "cust", title: "Uppdrag", category: "Städning", status: "open", ...(schedule ? { schedule } : {}), createdAt: T, updatedAt: T, ...extra });
const offer = (uid, jobId) => ({ ownerId: uid, jobId, jobOwnerId: "cust", amount: 400, status: "pending", createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
const verified = { status: "active", idVerified: true, idMethod: "stripe_identity" };
const approved = { youthApproval: { status: "approved", method: "link" } };

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const users = {
      cust: {},
      adult: {},
      adultDob: { dob: dob(30), ageBand: "adult" },
      teen: { dob: dob(16), ageBand: "youth_16_17" },
      teenPending: { dob: dob(17), ageBand: "youth_16_17", youthApproval: { status: "pending" } },
      teenOk: { dob: dob(16), ageBand: "youth_16_17", ...approved },
      teenBandOnly: { ageBand: "youth_16_17", ...approved },
      kid: { dob: dob(15), ageBand: "minor_13_15", ...approved },
      kidBandOnly: { ageBand: "minor_13_15" },
      sixteenToday: { dob: turnsToday(16), ageBand: "minor_13_15", ...approved },
      eighteenToday: { dob: turnsToday(18), ageBand: "youth_16_17" },
    };
    for (const [uid, extra] of Object.entries(users)) {
      await setDoc(doc(db, "users", uid), { uid, createdAt: T, updatedAt: T, ...verified, ...extra });
      await setDoc(doc(db, "publicIdentity", uid), { uid, shortName: "Test T.", publicName: "Test T.", verified: true, kind: "private" });
    }
    await setDoc(doc(db, "jobs", "clean"), job({ serviceId: "stad", subcategoryId: "hemstad", when: "Idag 10:00" }));
    await setDoc(doc(db, "jobs", "asap"), job({ serviceId: "trad", subcategoryId: "lov", when: "Så snart som möjligt" }));
    await setDoc(doc(db, "jobs", "bike"), job({ serviceId: "rep", subcategoryId: "cykel", when: "18 dec, 14:30" }));
    await setDoc(doc(db, "jobs", "el"), job({ serviceId: "el", subcategoryId: "installation", when: "Idag 10:00" }));
    await setDoc(doc(db, "jobs", "windows"), job({ serviceId: "stad", subcategoryId: "fonsterputs", when: "Idag 10:00" }));
    await setDoc(doc(db, "jobs", "moving"), job({ serviceId: "flytt", subcategoryId: "flytthjalp", when: "Idag 10:00" }));
    await setDoc(doc(db, "jobs", "late"), job({ serviceId: "stad", subcategoryId: "hemstad", when: "Idag 22:30" }));
    await setDoc(doc(db, "jobs", "early"), job({ serviceId: "stad", subcategoryId: "hemstad", when: "19 dec, 05:45" }));
    await setDoc(doc(db, "jobs", "evening"), job({ serviceId: "stad", subcategoryId: "hemstad", when: "Idag 21:00" }));
    await setDoc(doc(db, "jobs", "afternoon"), job({ serviceId: "oms", subcategoryId: "hundrastning", when: "12 dec, 15:00" }));
    await setDoc(doc(db, "jobs", "long"), job({ serviceId: "stad", subcategoryId: "storstad", when: "Idag 08:00" }, { estHours: 9, priceType: "hourly" }));
    await setDoc(doc(db, "jobs", "noSchedule"), job(undefined));
  });
});

const as = (uid) => env.authenticatedContext(uid).firestore();
const tryOffer = (uid, jobId) => setDoc(doc(as(uid), "offers", uid + "-" + jobId), offer(uid, jobId));

test("adults (with or without a birth date) still offer on every kind of job", async () => {
  for (const id of ["clean", "el", "late", "long", "moving", "noSchedule"]) {
    await assertSucceeds(tryOffer("adult", id));
    await assertSucceeds(tryOffer("adultDob", id));
  }
});

test("under 16 can never send an offer, even with an approval on file", async () => {
  await assertFails(tryOffer("kid", "clean"));
  await assertFails(tryOffer("kidBandOnly", "clean"));
});

test("16-17 without the guardian's approval cannot send offers", async () => {
  await assertFails(tryOffer("teen", "clean"));
  await assertFails(tryOffer("teenPending", "clean"));
});

test("approved 16-17: light daytime jobs only", async () => {
  for (const id of ["clean", "asap", "bike", "evening", "afternoon"]) await assertSucceeds(tryOffer("teenOk", id));
  for (const id of ["el", "windows", "moving", "late", "early", "long", "noSchedule"]) await assertFails(tryOffer("teenOk", id));
  await assertSucceeds(tryOffer("teenBandOnly", "clean"));
  await assertFails(tryOffer("teenBandOnly", "el"));
});

test("birthdays count: the birth date beats a stale age band", async () => {
  await assertSucceeds(tryOffer("sixteenToday", "clean"));
  await assertFails(tryOffer("sixteenToday", "el"));
  await assertSucceeds(tryOffer("eighteenToday", "el"));
});

test("the customer cannot assign the job to a helper the youth rules refuse", async () => {
  const assign = (jobId, workerId) => updateDoc(doc(as("cust"), "jobs", jobId), { status: "assigned", workerId, updatedAt: serverTimestamp() });
  await assertFails(assign("clean", "teen"));
  await assertFails(assign("clean", "kid"));
  // Job type limits are checked when the offer is created and again before payment (velio-api).
  await assertSucceeds(assign("clean", "teenOk"));
  await assertSucceeds(assign("el", "adult"));
});

test("accepting an offer in a transaction is refused for an unapproved youth helper", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "offers", "o-teen"), { ownerId: "teen", jobId: "clean", jobOwnerId: "cust", amount: 400, status: "pending", createdAt: T, updatedAt: T });
  });
  const cust = as("cust");
  await assert.rejects(
    runTransaction(cust, async (tx) => {
      await tx.get(doc(cust, "jobs", "clean"));
      tx.update(doc(cust, "offers", "o-teen"), { status: "accepted", updatedAt: serverTimestamp() });
      tx.update(doc(cust, "jobs", "clean"), { status: "assigned", workerId: "teen", updatedAt: serverTimestamp() });
    }),
  );
});

test("publishing: under 16 never, 16-17 only after approval, drafts are fine", async () => {
  const business = (uid, published) => ({ uid, companyName: "Test T.", published, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  const profile = (uid, published) => ({ uid, displayName: "Test T.", published, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  await assertFails(setDoc(doc(as("kid"), "businesses", "kid"), business("kid", true)));
  await assertSucceeds(setDoc(doc(as("kid"), "businesses", "kid"), business("kid", false)));
  await assertFails(setDoc(doc(as("teen"), "businesses", "teen"), business("teen", true)));
  await assertFails(setDoc(doc(as("teen"), "profiles", "teen"), profile("teen", true)));
  await assertSucceeds(setDoc(doc(as("teen"), "businesses", "teen"), business("teen", false)));
  await assertSucceeds(setDoc(doc(as("teen"), "profiles", "teen"), profile("teen", false)));
  await assertFails(updateDoc(doc(as("teen"), "businesses", "teen"), { published: true, updatedAt: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(as("teenOk"), "businesses", "teenOk"), business("teenOk", true)));
  await assertSucceeds(setDoc(doc(as("teenOk"), "profiles", "teenOk"), profile("teenOk", true)));
  await assertSucceeds(setDoc(doc(as("adult"), "businesses", "adult"), business("adult", true)));
});

test("nobody approves themselves: dob, ageBand, guardian, youthApproval and guardianApproval are server-only", async () => {
  const teen = as("teen");
  await assertSucceeds(updateDoc(doc(teen, "users", "teen"), { displayName: "Test T.", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(teen, "users", "teen"), { guardianApproval: { status: "approved" }, updatedAt: serverTimestamp() }));
  // A helper whose guardian approved (server wrote guardianApproval) can still edit their own profile.
  await env.withSecurityRulesDisabled(async (ctx) => updateDoc(doc(ctx.firestore(), "users", "teenOk"), { guardianApproval: { status: "approved", method: "link" } }));
  await assertSucceeds(updateDoc(doc(as("teenOk"), "users", "teenOk"), { displayName: "Test T.", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(as("teenOk"), "users", "teenOk"), { guardianApproval: { status: "revoked" }, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(teen, "users", "teen"), { youthApproval: { status: "approved" }, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(teen, "users", "teen"), { dob: "1990-01-01", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(teen, "users", "teen"), { ageBand: "adult", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(teen, "users", "teen"), { guardian: { name: "X Y" }, updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(as("fresh"), "users", "fresh"), { uid: "fresh", youthApproval: { status: "approved" }, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(as("fresh"), "users", "fresh"), { uid: "fresh", guardianApproval: { status: "approved" }, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  await assertSucceeds(setDoc(doc(as("fresh"), "users", "fresh"), { uid: "fresh", createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
});

test("guardianConsents is server-only", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), "guardianConsents", "h1"), { teenUid: "teen", status: "pending" }));
  await assertFails(getDoc(doc(as("teen"), "guardianConsents", "h1")));
  await assertFails(setDoc(doc(as("teen"), "guardianConsents", "h2"), { teenUid: "teen", status: "approved" }));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "guardianConsents", "h1")));
});
