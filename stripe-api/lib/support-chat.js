import { FieldValue } from "firebase-admin/firestore";
import { writeAudit } from "./audit.js";
import { pushToUsers, safePush } from "./push.js";

/**
 * "Chatta med VELIO": two-way support threads in supportThreads/{id}/messages.
 * Users write through POST /api/support/threads(/:id/messages). Admins reply through the admin API,
 * and can start a chat with any user through POST /api/support/admin/start (admin only).
 */

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

const id = (value) => String(value || "").trim().slice(0, 128);

/** Keeps the attached job/payment on the thread so the admin sees it even after later messages. */
export function contextPatch(body = {}) {
  const patch = {};
  const jobId = id(body.jobId);
  const paymentId = id(body.paymentId);
  if (jobId) patch.jobId = jobId;
  if (paymentId) patch.paymentId = paymentId;
  return patch;
}

async function latestThreadFor(db, uid) {
  const snap = await db.collection("supportThreads").where("customerId", "==", uid).limit(20).get();
  const list = snap.docs.map((doc) => ({ ref: doc.ref, id: doc.id, ...doc.data() }));
  const stamp = (value) => (value && typeof value.toMillis === "function" ? value.toMillis() : 0);
  list.sort((a, b) => (stamp(b.lastMessageAt) || stamp(b.updatedAt)) - (stamp(a.lastMessageAt) || stamp(a.updatedAt)));
  return list.find((thread) => thread.status !== "closed") || list[0] || null;
}

async function notifyUser(db, uid, threadId, text, deps) {
  const body = text.length > 140 ? text.slice(0, 139) + "…" : text;
  await db
    .collection("users")
    .doc(uid)
    .collection("notifications")
    .doc(`support-${threadId}-${Date.now()}`)
    .set({ kind: "info", title: "VELIO Support", body, route: "support", createdAt: new Date().toISOString(), read: false })
    .catch(() => undefined);
  await safePush(() => pushToUsers(db, [uid], { title: "VELIO Support", body, thread: `support-${threadId}`, data: { kind: "support", route: "support", threadId } }, deps.push || {}));
}

/**
 * Admin starts (or continues) a support chat with a user and sends the first message.
 * Uses the user's open thread when there is one, reopens the latest closed one otherwise, else creates a thread.
 */
export async function adminStartSupportChat(db, adminUid, body = {}, deps = {}) {
  const uid = id(body.userId);
  const text = String(body.text || "").trim().slice(0, 4000);
  if (!uid || uid.includes("/")) fail(400, "Välj en användare");
  if (!text) fail(400, "Skriv ett meddelande");
  const user = await db.collection("users").doc(uid).get();
  if (!user.exists) fail(404, "Användaren finns inte");
  const context = contextPatch(body);
  const existing = await latestThreadFor(db, uid);
  const ref = existing ? existing.ref : db.collection("supportThreads").doc();
  const created = !existing;
  if (created) {
    await ref.set({
      customerId: uid,
      participantIds: [uid],
      status: "pending",
      topic: String(body.topic || "VELIO Support").slice(0, 80),
      startedByAdmin: true,
      ...context,
      lastMessagePreview: text.slice(0, 140),
      lastMessageAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  } else {
    await ref.set(
      { status: "pending", ...context, lastMessagePreview: text.slice(0, 140), lastMessageAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
  }
  const message = await ref.collection("messages").add({ senderId: adminUid, senderRole: "admin", text, createdAt: FieldValue.serverTimestamp() });
  await writeAudit(db, adminUid, "support.start", "support", ref.id, { userId: uid, created, reopened: Boolean(existing && existing.status === "closed"), length: text.length, ...context });
  await notifyUser(db, uid, ref.id, text, deps);
  return { id: ref.id, messageId: message.id, created, reopened: Boolean(existing && existing.status === "closed") };
}

/** Admin reads a thread with its messages (for the Chatta panel). */
export async function adminReadSupportThread(db, threadId) {
  const thread = await db.collection("supportThreads").doc(id(threadId)).get();
  if (!thread.exists) fail(404, "Tråden finns inte");
  const messages = await thread.ref.collection("messages").limit(200).get();
  const iso = (value) => (value && typeof value.toDate === "function" ? value.toDate().toISOString() : null);
  return {
    thread: { id: thread.id, ...thread.data(), updatedAt: iso(thread.data().updatedAt) },
    messages: messages.docs
      .map((doc) => ({ id: doc.id, ...doc.data(), createdAt: iso(doc.data().createdAt) }))
      .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || ""))),
  };
}

/** The admin's support thread with one user, if any. */
export async function adminSupportThreadForUser(db, uid) {
  const thread = await latestThreadFor(db, id(uid));
  if (!thread) return { thread: null, messages: [] };
  return adminReadSupportThread(db, thread.id);
}

/** Admin reply inside the Chatta panel. Same storage as Mer > Support replies. */
export async function adminReplySupport(db, adminUid, threadId, body = {}, deps = {}) {
  const text = String(body.text || "").trim().slice(0, 4000);
  if (!text) fail(400, "Skriv ett svar");
  const ref = db.collection("supportThreads").doc(id(threadId));
  const thread = await ref.get();
  if (!thread.exists) fail(404, "Tråden finns inte");
  await ref.collection("messages").add({ senderId: adminUid, senderRole: "admin", text, createdAt: FieldValue.serverTimestamp() });
  await ref.set({ status: "pending", lastMessagePreview: text.slice(0, 140), lastMessageAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await writeAudit(db, adminUid, "support.reply", "support", ref.id, { length: text.length });
  const uid = thread.data().customerId;
  if (uid) await notifyUser(db, uid, ref.id, text, deps);
  return { ok: true };
}

/** Mer > Support "Svara": same in-app notification and push as an admin-started chat.
 *  The reply is already saved, so a notification problem must not fail the request. */
export async function notifySupportReply(db, threadId, text, deps = {}) {
  try {
    const thread = await db.collection("supportThreads").doc(threadId).get();
    const uid = thread.exists ? thread.data()?.customerId : null;
    if (uid) await notifyUser(db, uid, threadId, text, deps);
  } catch (error) {
    console.warn("VELIO support: notification skipped", error?.message || error);
  }
}
