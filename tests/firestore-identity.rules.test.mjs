/**
 * Public names and the ID gate (see firestore.rules: publicIdentity, carriesPublicName, isIdVerified, private/parties).
 * Run like firestore-jobs.rules.test.mjs, with the Firestore emulator.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { before, after, beforeEach } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, serverTimestamp, Timestamp, updateDoc } from "firebase/firestore";

const rules = readFileSync(process.env.RULES_PATH || new URL("../firestore.rules", import.meta.url), "utf8");
let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
  env = await initializeTestEnvironment({ projectId: "velio-rules-identity", firestore: { rules, host, port: Number(port) } });
});
after(async () => env?.cleanup());

const T = Timestamp.fromMillis(1_800_000_000_000);
const VERIFIED = { status: "active", idVerified: true, idMethod: "stripe_identity" };
const job = (extra = {}) => ({ ownerId: "cust", title: "Städning", category: "stad", status: "open", createdAt: T, updatedAt: T, ...extra });
const profile = (uid, name, extra = {}) => ({ uid, displayName: name, published: false, createdAt: T, updatedAt: T, ...extra });
const business = (uid, name, extra = {}) => ({ uid, companyName: name, published: false, createdAt: T, updatedAt: T, ...extra });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users", "cust"), { uid: "cust", ...VERIFIED });
    await setDoc(doc(db, "users", "w1"), { uid: "w1", ...VERIFIED });
    await setDoc(doc(db, "users", "w2"), { uid: "w2", ...VERIFIED });
    await setDoc(doc(db, "users", "newbie"), { uid: "newbie", status: "active", createdAt: T, updatedAt: T });
    await setDoc(doc(db, "publicIdentity", "cust"), { uid: "cust", shortName: "Anna S.", publicName: "Anna S.", verified: true, kind: "private" });
    await setDoc(doc(db, "publicIdentity", "w1"), { uid: "w1", shortName: "Bo B.", publicName: "Bo B.", verified: true, kind: "private" });
    await setDoc(doc(db, "publicIdentity", "w2"), { uid: "w2", shortName: "Erik L.", publicName: "Lund Bygg AB", companyName: "Lund Bygg AB", orgNumber: "5567037485", verified: true, kind: "company" });
    await setDoc(doc(db, "publicIdentity", "newbie"), { uid: "newbie", shortName: "Nina", publicName: "Nina", verified: false, kind: "private" });
    await setDoc(doc(db, "jobs", "paid1"), job({ status: "assigned", workerId: "w1", paymentStatus: "succeeded" }));
    await setDoc(doc(db, "jobs", "paid1", "private", "parties"), { customerId: "cust", workerId: "w1", customerName: "Anna Svensson", workerName: "Bo Byggare", updatedAt: T });
  });
});

test("publicIdentity: signed-in users read it, nobody writes it, signed-out only sees companies", async () => {
  await assertSucceeds(getDoc(doc(env.authenticatedContext("w1").firestore(), "publicIdentity", "cust")));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "publicIdentity", "cust")));
  await assertSucceeds(getDoc(doc(env.unauthenticatedContext().firestore(), "publicIdentity", "w2")));
  const cust = env.authenticatedContext("cust").firestore();
  await assertFails(updateDoc(doc(cust, "publicIdentity", "cust"), { shortName: "Anna Svensson", publicName: "Anna Svensson" }));
  await assertFails(setDoc(doc(cust, "publicIdentity", "cust"), { uid: "cust", shortName: "X", publicName: "X" }));
});

test("a profile or business can only carry the server-set public name", async () => {
  const w1 = env.authenticatedContext("w1").firestore();
  await assertSucceeds(setDoc(doc(w1, "profiles", "w1"), profile("w1", "Bo B.")));
  await assertFails(setDoc(doc(w1, "profiles", "w1"), profile("w1", "Bo Byggare")));
  await assertFails(updateDoc(doc(w1, "profiles", "w1"), { displayName: "Bo Byggare" }));
  await assertSucceeds(setDoc(doc(w1, "businesses", "w1"), business("w1", "Bo B.")));
  await assertFails(setDoc(doc(w1, "businesses", "w1"), business("w1", "Super Bygg AB")));
  const w2 = env.authenticatedContext("w2").firestore();
  await assertSucceeds(setDoc(doc(w2, "businesses", "w2"), business("w2", "Lund Bygg AB")));
  await assertFails(updateDoc(doc(w2, "businesses", "w2"), { companyName: "Another AB" }));
});

test("publishing as a worker needs the ID check", async () => {
  const newbie = env.authenticatedContext("newbie").firestore();
  await assertSucceeds(setDoc(doc(newbie, "profiles", "newbie"), profile("newbie", "Nina")));
  await assertFails(setDoc(doc(newbie, "businesses", "newbie"), business("newbie", "Nina", { published: true })));
  await assertFails(updateDoc(doc(newbie, "profiles", "newbie"), { published: true }));
  const w1 = env.authenticatedContext("w1").firestore();
  await assertSucceeds(setDoc(doc(w1, "businesses", "w1"), business("w1", "Bo B.", { published: true })));
});

test("posting a job needs the ID check", async () => {
  await assertSucceeds(setDoc(doc(env.authenticatedContext("cust").firestore(), "jobs", "new1"), job()));
  await assertFails(setDoc(doc(env.authenticatedContext("newbie").firestore(), "jobs", "new2"), job({ ownerId: "newbie" })));
});

test("a client cannot mark itself verified or set the verified name; it can set its own first name", async () => {
  const newbie = env.authenticatedContext("newbie").firestore();
  const base = { uid: "newbie", status: "active", createdAt: T, updatedAt: T };
  await assertFails(setDoc(doc(newbie, "users", "newbie"), { ...base, idVerified: true, idMethod: "stripe_identity" }));
  await assertFails(updateDoc(doc(newbie, "users", "newbie"), { verifiedName: "Nina Ek", updatedAt: T }));
  await assertFails(updateDoc(doc(newbie, "users", "newbie"), { verifiedNameSource: "document", updatedAt: T }));
  await assertSucceeds(updateDoc(doc(newbie, "users", "newbie"), { firstName: "Nina", updatedAt: T }));
});

test("full legal names are readable only by the customer and the booked worker", async () => {
  for (const [uid, ok] of [["cust", true], ["w1", true], ["w2", false], ["newbie", false]]) {
    const ref = doc(env.authenticatedContext(uid).firestore(), "jobs", "paid1", "private", "parties");
    if (ok) await assertSucceeds(getDoc(ref));
    else await assertFails(getDoc(ref));
  }
  await assertFails(setDoc(doc(env.authenticatedContext("cust").firestore(), "jobs", "paid1", "private", "parties"), { customerName: "x" }));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "jobs", "paid1", "private", "parties")));
});

test("a review carries the reviewer's public short name, not a typed name", async () => {
  const cust = env.authenticatedContext("cust").firestore();
  const review = (name) => ({ reviewerId: "cust", workerId: "w1", rating: 5, reviewerName: name, createdAt: T, updatedAt: T });
  await assertSucceeds(setDoc(doc(cust, "reviews", "cust_w1"), review("Anna S.")));
  await assertSucceeds(setDoc(doc(cust, "reviews", "cust_w1"), review("Anna")));
  await assertFails(setDoc(doc(cust, "reviews", "cust_w1"), review("Anna Svensson")));
  await assertFails(setDoc(doc(cust, "reviews", "cust_w1"), review("Kalle")));
});
