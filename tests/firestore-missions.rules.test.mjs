/** Adult-only, unlimited services, public location and mission lifecycle rules. Needs the Firestore emulator. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { before, after, beforeEach } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteField, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";

const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
  env = await initializeTestEnvironment({ projectId: "velio-rules-missions", firestore: { rules, host, port: Number(port) } });
});
after(async () => env?.cleanup());

const T = Timestamp.fromMillis(1_700_000_000_000);
const as = (uid) => env.authenticatedContext(uid).firestore();
const seed = (path, data) => env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), path), data));
const job = (extra = {}) => ({ ownerId: "cust", title: "Plantering", category: "trad", status: "open", createdAt: T, updatedAt: T, ...extra });
const refresh = () => ({ updatedAt: serverTimestamp(), lastActiveAt: serverTimestamp(), noticeSentAt: null });
const republish = () => ({ ...refresh(), status: "open", reopenedAt: serverTimestamp(), archivedAt: deleteField(), renotifiedAt: deleteField(), renotifyCount: 0 });

beforeEach(async () => {
  await env.clearFirestore();
  for (const uid of ["cust", "adult", "minor", "legacy"]) {
    const age = uid === "minor" ? { ageBand: "under_18", adultVerified: false } : uid === "legacy" ? { ageBand: "youth_16_17" } : { ageBand: "adult", adultVerified: true };
    await seed("users/" + uid, { uid, status: "active", idVerified: true, idMethod: "stripe_identity", createdAt: T, updatedAt: T, ...age });
    await seed("publicIdentity/" + uid, { uid, shortName: "Test T.", publicName: "Test T.", verified: true, kind: "private" });
  }
  await seed("jobs/open1", job({ noticeSentAt: T, renotifyCount: 2, renotifiedAt: T }));
  await seed("jobs/old", job({ status: "archived", archivedAt: T, noticeSentAt: T, renotifyCount: 2, renotifiedAt: T }));
  await seed("jobs/taken", job({ status: "assigned", workerId: "adult" }));
});

test("only adults can publish a helper profile, post a mission or send an offer", async () => {
  const biz = (uid) => ({ uid, companyName: "Test T.", published: true, createdAt: T, updatedAt: T });
  const offer = (uid) => ({ ownerId: uid, jobId: "open1", jobOwnerId: "cust", amount: 300, status: "pending", createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  await assertSucceeds(setDoc(doc(as("adult"), "businesses", "adult"), biz("adult")));
  await assertSucceeds(setDoc(doc(as("adult"), "offers", "adult-offer"), offer("adult")));
  for (const uid of ["minor", "legacy"]) {
    await assertFails(setDoc(doc(as(uid), "businesses", uid), biz(uid)));
    await assertFails(setDoc(doc(as(uid), "profiles", uid), { uid, displayName: "Test T.", published: true, createdAt: T, updatedAt: T }));
    await assertFails(setDoc(doc(as(uid), "jobs", uid), job({ ownerId: uid })));
    await assertFails(setDoc(doc(as(uid), "offers", uid), offer(uid)));
    await assertFails(updateDoc(doc(as("cust"), "jobs", "open1"), { status: "assigned", workerId: uid, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(as(uid), "users", uid), { ageBand: "adult", adultVerified: true, updatedAt: serverTimestamp() }));
  }
});

test("helpers can list any number of services", async () => {
  const many = Array.from({ length: 40 }, (_, i) => "service" + i);
  await assertSucceeds(setDoc(doc(as("adult"), "businesses", "adult"), { uid: "adult", companyName: "Test T.", published: true, services: many, createdAt: T, updatedAt: T }));
  await assertSucceeds(setDoc(doc(as("adult"), "profiles", "adult"), { uid: "adult", displayName: "Test T.", published: true, categories: many, createdAt: T, updatedAt: T }));
});

test("public profiles accept a town but not a street address or postcode", async () => {
  const db = as("adult");
  const biz = { uid: "adult", companyName: "Test T.", published: true, createdAt: T, updatedAt: T };
  const profile = { uid: "adult", displayName: "Test T.", published: true, createdAt: T, updatedAt: T };
  await assertFails(setDoc(doc(db, "businesses", "adult"), { ...biz, serviceArea: "Storgatan 4, 824 30 Strömsbruk · 50 km" }));
  await assertFails(setDoc(doc(db, "businesses", "adult"), { ...biz, serviceArea: "Storgatan · 50 km" }));
  await assertFails(setDoc(doc(db, "profiles", "adult"), { ...profile, city: "824 30 Strömsbruk" }));
  await assertSucceeds(setDoc(doc(db, "businesses", "adult"), { ...biz, serviceArea: "Strömsbruk · 50 km" }));
  await assertSucceeds(setDoc(doc(db, "profiles", "adult"), { ...profile, city: "Strömsbruk" }));
  await assertFails(updateDoc(doc(db, "profiles", "adult"), { city: "Storgatan, Strömsbruk" }));
});

test("only the customer can refresh an open mission", async () => {
  await assertFails(updateDoc(doc(as("adult"), "jobs", "open1"), refresh()));
  await assertFails(updateDoc(doc(as("cust"), "jobs", "taken"), refresh()));
  await assertFails(updateDoc(doc(as("cust"), "jobs", "open1"), { ...refresh(), lastActiveAt: Timestamp.fromMillis(2_000_000_000_000) }));
  await assertFails(updateDoc(doc(as("cust"), "jobs", "open1"), { noticeSentAt: null, title: "Ändrad", updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(as("cust"), "jobs", "open1"), refresh()));
  const data = (await getDoc(doc(as("cust"), "jobs", "open1"))).data();
  assert.equal(data.noticeSentAt, null);
  assert.equal(data.renotifyCount, 2);
  await assertSucceeds(updateDoc(doc(as("cust"), "jobs", "open1"), { title: "Plantering av träd", updatedAt: serverTimestamp(), lastActiveAt: serverTimestamp() }));
});

test("archived missions are private to the customer, who can republish them", async () => {
  await assertFails(getDoc(doc(as("adult"), "jobs", "old")));
  await assertSucceeds(getDoc(doc(as("cust"), "jobs", "old")));
  await assertFails(setDoc(doc(as("adult"), "offers", "o"), { ownerId: "adult", jobId: "old", jobOwnerId: "cust", amount: 300, status: "pending", createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(as("adult"), "jobs", "old"), republish()));
  await assertFails(updateDoc(doc(as("cust"), "jobs", "taken"), republish()));
  await assertFails(updateDoc(doc(as("cust"), "jobs", "open1"), { status: "archived", updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(as("cust"), "jobs", "old"), republish()));
  await assertSucceeds(getDoc(doc(as("adult"), "jobs", "old")));
  const data = (await getDoc(doc(as("cust"), "jobs", "old"))).data();
  assert.equal(data.renotifyCount, 0);
  assert.equal(data.archivedAt, undefined);
});

test("customers read their own mission notices and can only mark them read", async () => {
  await seed("users/cust/notifications/mission-stale-open1", { kind: "info", title: "Behöver du fortfarande hjälp?", body: "Uppdatera", jobId: "open1", read: false, createdAt: new Date().toISOString() });
  const ref = (uid) => doc(as(uid), "users", "cust", "notifications", "mission-stale-open1");
  await assertSucceeds(getDoc(ref("cust")));
  await assertFails(getDoc(ref("adult")));
  await assertSucceeds(updateDoc(ref("cust"), { read: true }));
  await assertFails(updateDoc(ref("cust"), { title: "Ändrad" }));
});
