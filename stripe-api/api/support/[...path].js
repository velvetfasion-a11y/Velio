import { FieldValue } from "firebase-admin/firestore";
import { applyCors } from "../../lib/cors.js";
import { adminDb, userFromRequest } from "../../lib/firebase.js";
import { upsertAlert } from "../../lib/alerts.js";
import { cancelJobForUser } from "../../lib/cancel-job.js";
import { deleteCvForUser, getCvStatusForUser, uploadCvForUser } from "../../lib/cv.js";
import { applyBookingChangeForUser } from "../../lib/booking-change.js";
import { notifyForUser, registerDevice, unregisterDevice } from "../../lib/push.js";
import { syncIdentityForUser } from "../../lib/public-identity.js";
import { submitRating } from "../../lib/ratings.js";
import { handleClientError } from "../../lib/client-error.js";
import { userFromRequest as optionalUser } from "../../lib/firebase.js";
import { answerGuardianConsent, declareDob, requestGuardianConsent, viewGuardianConsent, youthStatusForUser } from "../../lib/youth.js";

/** The caller's uid when a valid Firebase token is sent, otherwise "" (the guardian page works signed out). */
async function optionalUid(req) {
  if (!String(req.headers.authorization || "").trim()) return "";
  try {
    return (await optionalUser(req)).uid || "";
  } catch {
    return "";
  }
}

function parts(req) {
  const value = req.query.p || req.query.path;
  if (Array.isArray(value)) return value;
  return String(value || "").split("/").filter(Boolean);
}

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  // Client error reports (VE-20), reached as /api/client-error via the rewrite in vercel.json. Sign-in optional.
  const urlPath = String(req.url || "").split("?")[0];
  if (parts(req)[0] === "client-error" || /(^|\/)client-error\/?$/.test(urlPath)) return handleClientError(req, res, { adminDb, userFromRequest: optionalUser });
  try {
    const [root, id, action] = parts(req);
    // Guardian consent page (/vardnadshavare): public, the one-time link token is the key (lib/youth.js).
    if (root === "guardian" && id === "view") return res.status(200).json(await viewGuardianConsent(adminDb(), req.body || {}));
    if (root === "guardian" && id === "answer") {
      const signedInUid = await optionalUid(req);
      return res.status(200).json(await answerGuardianConsent(adminDb(), req.body || {}, { req, signedInUid }));
    }
    const user = await userFromRequest(req);
    const db = adminDb();
    if (req.method === "POST" && root === "jobs" && id && action === "cancel") {
      const result = await cancelJobForUser(db, user.uid, id, req.body?.reason, { keepOpen: Boolean(req.body?.keepOpen) });
      return res.status(200).json(result);
    }
    // Private helper CV PDF upload, status & delete (lib/cv.js).
    if (root === "cv" && id === "upload") return res.status(200).json(await uploadCvForUser(db, user.uid, req.body || {}));
    if (root === "cv" && id === "status") return res.status(200).json(await getCvStatusForUser(db, user.uid));
    if (root === "cv" && id === "delete") return res.status(200).json(await deleteCvForUser(db, user.uid));
    if (req.method === "POST" && root === "jobs" && id && action === "change") {
      const result = await applyBookingChangeForUser(db, user.uid, id, req.body?.messageId);
      return res.status(200).json(result);
    }
    // Real iOS push: device registration and "I just wrote something" events (see lib/push.js).
    if (root === "push" && id === "register") return res.status(200).json(await registerDevice(db, user.uid, req.body || {}));
    if (root === "push" && id === "unregister") return res.status(200).json(await unregisterDevice(db, user.uid, req.body || {}));
    if (root === "push" && id === "notify") {
      const result = await notifyForUser(db, user.uid, req.body || {});
      return res.status(200).json({ ok: true, sent: result?.sent || 0 });
    }
    // Public name card (publicIdentity/{uid}): the app calls this after sign-in, after the first name is saved and before a worker publishes.
    if (root === "identity" && id === "sync") return res.status(200).json(await syncIdentityForUser(db, user.uid, req.body || {}));
    // Youth helpers 16-17 (lib/youth.js): age status, self-declared birth date when the ID check had none, guardian request.
    if (root === "youth" && id === "status") return res.status(200).json(await youthStatusForUser(db, user.uid));
    if (root === "youth" && id === "dob") return res.status(200).json(await declareDob(db, user.uid, req.body || {}));
    if (root === "youth" && id === "request") return res.status(200).json(await requestGuardianConsent(db, user.uid, req.body || {}));
    // Two-way ratings after a finished job (lib/ratings.js).
    if (root === "ratings" && id === "submit") return res.status(200).json(await submitRating(db, user.uid, req.body || {}));
    if (root === "threads" && !id) {
      const text = String(req.body?.text || "").trim().slice(0, 4000);
      if (text.length < 2) return res.status(400).json({ error: "Skriv ett meddelande" });
      const topic = String(req.body?.topic || "Övrigt").slice(0, 80);
      const jobId = String(req.body?.jobId || "").slice(0, 128);
      const existing = await db.collection("supportThreads").where("customerId", "==", user.uid).limit(10).get();
      const open = existing.docs.find((doc) => doc.data().status !== "closed" && (doc.data().topic || "") === topic);
      const ref = open ? open.ref : db.collection("supportThreads").doc();
      if (!open) {
        await ref.set({
          customerId: user.uid,
          participantIds: [user.uid],
          status: "open",
          topic,
          jobId,
          lastMessagePreview: text.slice(0, 140),
          lastMessageAt: FieldValue.serverTimestamp(),
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        await ref.set({ status: "open", lastMessagePreview: text.slice(0, 140), lastMessageAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
      await ref.collection("messages").add({
        senderId: user.uid,
        senderRole: "customer",
        text,
        createdAt: FieldValue.serverTimestamp(),
      });
      await upsertAlert(db, {
        key: `support_waiting:${ref.id}`,
        type: "support_waiting",
        severity: "info",
        title: "Support väntar",
        body: text.slice(0, 140),
        userId: user.uid,
        jobId,
      });
      return res.status(200).json({ id: ref.id });
    }
    if (root === "threads" && id && action === "messages") {
      const thread = await db.collection("supportThreads").doc(id).get();
      if (!thread.exists || thread.data().customerId !== user.uid) return res.status(403).json({ error: "Du kan inte skriva här" });
      const text = String(req.body?.text || "").trim().slice(0, 4000);
      if (!text) return res.status(400).json({ error: "Skriv ett meddelande" });
      await thread.ref.collection("messages").add({
        senderId: user.uid,
        senderRole: "customer",
        text,
        createdAt: FieldValue.serverTimestamp(),
      });
      await thread.ref.set({ status: "open", lastMessagePreview: text.slice(0, 140), lastMessageAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return res.status(200).json({ ok: true });
    }
    return res.status(404).json({ error: "Okänd väg" });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ error: status < 500 && error.message ? error.message : "Något gick fel. Försök igen om en stund.", ...(status < 500 && error.code ? { code: error.code } : {}) });
  }
}
