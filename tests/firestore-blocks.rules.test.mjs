/**
 * Blocking (see firestore.rules: blocks, chats, offers) and the consent record on users/{uid}.
 * Run like firestore-ratings.rules.test.mjs, with the Firestore emulator.
 */
import { readFileSync } from "node:fs";
import test, { before, after, beforeEach } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { addDoc, collection, deleteDoc, doc, getDoc, setDoc, Timestamp, serverTimestamp } from "firebase/firestore";

const rules = readFileSync(new URL("/workspace/velio-jobhide/firestore.rules", import.meta.url), "utf8");
let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
  env = await initializeTestEnvironment({ projectId: "velio-rules-test", firestore: { rules, host, port: Number(port) } });
});
after(async () => env?.cleanup());

const T = Timestamp.fromMillis(1_800_000_000_000);
const as = (uid) => env.authenticatedContext(uid).firestore();
const offer = (ownerId) => ({ ownerId, jobId: "j1", jobOwnerId: "a", amount: 500, status: "pending", createdAt: T, updatedAt: T });
const message = (senderId) => ({ senderId, text: "Hej", createdAt: T });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const uid of ["a", "b", "c"]) await setDoc(doc(db, "users", uid), { uid, status: "active" });
    await setDoc(doc(db, "jobs", "j1"), { ownerId: "a", title: "Städning", category: "stad", status: "open", createdAt: T, updatedAt: T });
    await setDoc(doc(db, "chats", "ab"), { participantIds: ["a", "b"], createdAt: T });
  });
});

const block = (blocker, blocked) => setDoc(doc(as(blocker), "blocks", blocker + "_" + blocked), { blockerId: blocker, blockedId: blocked, createdAt: serverTimestamp() });

test("a block is created by the blocker only, with the right id, and never against yourself", async () => {
  await assertSucceeds(block("a", "b"));
  await assertFails(setDoc(doc(as("c"), "blocks", "a_b2"), { blockerId: "a", blockedId: "b2", createdAt: serverTimestamp() }), "cannot block as someone else");
  await assertFails(setDoc(doc(as("a"), "blocks", "wrong"), { blockerId: "a", blockedId: "b", createdAt: serverTimestamp() }), "id must be blocker_blocked");
  await assertFails(setDoc(doc(as("a"), "blocks", "a_a"), { blockerId: "a", blockedId: "a", createdAt: serverTimestamp() }), "no self-block");
  await assertFails(setDoc(doc(as("a"), "blocks", "a_c"), { blockerId: "a", blockedId: "c", createdAt: serverTimestamp(), extra: 1 }));
});

test("only the blocker reads or removes a block; the blocked person cannot see it", async () => {
  await assertSucceeds(block("a", "b"));
  await assertSucceeds(getDoc(doc(as("a"), "blocks", "a_b")));
  await assertFails(getDoc(doc(as("b"), "blocks", "a_b")));
  await assertFails(deleteDoc(doc(as("b"), "blocks", "a_b")));
  await assertSucceeds(deleteDoc(doc(as("a"), "blocks", "a_b")));
});

test("a blocked person cannot message the blocker, and the blocker cannot message them; others are not affected", async () => {
  await assertSucceeds(addDoc(collection(as("b"), "chats", "ab", "messages"), message("b")));
  await assertSucceeds(block("a", "b"));
  await assertFails(addDoc(collection(as("b"), "chats", "ab", "messages"), message("b")));
  await assertFails(addDoc(collection(as("a"), "chats", "ab", "messages"), message("a")));
  await assertSucceeds(deleteDoc(doc(as("a"), "blocks", "a_b")));
  await assertSucceeds(addDoc(collection(as("b"), "chats", "ab", "messages"), message("b")));
});

test("a blocked person cannot start a new chat with the blocker", async () => {
  await assertSucceeds(block("a", "b"));
  await env.withSecurityRulesDisabled(async (ctx) => { await deleteDoc(doc(ctx.firestore(), "chats", "ab")); });
  await assertFails(addDoc(collection(as("b"), "chats"), { participantIds: ["b", "a"], createdAt: serverTimestamp() }));
  await assertSucceeds(addDoc(collection(as("c"), "chats"), { participantIds: ["c", "a"], createdAt: serverTimestamp() }));
});

test("a blocked person cannot send an offer on the blocker's job", async () => {
  await assertSucceeds(setDoc(doc(as("c"), "offers", "o-c"), offer("c")));
  await assertSucceeds(block("a", "b"));
  await assertFails(setDoc(doc(as("b"), "offers", "o-b"), offer("b")));
  await assertSucceeds(deleteDoc(doc(as("a"), "blocks", "a_b")));
  await assertSucceeds(setDoc(doc(as("b"), "offers", "o-b"), offer("b")));
});

test("a report is accepted and readable by the reporter only", async () => {
  const report = { reporterId: "b", targetType: "user", targetId: "a", targetUid: "a", reason: "abuse", note: "Hotfull", status: "open", createdAt: serverTimestamp() };
  const ref = await assertSucceeds(addDoc(collection(as("b"), "reports"), report));
  await assertSucceeds(getDoc(doc(as("b"), "reports", ref.id)));
  await assertFails(getDoc(doc(as("a"), "reports", ref.id)));
  await assertFails(addDoc(collection(as("b"), "reports"), { ...report, reporterId: "a" }));
});

test("the terms acceptance is recorded on the user document at creation", async () => {
  await assertSucceeds(setDoc(doc(as("n"), "users", "n"), { uid: "n", accountType: "private", termsVersion: "2026-12-11", termsAcceptedAt: serverTimestamp(), createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(as("m"), "users", "m"), { uid: "m", termsVersion: 5, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
});
