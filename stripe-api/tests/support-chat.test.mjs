import assert from "node:assert/strict";
import test from "node:test";
import { fakeDb } from "./fakes.mjs";
import { adminReplySupport, adminStartSupportChat, adminSupportThreadForUser, contextPatch } from "../lib/support-chat.js";

const seed = (threads = {}) => ({ users: { w1: { firstName: "Bo" } }, supportThreads: threads });

test("admin starts a chat with a user: creates the thread, admin message, audit and notification", async () => {
  const db = fakeDb(seed());
  const result = await adminStartSupportChat(db, "admin1", { userId: "w1", text: "Hej! Vi kollar din utbetalning." });
  assert.equal(result.created, true);
  const thread = db.raw("supportThreads", result.id);
  assert.equal(thread.customerId, "w1");
  assert.equal(thread.startedByAdmin, true);
  assert.equal(thread.status, "pending");
  const messages = await db.collection("supportThreads").doc(result.id).collection("messages").get();
  assert.equal(messages.docs[0].data().senderRole, "admin");
  const audit = await db.collection("auditLogs").get();
  assert.equal(audit.docs[0].data().action, "support.start");
  const notes = await db.collection("users").doc("w1").collection("notifications").get();
  assert.equal(notes.docs.length, 1);
  assert.equal(notes.docs[0].data().route, "support");
});

test("admin continues the user's open thread instead of creating a second one", async () => {
  const db = fakeDb(seed({ t1: { customerId: "w1", status: "open", topic: "Uttag" } }));
  const result = await adminStartSupportChat(db, "admin1", { userId: "w1", text: "Hej", jobId: "job9" });
  assert.equal(result.id, "t1");
  assert.equal(result.created, false);
  assert.equal(db.raw("supportThreads", "t1").jobId, "job9");
});

test("admin reopens a closed thread, and bad input is rejected", async () => {
  const db = fakeDb(seed({ t1: { customerId: "w1", status: "closed" } }));
  const result = await adminStartSupportChat(db, "admin1", { userId: "w1", text: "Hej igen" });
  assert.equal(result.reopened, true);
  assert.equal(db.raw("supportThreads", "t1").status, "pending");
  await assert.rejects(adminStartSupportChat(db, "admin1", { userId: "nobody", text: "x" }), /finns inte/);
  await assert.rejects(adminStartSupportChat(db, "admin1", { userId: "w1", text: "  " }), /Skriv/);
});

test("admin reply in the Chatta panel lands in the same thread and is audited", async () => {
  const db = fakeDb(seed({ t1: { customerId: "w1", status: "open" } }));
  await adminReplySupport(db, "admin1", "t1", { text: "Svar" });
  const view = await adminSupportThreadForUser(db, "w1");
  assert.equal(view.thread.id, "t1");
  assert.equal(view.messages[0].text, "Svar");
  const audit = await db.collection("auditLogs").get();
  assert.equal(audit.docs[0].data().action, "support.reply");
});

test("context patch keeps job and payment ids", () => {
  assert.deepEqual(contextPatch({ jobId: " j1 ", paymentId: "pi_1" }), { jobId: "j1", paymentId: "pi_1" });
  assert.deepEqual(contextPatch({}), {});
});
