/**
 * Two-way ratings (see firestore.rules: ratings, reviews, publicIdentity). The ledger and the public reviews are written by
 * velio-api only, so from the app nobody can create, edit or delete a rating, whoever they are.
 * Run like firestore-jobs.rules.test.mjs, with the Firestore emulator.
 */
import { readFileSync } from "node:fs";
import test, { before, after, beforeEach } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, Timestamp, updateDoc, where } from "firebase/firestore";

const rules = readFileSync(new URL("/workspace/velio-jobhide/firestore.rules", import.meta.url), "utf8");
let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
  env = await initializeTestEnvironment({ projectId: "velio-rules-test", firestore: { rules, host, port: Number(port) } });
});
after(async () => env?.cleanup());

const T = Timestamp.fromMillis(1_800_000_000_000);
const ledger = (extra = {}) => ({ jobId: "j1", raterId: "cust", rateeId: "w1", raterRole: "customer", stars: 5, comment: "Bra", raterName: "Anna S.", createdAt: T, ...extra });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const uid of ["cust", "w1", "stranger"]) await setDoc(doc(db, "users", uid), { uid, status: "active" });
    await setDoc(doc(db, "admins", "boss"), { uid: "boss" });
    await setDoc(doc(db, "jobs", "j1"), { ownerId: "cust", title: "Städning", category: "stad", status: "completed", workerId: "w1", createdAt: T, updatedAt: T });
    await setDoc(doc(db, "ratings", "j1_customer"), ledger());
    await setDoc(doc(db, "ratings", "j1_worker"), ledger({ raterId: "w1", rateeId: "cust", raterRole: "worker", raterName: "Bo B." }));
    await setDoc(doc(db, "reviews", "j1_customer"), { reviewerId: "cust", workerId: "w1", rating: 5, text: "Bra", reviewerName: "Anna S.", jobId: "j1", createdAt: T, updatedAt: T });
    await setDoc(doc(db, "publicIdentity", "w1"), { uid: "w1", shortName: "Bo B.", publicName: "Bo B.", kind: "private", ratingAvg: 5, ratingCount: 1, customerRatingAvg: 0, customerRatingCount: 0 });
  });
});

const as = (uid) => env.authenticatedContext(uid).firestore();

test("nobody can create a rating from the app: not the customer, not the worker, not a stranger", async () => {
  await assertFails(setDoc(doc(as("cust"), "ratings", "j2_customer"), ledger({ jobId: "j2" })));
  await assertFails(setDoc(doc(as("w1"), "ratings", "j2_worker"), ledger({ jobId: "j2", raterId: "w1", rateeId: "cust", raterRole: "worker" })));
  await assertFails(setDoc(doc(as("stranger"), "ratings", "j1_stranger"), ledger({ raterId: "stranger" })));
  await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), "ratings", "j3_customer"), ledger({ jobId: "j3" })));
});

test("a rating cannot be edited or deleted, not even by the person who gave it", async () => {
  await assertFails(updateDoc(doc(as("cust"), "ratings", "j1_customer"), { stars: 1 }));
  await assertFails(setDoc(doc(as("cust"), "ratings", "j1_customer"), ledger({ stars: 1 })));
  await assertFails(deleteDoc(doc(as("cust"), "ratings", "j1_customer")));
  await assertFails(updateDoc(doc(as("w1"), "ratings", "j1_customer"), { stars: 1 }), "the person who was rated cannot change it either");
  await assertFails(updateDoc(doc(as("stranger"), "ratings", "j1_worker"), { stars: 1 }));
});

test("a worker cannot touch the public review a customer left, nor add one for themselves", async () => {
  await assertFails(updateDoc(doc(as("w1"), "reviews", "j1_customer"), { rating: 1 }));
  await assertFails(deleteDoc(doc(as("w1"), "reviews", "j1_customer")));
  await assertFails(setDoc(doc(as("w1"), "reviews", "w1_w1"), { reviewerId: "w1", workerId: "w1", rating: 5, createdAt: T, updatedAt: T }));
  await assertFails(updateDoc(doc(as("cust"), "reviews", "j1_customer"), { rating: 1 }), "even the author cannot rewrite a review");
  await assertFails(deleteDoc(doc(as("cust"), "reviews", "j1_customer")));
  await assertFails(setDoc(doc(as("stranger"), "reviews", "stranger_w1"), { reviewerId: "stranger", workerId: "w1", rating: 1, createdAt: T, updatedAt: T }));
});

test("reviews of a worker are public; the ledger is read only by who wrote it", async () => {
  await assertSucceeds(getDoc(doc(env.unauthenticatedContext().firestore(), "reviews", "j1_customer")));
  await assertSucceeds(getDocs(query(collection(as("stranger"), "reviews"), where("workerId", "==", "w1"))));
  await assertSucceeds(getDoc(doc(as("cust"), "ratings", "j1_customer")));
  await assertSucceeds(getDoc(doc(as("w1"), "ratings", "j1_worker")));
  await assertSucceeds(getDocs(query(collection(as("cust"), "ratings"), where("raterId", "==", "cust"))));
  // What a worker wrote about a customer is not shown to the customer or anyone else.
  await assertFails(getDoc(doc(as("cust"), "ratings", "j1_worker")));
  await assertFails(getDoc(doc(as("stranger"), "ratings", "j1_customer")));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "ratings", "j1_customer")));
  await assertFails(getDocs(query(collection(as("cust"), "ratings"), where("rateeId", "==", "cust"))));
  await assertFails(getDocs(collection(as("stranger"), "ratings")));
  await assertSucceeds(getDoc(doc(env.authenticatedContext("boss").firestore(), "ratings", "j1_worker")));
});

test("the averages are server-written: nobody can set their own rating or count", async () => {
  await assertSucceeds(getDoc(doc(as("stranger"), "publicIdentity", "w1")));
  await assertFails(updateDoc(doc(as("w1"), "publicIdentity", "w1"), { ratingAvg: 5, ratingCount: 99 }));
  await assertFails(updateDoc(doc(as("cust"), "publicIdentity", "w1"), { ratingAvg: 1 }));
  await assertFails(setDoc(doc(as("cust"), "publicIdentity", "cust"), { uid: "cust", shortName: "Anna S.", customerRatingAvg: 5, customerRatingCount: 50 }));
  await assertFails(setDoc(doc(as("w1"), "profiles", "w1"), { uid: "w1", displayName: "Bo B.", published: false, createdAt: T, updatedAt: T, rating: 5, reviewCount: 99 }));
});
