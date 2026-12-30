/**
 * Rules for growth features:
 * - businesses/{uid}.goldUntil is server/admin-only (cannot be set on create or changed on update by clients)
 * - businesses/{uid} allows lastActiveAt, languages (<= 10), selfEmployed, hiringCompany
 * - helperCvs/{uid} denies all client reads and writes
 * - helperCvMeta/{uid} is owner/admin readable only and denies all client writes
 */
import { readFileSync } from "node:fs";
import test, { before, after, beforeEach } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, Timestamp } from "firebase/firestore";

const rules = readFileSync(new URL("/workspace/velio-jobhide/firestore.rules", import.meta.url), "utf8");
let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
  env = await initializeTestEnvironment({ projectId: "velio-rules-growth", firestore: { rules, host, port: Number(port) } });
});
after(async () => env?.cleanup());

const T = Timestamp.fromMillis(1_800_000_000_000);
const T2 = Timestamp.fromMillis(1_800_600_000_000);
const as = (uid) => env.authenticatedContext(uid).firestore();

const baseBiz = (uid) => ({
  uid,
  companyName: "Anna S.",
  published: true,
  createdAt: T,
  updatedAt: T,
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const uid of ["a", "b"]) {
      await setDoc(doc(db, "users", uid), { uid, status: "active", idVerified: true, idMethod: "stripe_identity" });
      await setDoc(doc(db, "publicIdentity", uid), { publicName: "Anna S.", shortName: "Anna S.", kind: "private" });
    }
    await setDoc(doc(db, "helperCvs", "a"), { uid: "a", fileName: "cv.pdf", pdfBase64: "JVBERi0=", summary: { skills: ["foto"] } });
    await setDoc(doc(db, "helperCvMeta", "a"), { uid: "a", hasCv: true, fileName: "cv.pdf", analysisStatus: "ready" });
  });
});

test("clients cannot set or modify goldUntil on businesses/{uid}", async () => {
  // Create with goldUntil must fail
  await assertFails(setDoc(doc(as("a"), "businesses", "a"), { ...baseBiz("a"), goldUntil: T2 }));
  // Normal create succeeds
  await assertSucceeds(setDoc(doc(as("a"), "businesses", "a"), baseBiz("a")));
  // Client update adding goldUntil must fail
  await assertFails(updateDoc(doc(as("a"), "businesses", "a"), { goldUntil: T2, updatedAt: T2 }));
  // Server writes goldUntil; client can still update other fields while keeping goldUntil unchanged
  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), "businesses", "a"), { goldUntil: T2 });
  });
  await assertSucceeds(updateDoc(doc(as("a"), "businesses", "a"), { lastActiveAt: T2, updatedAt: T2 }));
  // Client cannot extend goldUntil
  await assertFails(updateDoc(doc(as("a"), "businesses", "a"), { goldUntil: Timestamp.fromMillis(1_900_000_000_000), updatedAt: T2 }));
});

test("owner can save lastActiveAt, languages, selfEmployed, and hiringCompany within bounds", async () => {
  await assertSucceeds(
    setDoc(doc(as("a"), "businesses", "a"), {
      ...baseBiz("a"),
      lastActiveAt: T,
      languages: ["Svenska", "Engelska"],
      selfEmployed: true,
      hiringCompany: false,
    }),
  );
  // Too many languages (> 10) fails
  await assertFails(
    updateDoc(doc(as("a"), "businesses", "a"), {
      languages: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"],
      updatedAt: T2,
    }),
  );
});

test("helperCvs denies all client reads and writes; helperCvMeta is owner-read-only", async () => {
  await assertFails(getDoc(doc(as("a"), "helperCvs", "a")));
  await assertFails(getDoc(doc(as("b"), "helperCvs", "a")));
  await assertFails(setDoc(doc(as("a"), "helperCvs", "a"), { uid: "a", fileName: "x.pdf" }));
  await assertFails(deleteDoc(doc(as("a"), "helperCvs", "a")));

  await assertSucceeds(getDoc(doc(as("a"), "helperCvMeta", "a")));
  await assertFails(getDoc(doc(as("b"), "helperCvMeta", "a")));
  await assertFails(setDoc(doc(as("a"), "helperCvMeta", "a"), { uid: "a", hasCv: true }));
  await assertFails(deleteDoc(doc(as("a"), "helperCvMeta", "a")));
});
