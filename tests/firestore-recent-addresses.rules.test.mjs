/**
 * Senaste addresses: users/{uid}/private/recentAddresses is readable and writable only by that user.
 * Run with the Firestore emulator.
 */
import { readFileSync } from "node:fs";
import test, { before, after, beforeEach } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";

const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8089").split(":");
  env = await initializeTestEnvironment({ projectId: "velio-rules-test", firestore: { rules, host, port: Number(port) } });
});
after(async () => env?.cleanup());
beforeEach(async () => env.clearFirestore());

const as = (uid) => env.authenticatedContext(uid).firestore();
const ref = (db, uid, id = "recentAddresses") => doc(db, "users", uid, "private", id);
const body = (ownerId, extra = {}) => ({ ownerId, items: [{ line: "Gatan 1, Solna", usedAt: 1 }], dismissed: [], updatedAt: serverTimestamp(), ...extra });

test("owner can create, read, update and delete own Senaste list", async () => {
  await assertSucceeds(setDoc(ref(as("a"), "a"), body("a")));
  await assertSucceeds(getDoc(ref(as("a"), "a")));
  await assertSucceeds(setDoc(ref(as("a"), "a"), body("a", { dismissed: ["gatan 2, solna"] })));
  await assertSucceeds(deleteDoc(ref(as("a"), "a")));
});

test("other users and signed-out visitors cannot read or write it", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => setDoc(ref(ctx.firestore(), "a"), { ownerId: "a", items: [], dismissed: [] }));
  await assertFails(getDoc(ref(as("b"), "a")));
  await assertFails(setDoc(ref(as("b"), "a"), body("b")));
  await assertFails(deleteDoc(ref(as("b"), "a")));
  const anon = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(ref(anon, "a")));
  await assertFails(setDoc(ref(anon, "a"), body("a")));
});

test("shape is checked: ownerId, list sizes, fields, server time", async () => {
  await assertFails(setDoc(ref(as("a"), "a"), body("b")));
  await assertFails(setDoc(ref(as("a"), "a"), body("a", { extra: 1 })));
  await assertFails(setDoc(ref(as("a"), "a"), body("a", { items: Array.from({ length: 11 }, (_, i) => ({ line: "x" + i, usedAt: i })) })));
  await assertFails(setDoc(ref(as("a"), "a"), body("a", { updatedAt: new Date(0) })));
  await assertFails(setDoc(ref(as("a"), "a", "other"), body("a")));
});
