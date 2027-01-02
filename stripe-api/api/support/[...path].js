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
import { accountAdultStatus } from "../../lib/adult-only.js";
import { requireAdmin } from "../../lib/firebase.js";
import { contextPatch, adminStartSupportChat, adminSupportThreadForUser, adminReplySupport } from "../../lib/support-chat.js";
import { getGoldStatusForUser, handleAppleServerNotification, verifyApplePurchaseForUser } from "../../lib/apple-iap.js";
import { assertModerationJobOwner, recordModerationReport, runModerationCheck } from "../../lib/moderation.js";
import { publishModeratedJob, moderateProfilePhotos, moderateChatImage } from "../../lib/moderation-publish.js";
import { getPublicRegistrationMap } from "../../lib/registration-map.js";

function parts(req) {
  const value = req.query.p || req.query.path;
  if (Array.isArray(value)) return value;
  return String(value || "").split("/").filter(Boolean);
}

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST" && req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  // Client error reports (VE-20), reached as /api/client-error via the rewrite in vercel.json. Sign-in optional.
  const urlPath = String(req.url || "").split("?")[0];
  if (parts(req)[0] === "client-error" || /(^|\/)client-error\/?$/.test(urlPath)) return handleClientError(req, res, { adminDb, userFromRequest: optionalUser });
  // App Store Server Notifications v2 webhook (cryptographically JWS-verified; no Firebase user token).
  if (parts(req)[0] === "iap-apple-notifications" || /(^|\/)iap\/apple-notifications\/?$/.test(urlPath)) {
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    try {
      const db = adminDb();
      return res.status(200).json(await handleAppleServerNotification(db, req.body || {}));
    } catch (error) {
      const status = error.status || 500;
      return res.status(status).json({ error: status < 500 && error.message ? error.message : "Ogiltig notis" });
    }
  }
  try {
    const [root, id, action] = parts(req);
    // Public aggregate only; exact counts without personal data.
    if (root === "registration-map" && !id) {
      if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
      // Public aggregate data is shared across visitors; cached responses must keep CORS.
      res.setHeader("Access-Control-Allow-Origin", "*");
      const stats = await getPublicRegistrationMap(adminDb());
      if (req.query?.legacy === "1") {
        const { getWebsiteNeighbourStats } = await import("../../lib/website-neighbour-stats.js");
        const neighbours = await getWebsiteNeighbourStats(adminDb());
        res.setHeader("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=300");
        return res.status(200).json({ ...stats, neighbours });
      }
      res.setHeader("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=300");
      return res.status(200).json(stats);
    }
    // Admin starts or continues a support chat with a user (Chatta button in the admin).
    if (root === "admin") {
      const admin = await requireAdmin(req);
      const db = adminDb();
      if (req.method === "POST" && id === "start") return res.status(200).json(await adminStartSupportChat(db, admin.uid, req.body || {}));
      if (req.method === "GET" && id === "user" && action) return res.status(200).json(await adminSupportThreadForUser(db, action));
      if (req.method === "POST" && id === "threads" && action) return res.status(200).json(await adminReplySupport(db, admin.uid, action, req.body || {}));
      return res.status(404).json({ error: "Okänd väg" });
    }
    if (root === "iap-status" || /(^|\/)iap\/status\/?$/.test(urlPath)) {
      if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
      const user = await userFromRequest(req);
      const db = adminDb();
      return res.status(200).json(await getGoldStatusForUser(db, user.uid));
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const user = await userFromRequest(req);
    const db = adminDb();
    if (req.method === "POST" && root === "jobs" && id && action === "cancel") {
      const result = await cancelJobForUser(db, user.uid, id, req.body?.reason, { keepOpen: Boolean(req.body?.keepOpen) });
      return res.status(200).json(result);
    }
    // Content moderation check for job text/photos, chat images & profile photos.
    if (root === "moderate" && !id) {
      const body = req.body || {};
      const hasJobId = body.jobId !== undefined && body.jobId !== null && body.jobId !== "";
      if (hasJobId) await assertModerationJobOwner(db, body.jobId, user.uid);
      if (hasJobId && body.publish === true) {
        return res.status(200).json(await publishModeratedJob(db, { jobId: body.jobId, uid: user.uid }));
      }
      if (body.purpose === "profile_photos") {
        return res.status(200).json(await moderateProfilePhotos(db, { uid: user.uid, avatar: body.avatar, work: body.work }));
      }
      if (body.purpose === "chat_image") {
        return res.status(200).json(await moderateChatImage(db, { uid: user.uid, chatId: body.chatId, image: body.image, jobId: null }));
      }
      const type = String(body.type || "job").slice(0, 40);
      const text = typeof body.text === "string" ? body.text.slice(0, 8000) : "";
      const images = Array.isArray(body.images)
        ? body.images.filter((v) => typeof v === "string" && /^data:image\//.test(v)).slice(0, 5)
        : [];
      const outcome = await runModerationCheck({ text, images });
      let reportId = null;
      if (outcome.decision === "block" || outcome.decision === "review") {
        reportId = await recordModerationReport(db, {
          type,
          uid: user.uid,
          jobId: hasJobId ? body.jobId : null,
          messageId: body.messageId || null,
          conversationId: body.conversationId || null,
          text,
          images,
          outcome,
        });
      }
      return res.status(200).json({
        decision: outcome.decision,
        category: outcome.category,
        csamSuspected: outcome.csamSuspected,
        userMessage: outcome.userMessage,
        reportId,
        provider: outcome.provider,
      });
    }
    if (root === "moderate-attach" && !id) {
      const reportId = String(req.body?.reportId || "").trim().slice(0, 128);
      const jobId = req.body?.jobId;
      if (!reportId || !jobId) return res.status(400).json({ error: "Saknar reportId eller jobId" });
      const ref = db.collection("moderationReports").doc(reportId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.uid !== user.uid) return res.status(404).json({ error: "Rapporten finns inte" });
      await assertModerationJobOwner(db, jobId, user.uid);
      if (snap.data()?.enforcement && snap.data()?.jobId !== jobId) {
        return res.status(409).json({ error: "Ärendet kan inte flyttas till ett annat uppdrag" });
      }
      await ref.set({ jobId, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return res.status(200).json({ ok: true });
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
    // Age comes only from the identity check. Retry retrieval when Stripe has not returned a birth date yet.
    if (root === "identity" && id === "age") return res.status(200).json({ status: await accountAdultStatus(db, user.uid) });
    // Two-way ratings after a finished job (lib/ratings.js).
    if (root === "ratings" && id === "submit") return res.status(200).json(await submitRating(db, user.uid, req.body || {}));
    // Apple In-App Purchase (Guldram weekly subscription) verification.
    if (root === "iap-verify" || /(^|\/)iap\/verify\/?$/.test(urlPath)) {
      return res.status(200).json(await verifyApplePurchaseForUser(db, user.uid, req.body || {}));
    }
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
          ...contextPatch(req.body || {}),
          lastMessagePreview: text.slice(0, 140),
          lastMessageAt: FieldValue.serverTimestamp(),
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } else {
        await ref.set({ status: "open", ...contextPatch(req.body || {}), lastMessagePreview: text.slice(0, 140), lastMessageAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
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
      await thread.ref.set({ status: "open", ...contextPatch(req.body || {}), lastMessagePreview: text.slice(0, 140), lastMessageAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return res.status(200).json({ ok: true });
    }
    return res.status(404).json({ error: "Okänd väg" });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ error: status < 500 && error.message ? error.message : "Något gick fel. Försök igen om en stund.", ...(status < 500 && error.code ? { code: error.code } : {}) });
  }
}
