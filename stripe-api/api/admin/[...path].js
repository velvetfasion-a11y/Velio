import { FieldValue } from "firebase-admin/firestore";
import { addOfferPrices, enrichAlerts, getJobDetail } from "../../lib/admin-details.js";
import { applyCors } from "../../lib/cors.js";
import { adminAuth, adminDb, requireAdmin } from "../../lib/firebase.js";
import { reviewModeratedReport, validId, jobContent } from "../../lib/moderation-publish.js";
import { jobContentHash } from "../../lib/moderation-core.js";
import { writeAudit } from "../../lib/audit.js";
import { notifySupportReply } from "../../lib/support-chat.js";
import { workerPartOfRefundOre } from "../../lib/money.js";
import { scheduleOrTransfer } from "../../lib/payouts.js";
import { stripeClient } from "../../lib/stripe.js";
import { clientError } from "../../lib/api-errors.js";
import {
  buildCaseExport,
  buildDac7Report,
  buildRevenueReport,
  caseExportToCsv,
  dac7ToCsv,
  getChatMessages,
  getOverview,
  getUserChats,
  getUserTimelineAndLinks,
  globalSearch,
  resolveNationalId,
} from "../../lib/admin-tools.js";

export function parts(req) {
  const query = req.query || {};
  const route = query.path ?? query["...path"];
  // Multi-segment admin URLs are rewritten to /api/admin/multi?p=... in vercel.json.
  const rewritten = route === "multi" || (Array.isArray(route) && route.length === 1 && route[0] === "multi");
  const value = rewritten && query.p ? query.p : route ?? query.p;
  if (Array.isArray(value) && value.length) return value;
  if (typeof value === "string" && value.trim()) return value.split("/").filter(Boolean);
  const urlPath = String(req.url || "").split("?")[0];
  const marker = "/api/admin/";
  const at = urlPath.indexOf(marker);
  if (at === -1) return [];
  return urlPath.slice(at + marker.length).split("/").filter(Boolean).map((part) => decodeURIComponent(part));
}

function stamp(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  return null;
}

function publicUser(id, data, reveal) {
  const next = {
    uid: id,
    email: data.email || "",
    phone: data.phone || "",
    displayName: data.displayName || "",
    accountType: data.accountType || "private",
    orgNumber: data.orgNumber || "",
    status: data.status || "active",
    statusReason: data.statusReason || "",
    stripeAccountId: data.stripeAccountId || "",
    stripeOnboardingStatus: data.stripeOnboardingStatus || "",
    stripeAccountState: data.stripeAccountState || "",
    stripeRequirements: data.stripeRequirements || [],
    idVerified: data.idVerified === true,
    idMethod: data.idMethod || "",
    createdAt: stamp(data.createdAt),
  };
  if (reveal) next.nationalId = data.nationalId || "";
  return next;
}

async function listJobs(db) {
  try {
    const snap = await db.collection("jobs").orderBy("updatedAt", "desc").limit(60).get();
    return snap.docs;
  } catch {
    const snap = await db.collection("jobs").limit(60).get();
    return snap.docs;
  }
}

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  try {
    const admin = await requireAdmin(req);
    const db = adminDb();
    const path = parts(req);
    const [root, id, action] = path;

    if (req.method === "GET" && root === "overview") {
      return res.status(200).json(await getOverview(db));
    }

    if (req.method === "GET" && root === "registrations" && id === "by-county" && !action) {
      const { loadRegistrationStats } = await import("../../lib/registration-map.js");
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).json(await loadRegistrationStats(db));
    }

    if (req.method === "GET" && root === "search") {
      const q = String(req.query.q || "").trim();
      return res.status(200).json(await globalSearch(db, q));
    }

    if (req.method === "GET" && root === "revenue") {
      const range = String(req.query.range || "month");
      const appleRate = req.query.appleRate !== undefined ? Number(req.query.appleRate) : 15;
      let stripe = null;
      try {
        stripe = stripeClient();
      } catch {
        stripe = null;
      }
      const report = await buildRevenueReport(db, stripe, { range, appleRate });
      return res.status(200).json(report);
    }

    if (req.method === "GET" && root === "dac7") {
      const year = Number(req.query.year) || new Date().getUTCFullYear();
      const reveal = req.query.reveal === "1";
      const format = String(req.query.format || "json").toLowerCase();
      let stripe = null;
      try {
        stripe = stripeClient();
      } catch {
        stripe = null;
      }
      const report = await buildDac7Report(db, stripe, { year, reveal });
      await writeAudit(db, admin.uid, format === "csv" ? "dac7.export_csv" : "dac7.view", "dac7", String(year), {
        year,
        reveal,
        sellers: report.summary.sellerCount,
      });
      if (reveal) {
        await writeAudit(db, admin.uid, "user.reveal_national_id", "dac7", String(year), { count: report.summary.sellerCount });
      }
      if (format === "csv") {
        const csv = dac7ToCsv(report);
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", 'attachment; filename="velio-dac7-ku90-' + year + '.csv"');
        return res.status(200).send(csv);
      }
      return res.status(200).json(report);
    }

    if (req.method === "GET" && root === "chats" && id && action === "messages") {
      const result = await getChatMessages(db, id);
      await writeAudit(db, admin.uid, "chat.access", "chat", id, { jobId: result.chat.jobId || "" });
      return res.status(200).json(result);
    }

    if (req.method === "GET" && root === "alerts" && id && !action) {
      const snap = await db.collection("alerts").doc(id).get();
      if (!snap.exists) return res.status(404).json({ error: "Larmet finns inte" });
      const [alert] = await enrichAlerts(db, [{ id: snap.id, ...snap.data() }], adminAuth, true);
      await writeAudit(db, admin.uid, "alert.view", "alert", id, { jobId: alert.jobId || "", userId: alert.userId || "" });
      return res.status(200).json({ alert });
    }

    if (req.method === "GET" && root === "alerts") {
      const snap = await db.collection("alerts").limit(80).get();
      const status = String(req.query.status || "open");
      const alerts = snap.docs
        .map((doc) => ({ id: doc.id, ...doc.data(), createdAt: stamp(doc.data().createdAt) }))
        .filter((item) => !status || item.status === status)
        .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
      return res.status(200).json({ alerts: await enrichAlerts(db, alerts) });
    }

    if (req.method === "POST" && root === "alerts" && id && action === "ack") {
      const status = req.body?.status === "resolved" ? "resolved" : "acked";
      await db.collection("alerts").doc(id).set({ status, resolvedAt: FieldValue.serverTimestamp() }, { merge: true });
      await writeAudit(db, admin.uid, "alert.ack", "alert", id, { status });
      return res.status(200).json({ ok: true });
    }

    if (req.method === "GET" && root === "users" && !id) {
      const q = String(req.query.q || "").trim().toLowerCase();
      const snap = await db.collection("users").limit(80).get();
      const users = snap.docs
        .map((doc) => publicUser(doc.id, doc.data(), false))
        .filter((user) => {
          if (!q) return true;
          return [user.uid, user.email, user.phone, user.displayName, user.orgNumber, user.stripeAccountId]
            .join(" ")
            .toLowerCase()
            .includes(q);
        });
      return res.status(200).json({ users });
    }

    if (req.method === "GET" && root === "users" && id && action === "timeline") {
      const result = await getUserTimelineAndLinks(db, id);
      await writeAudit(db, admin.uid, "user.investigation_view", "user", id, { linked: result.linkedAccounts.length });
      return res.status(200).json(result);
    }

    if (req.method === "GET" && root === "users" && id && action === "chats") {
      const chats = await getUserChats(db, id);
      return res.status(200).json({ chats });
    }

    if (req.method === "GET" && root === "users" && id && action === "export") {
      const reveal = req.query.reveal === "1";
      const format = String(req.query.format || "json").toLowerCase();
      const data = await buildCaseExport(db, id, reveal);
      await writeAudit(db, admin.uid, "user.case_export", "user", id, { format, reveal });
      if (reveal) await writeAudit(db, admin.uid, "user.reveal_national_id", "user", id, { context: "case_export" });
      if (format === "csv") {
        const csv = caseExportToCsv(data);
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", 'attachment; filename="velio-case-' + id + '.csv"');
        return res.status(200).send(csv);
      }
      return res.status(200).json(data);
    }

    if (req.method === "GET" && root === "users" && id && !action) {
      const userSnap = await db.collection("users").doc(id).get();
      if (!userSnap.exists) return res.status(404).json({ error: "Användaren finns inte" });
      const reveal = req.query.reveal === "1";
      if (reveal) await writeAudit(db, admin.uid, "user.reveal_national_id", "user", id, {});
      const [profile, business, jobs, offers, reports, threads] = await Promise.all([
        db.collection("profiles").doc(id).get(),
        db.collection("businesses").doc(id).get(),
        db.collection("jobs").where("ownerId", "==", id).limit(20).get(),
        db.collection("offers").where("ownerId", "==", id).limit(20).get(),
        db.collection("reports").where("targetId", "==", id).limit(20).get(),
        db.collection("supportThreads").where("customerId", "==", id).limit(20).get(),
      ]);
      const idInfo = await resolveNationalId(db, id, userSnap.data(), reveal);
      const userObj = {
        ...publicUser(id, userSnap.data(), reveal),
        nationalIdMasked: idInfo.nationalIdMasked,
        ...(reveal && idInfo.nationalId ? { nationalId: idInfo.nationalId } : {}),
        ...(idInfo.dob ? { dob: idInfo.dob } : {}),
      };
      return res.status(200).json({
        user: userObj,
        profile: profile.exists ? profile.data() : null,
        business: business.exists ? business.data() : null,
        jobs: jobs.docs.map((doc) => ({ id: doc.id, title: doc.data().title, status: doc.data().status, paymentStatus: doc.data().paymentStatus || "" })),
        offers: offers.docs.map((doc) => ({ id: doc.id, amount: doc.data().amount, status: doc.data().status })),
        reports: reports.docs.map((doc) => ({ id: doc.id, reason: doc.data().reason, status: doc.data().status })),
        threads: threads.docs.map((doc) => ({ id: doc.id, topic: doc.data().topic || "", status: doc.data().status })),
      });
    }

    if (req.method === "POST" && root === "users" && id && action === "suspend") {
      const mode = req.body?.mode === "block" ? "blocked" : "suspended";
      const reason = String(req.body?.reason || "").trim().slice(0, 500);
      if (!reason) return res.status(400).json({ error: "Skriv en anledning" });
      await db.collection("users").doc(id).set(
        { status: mode, statusReason: reason, disabledAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
      );
      await db.collection("profiles").doc(id).set({ published: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      const business = await db.collection("businesses").doc(id).get();
      if (business.exists) await business.ref.set({ published: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      if (mode === "blocked") await adminAuth().updateUser(id, { disabled: true });
      await writeAudit(db, admin.uid, mode === "blocked" ? "user.block" : "user.suspend", "user", id, { reason, mode });
      return res.status(200).json({ ok: true, status: mode });
    }

    if (req.method === "POST" && root === "users" && id && action === "unsuspend") {
      await db.collection("users").doc(id).set({ status: "active", statusReason: "", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      await adminAuth().updateUser(id, { disabled: false }).catch(() => undefined);
      await writeAudit(db, admin.uid, "user.unsuspend", "user", id, {});
      return res.status(200).json({ ok: true });
    }

    if (req.method === "GET" && root === "jobs" && !id) {
      const docs = await listJobs(db);
      const jobs = await addOfferPrices(db, docs.map((doc) => ({ id: doc.id, ...doc.data(), createdAt: stamp(doc.data().createdAt), paidAt: stamp(doc.data().paidAt) })));
      return res.status(200).json({ jobs });
    }

    if (req.method === "GET" && root === "jobs" && id && action === "detail") {
      const result = await getJobDetail(db, id, adminAuth);
      await writeAudit(db, admin.uid, "job.detail_view", "job", id, { ownerId: result.job.ownerId || "" });
      return res.status(200).json(result);
    }

    if (req.method === "GET" && root === "jobs" && id && action === "chat") {
      const job = await db.collection("jobs").doc(id).get();
      if (!job.exists) return res.status(404).json({ error: "Uppdraget finns inte" });
      const chats = await db.collection("chats").where("jobId", "==", id).limit(1).get();
      const chat = chats.docs[0];
      const messages = chat ? await chat.ref.collection("messages").orderBy("createdAt", "asc").limit(50).get() : null;
      await writeAudit(db, admin.uid, "chat.access", "job", id, { chatId: chat?.id || "" });
      return res.status(200).json({
        messages: messages ? messages.docs.map((doc) => ({ id: doc.id, senderId: doc.data().senderId, text: doc.data().text, createdAt: stamp(doc.data().createdAt) })) : [],
      });
    }

    if (req.method === "GET" && root === "jobs" && id && !action) {
      const job = await db.collection("jobs").doc(id).get();
      if (!job.exists) return res.status(404).json({ error: "Uppdraget finns inte" });
      const offers = await db.collection("offers").where("jobId", "==", id).limit(20).get();
      return res.status(200).json({
        job: { id, ...job.data(), createdAt: stamp(job.data().createdAt) },
        offers: offers.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
      });
    }

    if (req.method === "POST" && root === "jobs" && id && action === "cancel") {
      const reason = String(req.body?.reason || "").trim().slice(0, 500);
      if (!reason) return res.status(400).json({ error: "Skriv en anledning" });
      const ref = db.collection("jobs").doc(id);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ error: "Uppdraget finns inte" });
      const job = snap.data();
      let refunded = false;
      if (req.body?.refund !== false && job.paymentStatus === "succeeded" && job.paymentIntentId) {
        await refundPayment(db, admin.uid, job.paymentIntentId, { amountOre: job.amountOre, reason, jobId: id });
        refunded = true;
      }
      await ref.set(
        {
          status: "cancelled",
          cancelledBy: "admin",
          cancelReason: reason,
          cancelledAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      await writeAudit(db, admin.uid, "job.cancel", "job", id, { reason, refunded });
      return res.status(200).json({ ok: true, refunded });
    }

    if (req.method === "POST" && root === "jobs" && id && action === "retry-payout") {
      const result = await scheduleOrTransfer(id);
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
      await writeAudit(db, admin.uid, "payout.retry", "job", id, { payoutStatus: result.payoutStatus || "", ...(reason ? { reason } : {}) });
      return res.status(200).json(result);
    }

    if (req.method === "GET" && root === "payments") {
      const docs = await listJobs(db);
      const payments = docs
        .filter((doc) => doc.data().paymentIntentId)
        .map((doc) => {
          const data = doc.data();
          return {
            jobId: doc.id,
            title: data.title || "",
            ownerId: data.ownerId || "",
            workerId: data.workerId || "",
            amountOre: data.amountOre || 0,
            feeOre: data.feeOre || 0,
            workOre: data.workOre || 0,
            refundedOre: data.refundedOre || 0,
            paymentStatus: data.paymentStatus || "",
            payoutStatus: data.payoutStatus || "",
            paymentIntentId: data.paymentIntentId,
            transferId: data.transferId || "",
          };
        });
      return res.status(200).json({ payments });
    }

    if (req.method === "POST" && root === "payments" && id && action === "refund") {
      const result = await refundPayment(db, admin.uid, id, req.body || {});
      return res.status(200).json(result);
    }

    if (req.method === "GET" && root === "support" && !id) {
      const snap = await db.collection("supportThreads").limit(40).get();
      const threads = snap.docs
        .map((doc) => ({ id: doc.id, ...doc.data(), updatedAt: stamp(doc.data().updatedAt) }))
        .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
      return res.status(200).json({ threads });
    }

    if (req.method === "GET" && root === "support" && id && !action) {
      const thread = await db.collection("supportThreads").doc(id).get();
      if (!thread.exists) return res.status(404).json({ error: "Tråden finns inte" });
      const messages = await thread.ref.collection("messages").orderBy("createdAt", "asc").limit(80).get();
      return res.status(200).json({
        thread: { id, ...thread.data() },
        messages: messages.docs.map((doc) => ({ id: doc.id, ...doc.data(), createdAt: stamp(doc.data().createdAt) })),
      });
    }

    if (req.method === "POST" && root === "support" && id && action === "messages") {
      const text = String(req.body?.text || "").trim().slice(0, 4000);
      if (!text) return res.status(400).json({ error: "Skriv ett svar" });
      const ref = db.collection("supportThreads").doc(id);
      await ref.collection("messages").add({
        senderId: admin.uid,
        senderRole: "admin",
        text,
        createdAt: FieldValue.serverTimestamp(),
      });
      await ref.set({ lastMessageAt: FieldValue.serverTimestamp(), lastMessagePreview: text.slice(0, 140), updatedAt: FieldValue.serverTimestamp(), status: "pending" }, { merge: true });
      await writeAudit(db, admin.uid, "support.reply", "support", id, { length: text.length });
      await notifySupportReply(db, id, text);
      return res.status(200).json({ ok: true });
    }

    if (req.method === "POST" && root === "support" && id && action === "close") {
      await db.collection("supportThreads").doc(id).set({ status: "closed", closedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      await writeAudit(db, admin.uid, "support.close", "support", id, {});
      return res.status(200).json({ ok: true });
    }

    if (req.method === "GET" && root === "moderation" && !id) {
      const collection = db.collection("moderationReports");
      const [pendingSnap, blockedSnap, recentSnap] = await Promise.all([
        collection.where("status", "==", "pending").limit(100).get(),
        collection.where("status", "==", "blocked").limit(40).get(),
        collection.orderBy("createdAt", "desc").limit(60).get(),
      ]);
      const selected = new Map();
      for (const doc of [...pendingSnap.docs, ...blockedSnap.docs, ...recentSnap.docs]) selected.set(doc.id, doc);
      const rawItems = await Promise.all([...selected.values()].map(async (doc) => {
        const item = { id: doc.id, ...doc.data(), createdAt: stamp(doc.data().createdAt), updatedAt: stamp(doc.data().updatedAt) };
        if (item.enforcement && !item.csamSuspected) {
          if (item.jobId && validId(item.jobId)) {
            const jobSnap = await db.collection("jobs").doc(item.jobId).get();
            const job = jobSnap.exists ? jobSnap.data() : null;
            if (job && job.ownerId === item.uid && jobContentHash(job) === item.contentHash) {
              const content = jobContent(job);
              item.textSnippet = content.text;
              item.imagePreviews = content.images.filter((img) => typeof img === "string" && img.startsWith("data:image/"));
              item.imagePreview = item.imagePreviews[0] || null;
            }
          } else if (item.media) {
            const media = item.media;
            item.imagePreviews = [media.avatar, ...(Array.isArray(media.work) ? media.work : []), media.image]
              .filter((img) => typeof img === "string" && img.startsWith("data:image/"));
            item.imagePreview = item.imagePreviews[0] || null;
          }
        }
        return item;
      }));
      rawItems.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
      const uids = [...new Set(rawItems.map((it) => it.uid).filter(Boolean))].slice(0, 40);
      const userDocs = await Promise.all(uids.map((u) => db.collection("users").doc(u).get().catch(() => null)));
      const userMap = new Map();
      for (const d of userDocs) {
        if (d && d.exists) {
          const ud = d.data() || {};
          userMap.set(d.id, { name: ud.name || ud.displayName || "", email: ud.email || "", status: ud.status || "active" });
        }
      }
      const items = rawItems.map((it) => {
        const u = userMap.get(it.uid) || {};
        return {
          id: it.id,
          type: it.type || "job",
          uid: it.uid || "",
          userName: u.name || "",
          userEmail: u.email || "",
          userStatus: u.status || "active",
          jobId: it.jobId || null,
          messageId: it.messageId || null,
          decision: it.decision || "review",
          status: it.status || "pending",
          category: it.category || "sexual_explicit",
          csamSuspected: Boolean(it.csamSuspected),
          scores: it.scores || {},
          provider: it.provider || "",
          textSnippet: it.textSnippet || "",
          imagePreview: it.csamSuspected ? null : (it.imagePreview || null),
        imagePreviews: it.csamSuspected ? [] : (Array.isArray(it.imagePreviews) ? it.imagePreviews : []),
        reason: it.reason || "",
          imageSha256: it.imageSha256 || null,
          createdAt: it.createdAt,
        };
      });
      const pendingCount = items.filter((it) => it.status === "pending" || it.status === "blocked").length;
      return res.status(200).json({ items, pendingCount });
    }

    if (req.method === "POST" && root === "moderation" && id && (action === "approve" || action === "reject")) {
      const data = await reviewModeratedReport(db, { id, adminUid: admin.uid, action });
      if (data.supersededLegacy) {
        return res.status(409).json({ error: "Det nuvarande innehållet har lagts i granskningskön. Granska det nya ärendet." });
      }
      await writeAudit(db, admin.uid, "moderation." + action, "moderation", id, { jobId: data.jobId || null, uid: data.uid || null });
      return res.status(200).json({ ok: true });
    }

    if (req.method === "POST" && root === "moderation" && id && action === "block-user") {
      const ref = db.collection("moderationReports").doc(id);
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ error: "Ärendet finns inte" });
      const data = snap.data() || {};
      const reason = String(req.body?.reason || "Otillåtet sexuellt explicit eller olagligt innehåll").slice(0, 300);
      await ref.set({ status: "rejected", userBlocked: true, reviewedBy: admin.uid, reviewedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      if (data.jobId && validId(data.jobId)) {
        const jobRef = db.collection("jobs").doc(data.jobId);
        await db.runTransaction(async (tx) => {
          const job = await tx.get(jobRef);
          if (job.exists && data.uid && job.data()?.ownerId === data.uid) {
            tx.set(jobRef, { status: "rejected", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          }
        });
      }
      if (data.uid) {
        await db.collection("users").doc(String(data.uid)).set({ status: "blocked", statusReason: reason, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        await db.collection("businesses").doc(String(data.uid)).set({ status: "blocked", statusReason: reason, updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined);
      }
      await writeAudit(db, admin.uid, "moderation.block_user", "moderation", id, { uid: data.uid || null, reason });
      return res.status(200).json({ ok: true });
    }

    if (req.method === "GET" && root === "reports") {
      const snap = await db.collection("reports").limit(40).get();
      const reports = snap.docs.map((doc) => ({ id: doc.id, ...doc.data(), createdAt: stamp(doc.data().createdAt) }));
      return res.status(200).json({ reports });
    }

    if (req.method === "POST" && root === "reports" && id && action === "resolve") {
      const status = req.body?.status === "dismissed" ? "dismissed" : "resolved";
      const note = String(req.body?.note || "").trim().slice(0, 500);
      const reportSnap = await db.collection("reports").doc(id).get();
      const reportJobId = reportSnap.exists ? String(reportSnap.data()?.jobId || "").trim() : "";
      await db.collection("reports").doc(id).set({ status, resolutionNote: note, resolvedBy: admin.uid, resolvedAt: FieldValue.serverTimestamp() }, { merge: true });
      if (reportJobId) {
        const jobRef = db.collection("jobs").doc(reportJobId);
        const jobSnap = await jobRef.get();
        if (jobSnap.exists) {
          const jobData = jobSnap.data() || {};
          const patch = {
            problemReported: false,
            problemReportStatus: status,
            updatedAt: FieldValue.serverTimestamp(),
          };
          if (jobData.payoutHoldReason === "problem_reported" && jobData.payoutStatus === "on_hold") {
            patch.payoutHoldReason = "";
            patch.payoutStatus = "scheduled";
          }
          await jobRef.set(patch, { merge: true });
        }
      }
      await writeAudit(db, admin.uid, "report.resolve", "report", id, { status });
      return res.status(200).json({ ok: true });
    }

    if (req.method === "GET" && root === "analytics") {
      return res.status(200).json(await analytics(db));
    }

    if (req.method === "GET" && root === "audit") {
      const snap = await db.collection("auditLogs").orderBy("createdAt", "desc").limit(40).get().catch(async () => db.collection("auditLogs").limit(40).get());
      const logs = snap.docs.map((doc) => ({ id: doc.id, ...doc.data(), createdAt: stamp(doc.data().createdAt) }));
      return res.status(200).json({ logs });
    }

    return res.status(404).json({ error: "Okänd adminväg" });
  } catch (error) {
    const failure = clientError(error, "Något gick fel", { where: "admin" });
    return res.status(failure.status).json({ error: failure.message });
  }
}

async function refundPayment(db, actorUid, paymentIntentId, body) {
  const { isSaldoPayment } = await import("../../lib/saldo-pay.js");
  const saldo = isSaldoPayment(paymentIntentId);
  const reason = String(body.reason || "").trim().slice(0, 500);
  if (!reason) {
    const error = new Error("Skriv en anledning");
    error.status = 400;
    throw error;
  }
  const stripe = stripeClient();
  let intent;
  if (saldo) {
    const charge = await stripe.charges.retrieve(paymentIntentId);
    if (charge.metadata?.type !== "saldo") throw Object.assign(new Error("Betalningen finns inte"), { status: 404 });
    intent = { id: charge.id, amount: charge.amount, amount_received: charge.amount, metadata: charge.metadata, latest_charge: charge.id };
  } else {
    intent = await stripe.paymentIntents.retrieve(paymentIntentId);
  }
  if (intent.metadata?.type === "tip") {
    // A tip is refunded on its own; the charge.refunded webhook reverses the helper's tip transfer. The job is untouched.
    const chargeId = typeof intent.latest_charge === "string" ? intent.latest_charge : intent.latest_charge?.id;
    const charge = chargeId ? await stripe.charges.retrieve(chargeId) : null;
    const left = (intent.amount_received || intent.amount || 0) - (charge?.amount_refunded || 0);
    const tipAmount = Math.min(Number(body.amountOre) || left, left);
    if (!tipAmount || tipAmount < 1) {
      const error = new Error("Inget kvar att återbetala");
      error.status = 409;
      throw error;
    }
    const tipRefund = await stripe.refunds.create({ payment_intent: paymentIntentId, amount: tipAmount });
    await writeAudit(db, actorUid, "payment.refund", "payment", paymentIntentId, { jobId: intent.metadata.jobId || "", tip: true, amountOre: tipAmount, refundId: tipRefund.id });
    return { ok: true, refundId: tipRefund.id, refundedOre: tipAmount };
  }
  const jobId = body.jobId || intent.metadata?.jobId;
  if (!jobId) {
    const error = new Error("Betalningen saknar uppdrag");
    error.status = 400;
    throw error;
  }
  const ref = db.collection("jobs").doc(jobId);
  const snap = await ref.get();
  if (!snap.exists) {
    const error = new Error("Uppdraget finns inte");
    error.status = 404;
    throw error;
  }
  const job = snap.data();
  const captured = job.amountOre || intent.amount_received || intent.amount;
  const already = job.refundedOre || 0;
  const amount = Math.min(Number(body.amountOre || captured - already), captured - already);
  if (!amount || amount < 1) {
    const error = new Error("Inget kvar att återbetala");
    error.status = 409;
    throw error;
  }
  if (job.transferId) {
    // Reverse the worker's pro-rata part of this refund, capped at what is still on the transfer.
    const transfer = await stripe.transfers.retrieve(job.transferId);
    const left = Math.max(0, (transfer.amount || 0) - (transfer.amount_reversed || 0));
    const reverse = Math.min(workerPartOfRefundOre(amount, { workOre: job.workOre, amountOre: captured }), left);
    if (reverse > 0) {
      await stripe.transfers.createReversal(job.transferId, { amount: reverse, metadata: { jobId, reason: "refund" } });
    }
  }
  const refund = saldo
    ? await stripe.transfers.create(
        { amount, currency: "sek", destination: String(intent.metadata && (await db.collection("saldoPayments").doc(intent.metadata.jobId).get()).data()?.accountId || ""),
          metadata: { type: "saldo_refund", refundJobId: intent.metadata.jobId } },
        { idempotencyKey: "saldo-refund:" + paymentIntentId + ":" + already + ":" + amount })
    : await stripe.refunds.create({ payment_intent: paymentIntentId, amount });
  const refundedOre = already + amount;
  await ref.set(
    {
      refundedOre,
      paymentStatus: refundedOre >= captured ? "refunded" : "partially_refunded",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  if (saldo) {
    const full = refundedOre >= captured;
    await ref.set({
      ...(full ? { payoutStatus: job.transferId ? "reversed" : "canceled" } : {}),
      refundedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    if (job.offerId) await db.collection("offers").doc(job.offerId).set({
      refundedOre, paymentStatus: full ? "refunded" : "partially_refunded", updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }
  await writeAudit(db, actorUid, "payment.refund", "payment", paymentIntentId, { jobId, amountOre: amount, refundId: refund.id });
  return { ok: true, refundId: refund.id, refundedOre };
}

async function analytics(db) {
  const [users, jobs, events] = await Promise.all([
    db.collection("users").limit(300).get(),
    db.collection("jobs").limit(300).get(),
    db.collection("analyticsEvents").limit(300).get().catch(() => ({ docs: [] })),
  ]);
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const inRange = (value, days) => {
    const at = value && typeof value.toMillis === "function" ? value.toMillis() : 0;
    return at && now - at <= days * day;
  };
  const paid = jobs.docs.filter((doc) => doc.data().paymentStatus === "succeeded" && (doc.data().refundedOre || 0) < (doc.data().amountOre || 1));
  const gmv = paid.reduce((sum, doc) => sum + Math.max(0, (doc.data().amountOre || 0) - (doc.data().refundedOre || 0)), 0);
  const fee = paid.reduce((sum, doc) => sum + (doc.data().feeOre || 0), 0);
  const sessions = events.docs.filter((doc) => doc.data().name === "session_start");
  const dauIds = new Set(sessions.filter((doc) => inRange(doc.data().createdAt, 1)).map((doc) => doc.data().uid));
  const mauIds = new Set(sessions.filter((doc) => inRange(doc.data().createdAt, 30)).map((doc) => doc.data().uid));
  const categories = {};
  for (const doc of jobs.docs) {
    const name = doc.data().category || "Övrigt";
    categories[name] = (categories[name] || 0) + 1;
  }
  return {
    dau: dauIds.size,
    mau: mauIds.size,
    signups30: users.docs.filter((doc) => inRange(doc.data().createdAt, 30)).length,
    jobsPosted30: jobs.docs.filter((doc) => inRange(doc.data().createdAt, 30)).length,
    assigned: jobs.docs.filter((doc) => doc.data().status === "assigned" || doc.data().status === "completed").length,
    paid: paid.length,
    completed: jobs.docs.filter((doc) => doc.data().status === "completed").length,
    cancelled: jobs.docs.filter((doc) => doc.data().status === "cancelled").length,
    gmvOre: gmv,
    feeOre: fee,
    categories: Object.entries(categories)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6),
  };
}
