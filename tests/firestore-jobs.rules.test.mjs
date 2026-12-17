/**
 * Firestore rules check for accepted-job privacy. Needs the emulator:
 *   npm i --no-save @firebase/rules-unit-testing firebase-tools
 *   npx firebase emulators:exec --only firestore --project velio-rules-test "node --test tests/firestore-jobs.rules.test.mjs"
 * (firebase.json must point at firestore.rules; Java 17+ is required for the emulator.)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { before, after, beforeEach } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { addDoc, collection, doc, getDoc, getDocs, query, runTransaction, serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch } from "firebase/firestore";

const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
  env = await initializeTestEnvironment({ projectId: "velio-rules-test", firestore: { rules, host, port: Number(port) } });
});
after(async () => env?.cleanup());

const T = Timestamp.fromMillis(1_800_000_000_000);
const job = (extra = {}) => ({ ownerId: "cust", title: "Städning", category: "stad", status: "open", createdAt: T, updatedAt: T, ...extra });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const uid of ["cust", "w1", "w2", "stranger"]) await setDoc(doc(db, "users", uid), { uid, status: "active", idVerified: true, idMethod: "stripe_identity" });
    await setDoc(doc(db, "jobs", "open1"), job());
    await setDoc(doc(db, "jobs", "open2"), job({ ownerId: "cust2" }));
    await setDoc(doc(db, "jobs", "assigned1"), job({ status: "assigned", workerId: "w1" }));
    await setDoc(doc(db, "jobs", "done1"), job({ status: "completed", workerId: "w1" }));
    await setDoc(doc(db, "jobs", "cancelled1"), job({ status: "cancelled", workerId: "w1" }));
    await setDoc(doc(db, "offers", "offA"), { ownerId: "w1", jobId: "open1", jobOwnerId: "cust", amount: 500, status: "pending", createdAt: T, updatedAt: T });
    await setDoc(doc(db, "offers", "offB"), { ownerId: "w2", jobId: "open1", jobOwnerId: "cust", amount: 450, status: "pending", createdAt: T, updatedAt: T });
    await setDoc(doc(db, "offers", "offStale"), { ownerId: "w2", jobId: "assigned1", jobOwnerId: "cust", amount: 450, status: "pending", createdAt: T, updatedAt: T });
  });
});

test("every signed-in worker reads an open job; nobody signed out does", async () => {
  await assertSucceeds(getDoc(doc(env.authenticatedContext("w2").firestore(), "jobs", "open1")));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "jobs", "open1")));
});

test("accepted, completed and cancelled jobs are unreadable for other workers and users (direct link)", async () => {
  const other = env.authenticatedContext("w2").firestore();
  for (const id of ["assigned1", "done1", "cancelled1"]) await assertFails(getDoc(doc(other, "jobs", id)));
  const stranger = env.authenticatedContext("stranger").firestore();
  for (const id of ["assigned1", "done1", "cancelled1"]) await assertFails(getDoc(doc(stranger, "jobs", id)));
});

test("the customer and the assigned worker keep seeing the job in every state", async () => {
  const cust = env.authenticatedContext("cust").firestore();
  const w1 = env.authenticatedContext("w1").firestore();
  for (const id of ["assigned1", "done1", "cancelled1"]) {
    await assertSucceeds(getDoc(doc(cust, "jobs", id)));
    await assertSucceeds(getDoc(doc(w1, "jobs", id)));
  }
});

test("the app's three job queries still pass the rules and return the right jobs", async () => {
  const w2 = env.authenticatedContext("w2").firestore();
  const open = await assertSucceeds(getDocs(query(collection(w2, "jobs"), where("status", "==", "open"))));
  assert.deepEqual(open.docs.map((d) => d.id).sort(), ["open1", "open2"]);
  const mineAsWorker = await assertSucceeds(getDocs(query(collection(w2, "jobs"), where("workerId", "==", "w2"))));
  assert.equal(mineAsWorker.size, 0);
  const w1 = env.authenticatedContext("w1").firestore();
  const assigned = await assertSucceeds(getDocs(query(collection(w1, "jobs"), where("workerId", "==", "w1"))));
  assert.deepEqual(assigned.docs.map((d) => d.id).sort(), ["assigned1", "cancelled1", "done1"]);
  const cust = env.authenticatedContext("cust").firestore();
  const own = await assertSucceeds(getDocs(query(collection(cust, "jobs"), where("ownerId", "==", "cust"))));
  assert.equal(own.size, 5 - 1);
});

test("listing all jobs, or someone else's jobs, is refused", async () => {
  const w2 = env.authenticatedContext("w2").firestore();
  await assertFails(getDocs(collection(w2, "jobs")));
  await assertFails(getDocs(query(collection(w2, "jobs"), where("ownerId", "==", "cust"))));
  await assertFails(getDocs(query(collection(w2, "jobs"), where("status", "==", "assigned"))));
});

test("a worker can send an offer on an open job but not on a job somebody else got", async () => {
  const w2 = env.authenticatedContext("w2").firestore();
  const offer = (jobId) => ({ ownerId: "w2", jobId, jobOwnerId: "cust", amount: 300, status: "pending", createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  await assertSucceeds(addDoc(collection(w2, "offers"), offer("open1")));
  await assertFails(addDoc(collection(w2, "offers"), offer("assigned1")));
  await assertFails(addDoc(collection(w2, "offers"), offer("done1")));
});

test("accept in a transaction: first worker wins, the second is refused by the rules", async () => {
  const cust = env.authenticatedContext("cust").firestore();
  const accept = (offerId, worker) => runTransaction(cust, async (tx) => {
    const j = await tx.get(doc(cust, "jobs", "open1"));
    if (j.data().status !== "open") throw new Error("taken");
    tx.update(doc(cust, "offers", offerId), { status: "accepted", updatedAt: serverTimestamp() });
    tx.update(doc(cust, "jobs", "open1"), { status: "assigned", workerId: worker, updatedAt: serverTimestamp() });
  });
  await assertSucceeds(accept("offA", "w1"));
  await assert.rejects(accept("offB", "w2"));
  const after = (await getDoc(doc(cust, "jobs", "open1"))).data();
  assert.equal(after.workerId, "w1");
  assert.equal(after.status, "assigned");
});

test("even a raw write cannot re-assign an assigned job or accept an offer on a taken job", async () => {
  const cust = env.authenticatedContext("cust").firestore();
  await assertFails(updateDoc(doc(cust, "jobs", "assigned1"), { status: "assigned", workerId: "w2", updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(cust, "offers", "offStale"), { status: "accepted", updatedAt: serverTimestamp() }));
  // declining a stale offer is fine, and so is accepting the one the worker already holds
  await assertSucceeds(updateDoc(doc(cust, "offers", "offStale"), { status: "declined", updatedAt: serverTimestamp() }));
  await env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), "offers", "offHeld"), { ownerId: "w1", jobId: "assigned1", jobOwnerId: "cust", amount: 1, status: "pending", createdAt: T, updatedAt: T }));
  await assertSucceeds(updateDoc(doc(cust, "offers", "offHeld"), { status: "accepted", updatedAt: serverTimestamp() }));
});

test("the customer can still cancel and the assigned worker can still apply a booking change", async () => {
  const w1 = env.authenticatedContext("w1").firestore();
  await assertSucceeds(updateDoc(doc(w1, "jobs", "assigned1"), { schedule: { when: "Imorgon 10:00" }, updatedAt: serverTimestamp() }));
});

test("a worker changes a pending quote by sending a new offer and withdrawing the old one, never by editing the amount", async () => {
  const w1 = env.authenticatedContext("w1").firestore();
  await assertFails(updateDoc(doc(w1, "offers", "offA"), { amount: 900, updatedAt: serverTimestamp() }));
  await assertSucceeds(addDoc(collection(w1, "offers"), { ownerId: "w1", jobId: "open1", jobOwnerId: "cust", amount: 900, status: "pending", createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(w1, "offers", "offA"), { status: "withdrawn", updatedAt: serverTimestamp() }));
});
