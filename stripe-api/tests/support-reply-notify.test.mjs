import assert from "node:assert/strict";
import test from "node:test";
import { register } from "node:module";
import { fakeDb } from "./fakes.mjs";

const T1 = "a".repeat(64);
const T2 = "b".repeat(64);

// Run the real admin handler against an in-memory database.
register(new URL("../tests/support-reply-loader.mjs", import.meta.url));

const { default: adminHandler } = await import("../api/admin/[...path].js");
const { notifySupportReply } = await import("../lib/support-chat.js");

const setup = () => {
  globalThis.__supportTestDb = fakeDb({
    users: { w1: { firstName: "Bo" }, other: {} },
    supportThreads: { t1: { customerId: "w1", status: "open" }, orphan: { status: "open" } },
    pushTokens: { [T1]: { uid: "w1", env: "production" }, [T2]: { uid: "other", env: "production" } },
  });
  globalThis.__supportTestPushes = [];
  return globalThis.__supportTestDb;
};

async function reply(id, text) {
  let status = 200;
  let body;
  const res = {
    setHeader() {},
    status(code) { status = code; return this; },
    json(data) { body = data; return this; },
    end() { return this; },
  };
  await adminHandler({ method: "POST", url: "/api/admin/multi", headers: {}, query: { p: "support/" + id + "/messages", path: ["multi"] }, body: { text } }, res);
  return { status, body };
}

test("Mer > Support Svara saves the reply and notifies the thread's user in-app and by push", async () => {
  const db = setup();
  const result = await reply("t1", "  Pengarna är på ditt konto nu.  ");
  assert.equal(result.status, 200, JSON.stringify(result.body));

  const messages = await db.collection("supportThreads").doc("t1").collection("messages").get();
  assert.equal(messages.docs.length, 1);
  assert.equal(messages.docs[0].data().senderRole, "admin");

  const notes = await db.collection("users").doc("w1").collection("notifications").get();
  assert.equal(notes.docs.length, 1);
  assert.equal(notes.docs[0].data().title, "VELIO Support");
  assert.equal(notes.docs[0].data().body, "Pengarna är på ditt konto nu.");
  assert.equal(notes.docs[0].data().route, "support");
  assert.equal(notes.docs[0].data().read, false);
  assert.equal((await db.collection("users").doc("other").collection("notifications").get()).docs.length, 0);

  assert.equal(globalThis.__supportTestPushes.length, 1);
  const push = globalThis.__supportTestPushes[0];
  assert.deepEqual(push.uids, ["w1"]);
  assert.equal(push.note.body, "Pengarna är på ditt konto nu.");
  assert.equal(push.note.data.route, "support");

  const audit = await db.collection("auditLogs").get();
  assert.equal(audit.docs[0].data().action, "support.reply");
});

test("an empty Svara reply is rejected and sends nothing", async () => {
  const db = setup();
  const result = await reply("t1", " ");
  assert.equal(result.status, 400);
  assert.equal(globalThis.__supportTestPushes.length, 0);
  assert.equal((await db.collection("users").doc("w1").collection("notifications").get()).docs.length, 0);
});

test("reply notification never throws for a missing thread or a database error", async () => {
  const db = setup();
  await notifySupportReply(db, "missing", "Hej");
  await notifySupportReply(db, "orphan", "Hej");
  assert.equal(globalThis.__supportTestPushes.length, 0);
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    await notifySupportReply({ collection() { throw new Error("db down"); } }, "t1", "Hej");
  } finally {
    console.warn = warn;
  }
});
