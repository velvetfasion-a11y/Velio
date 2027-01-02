import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { before, after, beforeEach } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, deleteField, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";

const rules = readFileSync(process.env.RULES_PATH || new URL("../firestore.rules", import.meta.url), "utf8");
let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
  env = await initializeTestEnvironment({ projectId: "demo-velio-mandatory", firestore: { rules, host, port: Number(port) } });
});
after(async () => env?.cleanup());
const T = Timestamp.fromMillis(1_800_000_000_000);
const IMG = "data:image/jpeg;base64,AAAA";
const IMG2 = "data:image/jpeg;base64,BBBB";
const as = (uid) => env.authenticatedContext(uid, uid === "admin" ? { admin: true } : {}).firestore();
const job = (extra = {}) => ({ ownerId: "cust", title: "Städning", description: "Städa hemma", category: "stad", status: "open", photos: [IMG], schedule: { when: "Imorgon", rate: "hour" }, createdAt: T, updatedAt: T, ...extra });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const uid of ["cust", "w1", "other"]) await setDoc(doc(db, "users", uid), { uid, status: "active", idVerified: true, idMethod: "stripe_identity" });
    await setDoc(doc(db, "jobs/open"), job());
    await setDoc(doc(db, "jobs/pending"), job({ status: "pending_review" }));
    await setDoc(doc(db, "jobs/rejected"), job({ status: "rejected" }));
    await setDoc(doc(db, "jobs/assigned"), job({ status: "assigned", workerId: "w1" }));
    await setDoc(doc(db, "jobs/paid"), job({ status: "assigned", workerId: "w1", paymentStatus: "succeeded", paidAt: T, paymentIntentId: "pi_test" }));
    await setDoc(doc(db, "jobs/paying"), job({ paymentStatus: "processing" }));
    await setDoc(doc(db, "jobs/completed"), job({ status: "completed", workerId: "w1" }));
    await setDoc(doc(db, "jobs/cancelled"), job({ status: "cancelled" }));
    await setDoc(doc(db, "photos/cust"), { uid: "cust", avatar: IMG, work: [IMG], updatedAt: T });
    await setDoc(doc(db, "chats/c1"), { participantIds: ["cust", "w1"], createdAt: T });
  });
});
const edit = (id, patch, uid = "cust") => updateDoc(doc(as(uid), "jobs", id), { ...patch, updatedAt: serverTimestamp() });

test("clients create jobs only as pending_review", async () => {
  await assertSucceeds(setDoc(doc(as("cust"), "jobs/new"), job({ status: "pending_review" })));
  for (const status of ["open", "rejected", "assigned", "completed"]) {
    await assertFails(setDoc(doc(as("cust"), "jobs/new2"), job({ status })));
  }
});

test("clients cannot publish any job from another state", async () => {
  for (const id of ["pending", "rejected", "assigned", "paid", "completed", "cancelled"]) {
    await assertFails(edit(id, { status: "open" }));
    await assertFails(edit(id, { status: "open" }, "w1"));
  }
  for (const id of ["pending", "rejected"]) {
    await assertFails(getDoc(doc(as("other"), "jobs", id)));
    await assertSucceeds(getDoc(doc(as("cust"), "jobs", id)));
    await assertSucceeds(getDoc(doc(as("admin"), "jobs", id)));
  }
});

test("changing visible content of an open job requires pending_review", async () => {
  for (const patch of [{ title: "Ny titel" }, { description: "Ny beskrivning" }, { description: deleteField() }, { category: "trad" }, { schedule: { when: "Imorgon", rate: "hour", jobTitle: "Dold titel" } }]) {
    await assertFails(edit("open", patch));
  }
  await assertFails(edit("open", { photos: [IMG2] }));
  await assertFails(edit("open", { title: "Ny titel", status: "assigned", workerId: "w1" }));
  await assertFails(edit("paying", { title: "Ny titel", status: "pending_review" }));
  await assertSucceeds(edit("open", { title: "Ny titel", description: "Ny text", status: "pending_review", lastActiveAt: serverTimestamp() }));
  await assertFails(getDoc(doc(as("other"), "jobs", "open")));
});

test("price changes, schedule changes, accepting and cancelling still work", async () => {
  await assertSucceeds(edit("open", { price: 300, priceType: "fixed" }));
  await assertSucceeds(edit("open", { schedule: { when: "På fredag", rate: "hour" } }));
  await assertSucceeds(edit("assigned", { schedule: { when: "På lördag", rate: "hour" } }, "w1"));
  await assertSucceeds(edit("open", { status: "assigned", workerId: "w1" }));
  await assertSucceeds(edit("assigned", {
    status: "cancelled", cancelledBy: "w1", cancelReason: "Kan inte", cancelledAt: serverTimestamp(),
  }, "w1"));
});

test("assigned and paid jobs keep their content and payment fields", async () => {
  for (const id of ["assigned", "paid"]) {
    await assertFails(edit(id, { description: "Ogranskad text" }));
    await assertFails(edit(id, { description: "Ogranskad text" }, "w1"));
    await assertFails(edit(id, { title: "Ogranskad titel", status: "pending_review" }));
    await assertFails(edit(id, { paymentStatus: "refunded" }));
  }
  await assertSucceeds(getDoc(doc(as("w1"), "jobs/paid")));
  await assertFails(edit("open", { paymentStatus: "succeeded" }));
});

test("clients cannot publish avatars or work photos directly, but can remove them", async () => {
  await assertFails(setDoc(doc(as("other"), "photos/other"), { uid: "other", avatar: IMG, updatedAt: T }));
  await assertFails(setDoc(doc(as("cust"), "photos/cust"), { uid: "cust", avatar: IMG2, updatedAt: T }, { merge: true }));
  await assertFails(setDoc(doc(as("cust"), "photos/cust"), { uid: "cust", work: [IMG, IMG2], updatedAt: T }, { merge: true }));
  await assertSucceeds(getDoc(doc(as("other"), "photos/cust")));
  await assertSucceeds(setDoc(doc(as("cust"), "photos/cust"), { uid: "cust", avatar: deleteField(), work: [], updatedAt: T }, { merge: true }));
  await assertSucceeds(deleteDoc(doc(as("cust"), "photos/cust")));
});

test("plain chat works and clients cannot send or edit embedded images", async () => {
  const msg = (text) => ({ senderId: "cust", text, createdAt: serverTimestamp() });
  await assertSucceeds(setDoc(doc(as("cust"), "chats/c1/messages/m1"), msg("Hej!\nVi ses imorgon.")));
  await assertSucceeds(setDoc(doc(as("cust"), "chats/c1/messages/card"), msg('VELIO_CARD:{"text":"Fråga","card":{"kind":"request"}}')));
  await assertFails(setDoc(doc(as("cust"), "chats/c1/messages/img"), msg(IMG)));
  await assertFails(setDoc(doc(as("cust"), "chats/c1/messages/img2"), msg("Hej\nDATA:IMAGE/jpeg;base64,AAAA")));
  await assertFails(updateDoc(doc(as("cust"), "chats/c1/messages/m1"), {
    text: IMG, editCount: 1, editedAt: serverTimestamp(), history: ["Hej!\nVi ses imorgon."],
  }));
});
