/**
 * Edit / unsend of own plain text chat messages (like iMessage), enforced by firestore.rules.
 * Needs the Firestore emulator (e.g. 127.0.0.1:8089) and @firebase/rules-unit-testing.
 */
import { readFileSync } from "node:fs";
import test, { before, after, beforeEach } from "node:test";
import { assertFails, assertSucceeds, initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, deleteField, doc, setDoc, Timestamp, serverTimestamp, updateDoc } from "firebase/firestore";

const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8089").split(":");
  env = await initializeTestEnvironment({ projectId: "velio-rules-chat-edit", firestore: { rules, host, port: Number(port) } });
});
after(async () => env?.cleanup());

const ago = (ms) => Timestamp.fromMillis(Date.now() - ms);
const MIN = 60 * 1000;
const as = (uid) => env.authenticatedContext(uid).firestore();
const ref = (db, id) => doc(db, "chats", "ab", "messages", id);

async function seed(id, data) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "chats", "ab", "messages", id), data);
  });
}

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "chats", "ab"), { participantIds: ["a", "b"], createdAt: ago(MIN) });
  });
  await seed("fresh", { senderId: "a", text: "Hej", createdAt: ago(30 * 1000) });
  await seed("mid", { senderId: "a", text: "Hej", createdAt: ago(5 * MIN) });
  await seed("old", { senderId: "a", text: "Hej", createdAt: ago(16 * MIN) });
  await seed("five", { senderId: "a", text: "v5", createdAt: ago(MIN), editCount: 5, editedAt: ago(1000), history: ["v0", "v1", "v2", "v3", "v4"] });
  await seed("edited", { senderId: "a", text: "v1", createdAt: ago(MIN), editCount: 1, editedAt: ago(1000), history: ["v0"] });
  await seed("card", { senderId: "a", type: "booking_change", date: "idag", time: "14:00", place: "x", service: "Städ", status: "pending", createdAt: ago(MIN) });
  await seed("enc", { senderId: "a", text: 'VELIO_CARD:{"text":"x","card":{"kind":"request"}}', createdAt: ago(MIN) });
  await seed("jobcard", { senderId: "a", text: "Jag godkänner", jobId: "j1", createdAt: ago(30 * 1000) });
});

const edit = (db, id, before, extra = {}) =>
  updateDoc(ref(db, id), {
    text: "Hej!",
    editCount: (before.editCount ?? 0) + 1,
    editedAt: serverTimestamp(),
    history: [...(before.history ?? []), before.text],
    ...extra,
  });
const unsend = (db, id, extra = {}) =>
  updateDoc(ref(db, id), { text: deleteField(), history: deleteField(), unsent: true, unsentAt: serverTimestamp(), ...extra });

test("sender can edit own fresh text; edit count and history advance", async () => {
  await assertSucceeds(edit(as("a"), "fresh", { text: "Hej" }));
  await assertSucceeds(edit(as("a"), "edited", { text: "v1", editCount: 1, history: ["v0"] }));
  await assertSucceeds(edit(as("a"), "mid", { text: "Hej" }), "edit still ok after 5 minutes");
});

test("recipient, outsider and other fields cannot edit", async () => {
  await assertFails(edit(as("b"), "fresh", { text: "Hej" }));
  await assertFails(edit(as("c"), "fresh", { text: "Hej" }));
  await assertFails(edit(as("a"), "fresh", { text: "Hej" }, { jobId: "j2" }));
  await assertFails(edit(as("a"), "fresh", { text: "Hej" }, { createdAt: Timestamp.now() }));
});

test("edit refused after 15 minutes and after 5 edits", async () => {
  await assertFails(edit(as("a"), "old", { text: "Hej" }));
  await assertFails(edit(as("a"), "five", { text: "v5", editCount: 5, history: ["v0", "v1", "v2", "v3", "v4"] }));
});

test("edit must bump count by one, keep history exact, change text, and not turn into a card", async () => {
  await assertFails(edit(as("a"), "fresh", { text: "Hej" }, { editCount: 3 }));
  await assertFails(edit(as("a"), "fresh", { text: "Hej" }, { editCount: 0 }));
  await assertFails(edit(as("a"), "edited", { text: "v1", editCount: 1, history: [] }));
  await assertFails(updateDoc(ref(as("a"), "fresh"), { text: "Hej!", editCount: 1, editedAt: serverTimestamp() }));
  await assertFails(edit(as("a"), "fresh", { text: "Hej" }, { text: "Hej" }));
  await assertFails(edit(as("a"), "fresh", { text: "Hej" }, { text: "" }));
  await assertFails(edit(as("a"), "fresh", { text: "Hej" }, { text: 'VELIO_CARD:{"card":{}}' }));
  await assertFails(edit(as("a"), "fresh", { text: "Hej" }, { editedAt: Timestamp.fromMillis(Date.now() - 60 * MIN) }));
});

test("sender can unsend within 2 minutes; text and history are removed", async () => {
  await assertSucceeds(unsend(as("a"), "fresh"));
  await assertSucceeds(unsend(as("a"), "edited"));
});

test("unsend refused after 2 minutes, by the recipient, with text kept, or twice", async () => {
  await assertFails(unsend(as("a"), "mid"));
  await assertFails(unsend(as("b"), "fresh"));
  await assertFails(unsend(as("a"), "fresh", { text: "Hej" }));
  await assertSucceeds(unsend(as("a"), "fresh"));
  await assertFails(unsend(as("a"), "fresh"));
  await assertFails(edit(as("a"), "fresh", { text: "" }), "cannot edit an unsent message");
});

test("cards cannot be edited or unsent", async () => {
  await assertFails(edit(as("a"), "card", { text: "" }));
  await assertFails(unsend(as("a"), "card"));
  await assertFails(edit(as("a"), "enc", { text: 'VELIO_CARD:{"text":"x","card":{"kind":"request"}}' }));
  await assertFails(unsend(as("a"), "enc"));
});

test("text with jobId (plain reply) stays editable; existing card updates still work; sender delete kept for account deletion", async () => {
  await assertSucceeds(edit(as("a"), "jobcard", { text: "Jag godkänner" }));
  await assertSucceeds(updateDoc(ref(as("b"), "card"), { status: "accepted" }));
  await assertSucceeds(deleteDoc(ref(as("a"), "old")));
});
