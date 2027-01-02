import { decryptPersonalNumber, piiConfigured } from "./personal-number.js";

export function stamp(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return null;
}

export function toMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? 0 : ms;
  }
  return 0;
}

export function normalizePhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0046")) return "46" + digits.slice(4);
  if (digits.startsWith("0") && digits.length >= 9) return "46" + digits.slice(1);
  return digits;
}

export function maskNationalId(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length >= 10) return digits.slice(0, 6) + "-••••";
  return "••••" + digits.slice(-4);
}

export async function readIdentityPrivate(db, uid) {
  try {
    const snap = await db.collection("identityPrivate").doc(uid).get();
    return snap.exists ? snap.data() || null : null;
  } catch {
    return null;
  }
}

export async function resolveNationalId(db, uid, userData, reveal) {
  const priv = await readIdentityPrivate(db, uid);
  const rawPlain = String(userData?.nationalId || "").trim();
  const dob = String(priv?.dob || userData?.dob || "").trim();
  if (!reveal) {
    const masked = rawPlain
      ? maskNationalId(rawPlain)
      : priv?.personnummerEnc
        ? (dob ? dob.replace(/-/g, "").slice(2, 8) + "-••••" : "••••••-••••")
        : "";
    return { nationalIdMasked: masked, nationalId: "", dob, hasNationalId: Boolean(rawPlain || priv?.personnummerEnc) };
  }
  let plain = rawPlain;
  if (!plain && priv?.personnummerEnc && piiConfigured()) {
    try {
      plain = decryptPersonalNumber(priv.personnummerEnc);
    } catch {
      plain = "";
    }
  }
  const formatted = plain.length === 12 ? plain.slice(0, 8) + "-" + plain.slice(8) : plain;
  return {
    nationalIdMasked: maskNationalId(plain) || (priv?.personnummerEnc ? "••••••-••••" : ""),
    nationalId: formatted,
    dob,
    hasNationalId: Boolean(plain || priv?.personnummerEnc),
  };
}

export function publicUserSummary(id, data = {}, extra = {}) {
  return {
    uid: id,
    email: data.email || "",
    phone: data.phone || "",
    displayName: data.displayName || data.verifiedName || "",
    verifiedName: data.verifiedName || "",
    companyName: data.companyName || extra.companyName || "",
    accountType: data.accountType || "private",
    role: extra.hasBusiness || data.accountType === "business" || data.stripeAccountId ? "helper" : "customer",
    orgNumber: data.orgNumber || "",
    city: data.city || extra.city || "",
    status: data.status || "active",
    statusReason: data.statusReason || "",
    stripeAccountId: data.stripeAccountId || "",
    stripeOnboardingStatus: data.stripeOnboardingStatus || "",
    stripeAccountState: data.stripeAccountState || "",
    stripeRequirements: Array.isArray(data.stripeRequirements) ? data.stripeRequirements : [],
    idVerified: data.idVerified === true,
    idMethod: data.idMethod || "",
    createdAt: stamp(data.createdAt),
    ...(extra.nationalIdMasked !== undefined ? { nationalIdMasked: extra.nationalIdMasked } : {}),
    ...(extra.nationalId ? { nationalId: extra.nationalId } : {}),
    ...(extra.dob ? { dob: extra.dob } : {}),
  };
}

async function safeGetAll(db, col, max = 300) {
  try {
    const snap = await db.collection(col).limit(max).get();
    return snap.docs || [];
  } catch {
    return [];
  }
}

export async function getOverview(db, now = Date.now()) {
  const [alertDocs, userDocs, jobDocs, reportDocs, supportDocs] = await Promise.all([
    safeGetAll(db, "alerts", 100),
    safeGetAll(db, "users", 400),
    safeGetAll(db, "jobs", 400),
    safeGetAll(db, "reports", 100),
    safeGetAll(db, "supportThreads", 100),
  ]);

  const DAY = 24 * 60 * 60 * 1000;
  const openAlerts = alertDocs
    .map((d) => ({ id: d.id, ...d.data(), createdAt: stamp(d.data().createdAt) }))
    .filter((a) => !a.status || a.status === "open")
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));

  const jobs = jobDocs.map((d) => ({ id: d.id, ...d.data() }));
  const paidJobs = jobs.filter((j) => j.paymentStatus === "succeeded");
  const activePaid = paidJobs.filter((j) => (j.refundedOre || 0) < (j.amountOre || 1));

  const within = (ms, days) => ms > 0 && now - ms <= days * DAY;
  const jobTime = (j) => toMillis(j.paidAt) || toMillis(j.createdAt) || toMillis(j.updatedAt);

  const gmvFor = (days) =>
    activePaid
      .filter((j) => within(jobTime(j), days))
      .reduce((s, j) => s + Math.max(0, (Number(j.amountOre) || 0) - (Number(j.refundedOre) || 0)), 0);

  const feeFor = (days) =>
    activePaid
      .filter((j) => within(jobTime(j), days))
      .reduce((s, j) => s + Math.max(0, Number(j.feeOre) || 0), 0);

  const openReports = reportDocs.filter((d) => {
    const st = d.data().status || "open";
    return st === "open" || st === "pending";
  }).length;

  const waitingSupport = supportDocs.filter((d) => {
    const st = d.data().status || "open";
    return st === "open" || st === "waiting";
  }).length;

  const stuckJobs = jobs.filter(
    (j) =>
      j.payoutStatus === "failed" ||
      j.payoutStatus === "on_hold" ||
      j.paymentStatus === "failed" ||
      (j.status === "assigned" && now - (toMillis(j.updatedAt) || toMillis(j.createdAt)) > 7 * DAY),
  ).length;

  const visible = [...openAlerts.filter((a) => a.severity === "critical"), ...openAlerts.filter((a) => a.severity !== "critical")];
  const { enrichAlerts } = await import("./admin-details.js");
  const enrichedAlerts = await enrichAlerts(db, visible.slice(0, 100));
  return {
    alerts: enrichedAlerts,
    counts: {
      alertsCritical: openAlerts.filter((a) => a.severity === "critical").length,
      alertsWarning: openAlerts.filter((a) => a.severity === "warning").length,
      alertsOpen: openAlerts.length,
      openReports,
      pendingModeration: (await db.collection("moderationReports").where("status", "in", ["pending", "blocked"]).limit(100).get().catch(() => ({ size: 0 }))).size,
      waitingSupport,
      stuckJobs,
    },
    kpis: {
      jobsToday: jobs.filter((j) => within(toMillis(j.createdAt), 1)).length,
      jobsWeek: jobs.filter((j) => within(toMillis(j.createdAt), 7)).length,
      usersToday: userDocs.filter((d) => within(toMillis(d.data().createdAt), 1)).length,
      usersWeek: userDocs.filter((d) => within(toMillis(d.data().createdAt), 7)).length,
      usersTotal: userDocs.length,
      gmvTodayOre: gmvFor(1),
      gmvWeekOre: gmvFor(7),
      gmvMonthOre: gmvFor(30),
      feeWeekOre: feeFor(7),
      feeMonthOre: feeFor(30),
    },
  };
}

export async function globalSearch(db, rawQuery) {
  const q = String(rawQuery || "").trim().toLowerCase();
  const qPhone = normalizePhone(q);
  if (!q) return { users: [], jobs: [] };

  const [userDocs, businessDocs, jobDocs] = await Promise.all([
    safeGetAll(db, "users", 400),
    safeGetAll(db, "businesses", 400),
    safeGetAll(db, "jobs", 400),
  ]);

  const bizById = new Map(businessDocs.map((d) => [d.id, d.data() || {}]));

  const users = [];
  for (const doc of userDocs) {
    const d = doc.data() || {};
    const biz = bizById.get(doc.id);
    const haystack = [
      doc.id,
      d.email,
      d.phone,
      d.displayName,
      d.verifiedName,
      d.companyName,
      biz?.companyName,
      biz?.name,
      d.orgNumber,
      d.stripeAccountId,
      d.city,
      biz?.city,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    const phoneMatch = qPhone.length >= 4 && normalizePhone(d.phone).includes(qPhone);
    if (haystack.includes(q) || phoneMatch) {
      users.push(
        publicUserSummary(doc.id, d, {
          hasBusiness: Boolean(biz),
          companyName: biz?.companyName || biz?.name || "",
          city: biz?.city || d.city || "",
        }),
      );
    }
  }

  const jobs = [];
  for (const doc of jobDocs) {
    const d = doc.data() || {};
    const haystack = [
      doc.id,
      d.title,
      d.category,
      d.paymentIntentId,
      d.ownerId,
      d.workerId,
      d.locationLabel,
      d.status,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (haystack.includes(q)) {
      jobs.push({
        id: doc.id,
        title: d.title || d.category || "Uppdrag",
        category: d.category || "",
        status: d.status || "open",
        paymentStatus: d.paymentStatus || "",
        payoutStatus: d.payoutStatus || "",
        amountOre: Number(d.amountOre) || 0,
        feeOre: Number(d.feeOre) || 0,
        workOre: Number(d.workOre) || 0,
        refundedOre: Number(d.refundedOre) || 0,
        price: Number(d.price) || null,
        budget: Number(d.budget) || null,
        priceType: d.priceType || "",
        priceFrom: Number(d.priceFrom) || null,
        amount: Number(d.amount) || null,
        estHours: Number(d.estHours) || null,
        paymentIntentId: d.paymentIntentId || "",
        ownerId: d.ownerId || "",
        workerId: d.workerId || "",
        createdAt: stamp(d.createdAt),
        paidAt: stamp(d.paidAt),
      });
    }
  }

  const { addOfferPrices } = await import("./admin-details.js");
  return { users: users.slice(0, 40), jobs: await addOfferPrices(db, jobs.slice(0, 40)) };
}

export async function getUserChats(db, uid) {
  let chatDocs = [];
  try {
    const snap = await db.collection("chats").where("participantIds", "array-contains", uid).limit(40).get();
    chatDocs = snap.docs || [];
  } catch {
    chatDocs = [];
  }
  const results = [];
  for (const doc of chatDocs) {
    const d = doc.data() || {};
    const participants = Array.isArray(d.participantIds) ? d.participantIds : [];
    const peerId = participants.find((p) => p !== uid) || "";
    results.push({
      id: doc.id,
      jobId: d.jobId || "",
      peerId,
      participantIds: participants,
      lastMessagePreview: String(d.lastMessageText || d.lastMessagePreview || "").slice(0, 140),
      updatedAt: stamp(d.updatedAt) || stamp(d.lastMessageAt) || stamp(d.createdAt),
    });
  }
  results.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  return results;
}

export async function getChatMessages(db, chatId) {
  const ref = db.collection("chats").doc(chatId);
  const snap = await ref.get();
  if (!snap.exists) {
    const error = new Error("Chatten finns inte");
    error.status = 404;
    throw error;
  }
  let msgSnap;
  try {
    msgSnap = await ref.collection("messages").orderBy("createdAt", "asc").limit(120).get();
  } catch {
    msgSnap = await ref.collection("messages").limit(120).get();
  }
  const messages = (msgSnap.docs || []).map((doc) => {
    const d = doc.data() || {};
    return {
      id: doc.id,
      senderId: d.senderId || "",
      text: d.text || "",
      createdAt: stamp(d.createdAt),
    };
  });
  messages.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
  return {
    chat: { id: snap.id, jobId: snap.data()?.jobId || "", participantIds: snap.data()?.participantIds || [] },
    messages,
  };
}

export async function getUserTimelineAndLinks(db, uid) {
  const userSnap = await db.collection("users").doc(uid).get();
  if (!userSnap.exists) {
    const error = new Error("Användaren finns inte");
    error.status = 404;
    throw error;
  }
  const u = userSnap.data() || {};

  const [
    ownerJobs,
    workerJobs,
    reportsAgainst,
    reportsBy,
    chats,
    auditDocs,
    allUsers,
    eventDocs,
  ] = await Promise.all([
    db.collection("jobs").where("ownerId", "==", uid).limit(40).get().then((s) => s.docs || []).catch(() => []),
    db.collection("jobs").where("workerId", "==", uid).limit(40).get().then((s) => s.docs || []).catch(() => []),
    db.collection("reports").where("targetId", "==", uid).limit(30).get().then((s) => s.docs || []).catch(() => []),
    db.collection("reports").where("reporterId", "==", uid).limit(30).get().then((s) => s.docs || []).catch(() => []),
    getUserChats(db, uid),
    db.collection("auditLogs").where("targetId", "==", uid).limit(40).get().then((s) => s.docs || []).catch(() => []),
    safeGetAll(db, "users", 300),
    db.collection("analyticsEvents").where("uid", "==", uid).limit(30).get().then((s) => s.docs || []).catch(() => []),
  ]);

  const timeline = [];
  if (u.createdAt) {
    timeline.push({ kind: "account", title: "Konto skapat", detail: u.email || u.phone || uid, at: stamp(u.createdAt) });
  }
  if (u.idVerifiedAt) {
    timeline.push({ kind: "verify", title: "ID verifierat", detail: u.idMethod || "BankID", at: stamp(u.idVerifiedAt) });
  }
  if (u.disabledAt) {
    timeline.push({ kind: "status", title: u.status === "blocked" ? "Konto spärrat" : "Konto pausat", detail: u.statusReason || "", at: stamp(u.disabledAt) });
  }

  const seenJobs = new Set();
  for (const [role, docs] of [["kund", ownerJobs], ["utförare", workerJobs]]) {
    for (const doc of docs) {
      if (seenJobs.has(doc.id + role)) continue;
      seenJobs.add(doc.id + role);
      const j = doc.data() || {};
      timeline.push({
        kind: "job",
        refId: doc.id,
        title: (j.title || j.category || "Uppdrag") + " (" + role + ")",
        detail: [j.status || "open", j.amountOre ? Math.round(j.amountOre / 100) + " kr" : ""].filter(Boolean).join(" · "),
        at: stamp(j.paidAt) || stamp(j.createdAt) || stamp(j.updatedAt),
      });
      if (j.refundedOre > 0) {
        timeline.push({
          kind: "refund",
          refId: doc.id,
          title: "Återbetalning",
          detail: Math.round(j.refundedOre / 100) + " kr · " + (j.title || doc.id),
          at: stamp(j.updatedAt) || stamp(j.paidAt),
        });
      }
    }
  }

  for (const doc of reportsAgainst) {
    const r = doc.data() || {};
    timeline.push({ kind: "report", refId: doc.id, title: "Rapport mot användaren", detail: r.reason || r.status || "", at: stamp(r.createdAt) });
  }
  for (const doc of reportsBy) {
    const r = doc.data() || {};
    timeline.push({ kind: "report", refId: doc.id, title: "Rapport inskickad", detail: r.reason || r.status || "", at: stamp(r.createdAt) });
  }
  for (const ch of chats) {
    timeline.push({ kind: "chat", refId: ch.id, title: "Chatt", detail: ch.lastMessagePreview || ch.id, at: ch.updatedAt });
  }
  for (const doc of auditDocs) {
    const a = doc.data() || {};
    timeline.push({ kind: "audit", refId: doc.id, title: "Admin: " + (a.action || ""), detail: a.payload?.reason || "", at: stamp(a.createdAt) });
  }
  for (const doc of eventDocs) {
    const e = doc.data() || {};
    if (e.name === "session_start" || e.name === "login") {
      timeline.push({ kind: "session", title: "Session", detail: e.platform || e.device || "app", at: stamp(e.createdAt) });
    }
  }

  timeline.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

  const myPhone = normalizePhone(u.phone);
  const myEmail = String(u.email || "").trim().toLowerCase();
  const myStripe = String(u.stripeAccountId || "").trim();
  const myOrg = String(u.orgNumber || "").replace(/\D/g, "");

  const linkedAccounts = [];
  for (const doc of allUsers) {
    if (doc.id === uid) continue;
    const other = doc.data() || {};
    const reasons = [];
    if (myPhone && myPhone.length >= 7 && normalizePhone(other.phone) === myPhone) reasons.push("Samma telefon");
    if (myEmail && String(other.email || "").trim().toLowerCase() === myEmail) reasons.push("Samma e-post");
    if (myStripe && String(other.stripeAccountId || "").trim() === myStripe) reasons.push("Samma Stripe-konto");
    if (myOrg && myOrg.length >= 10 && String(other.orgNumber || "").replace(/\D/g, "") === myOrg) reasons.push("Samma org.nr");
    if (reasons.length) {
      linkedAccounts.push({
        uid: doc.id,
        displayName: other.displayName || other.verifiedName || other.email || doc.id,
        email: other.email || "",
        phone: other.phone || "",
        status: other.status || "active",
        reasons,
      });
    }
  }

  return {
    timeline: timeline.slice(0, 80),
    linkedAccounts,
    chats,
    workerJobs: workerJobs.map((d) => ({
      id: d.id,
      title: d.data().title || d.data().category || "Uppdrag",
      status: d.data().status || "",
      paymentStatus: d.data().paymentStatus || "",
      payoutStatus: d.data().payoutStatus || "",
      amountOre: Number(d.data().amountOre) || 0,
      refundedOre: Number(d.data().refundedOre) || 0,
      ownerId: d.data().ownerId || "",
      workerId: d.data().workerId || d.data().assignedWorkerId || "",
      workOre: Number(d.data().workOre) || 0,
      feeOre: Number(d.data().feeOre) || 0,
      price: Number(d.data().price) || null,
      budget: Number(d.data().budget) || null,
      priceType: d.data().priceType || "",
      priceFrom: Number(d.data().priceFrom) || null,
      amount: Number(d.data().amount) || null,
      estHours: Number(d.data().estHours) || null,
      paymentIntentId: d.data().paymentIntentId || "",
      createdAt: stamp(d.data().createdAt),
    })),
    customerJobs: ownerJobs.map((d) => ({
      id: d.id,
      title: d.data().title || d.data().category || "Uppdrag",
      status: d.data().status || "",
      paymentStatus: d.data().paymentStatus || "",
      payoutStatus: d.data().payoutStatus || "",
      amountOre: Number(d.data().amountOre) || 0,
      refundedOre: Number(d.data().refundedOre) || 0,
      ownerId: d.data().ownerId || "",
      workerId: d.data().workerId || d.data().assignedWorkerId || "",
      workOre: Number(d.data().workOre) || 0,
      feeOre: Number(d.data().feeOre) || 0,
      price: Number(d.data().price) || null,
      budget: Number(d.data().budget) || null,
      priceType: d.data().priceType || "",
      priceFrom: Number(d.data().priceFrom) || null,
      amount: Number(d.data().amount) || null,
      estHours: Number(d.data().estHours) || null,
      paymentIntentId: d.data().paymentIntentId || "",
      createdAt: stamp(d.data().createdAt),
    })),
  };
}

export async function buildCaseExport(db, uid, reveal = false) {
  const userSnap = await db.collection("users").doc(uid).get();
  if (!userSnap.exists) {
    const error = new Error("Användaren finns inte");
    error.status = 404;
    throw error;
  }
  const u = userSnap.data() || {};
  const [idInfo, inv] = await Promise.all([
    resolveNationalId(db, uid, u, reveal),
    getUserTimelineAndLinks(db, uid),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    caseType: "velio_authority_export",
    user: publicUserSummary(uid, u, idInfo),
    linkedAccounts: inv.linkedAccounts,
    customerJobs: inv.customerJobs,
    workerJobs: inv.workerJobs,
    chats: inv.chats,
    timeline: inv.timeline,
  };
}

function csvEscape(value) {
  const s = String(value ?? "");
  if (/[",\n\r;]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function caseExportToCsv(data) {
  const headers = ["Typ", "Tidpunkt", "Titel", "Detalj", "Referens-ID"];
  const rows = [
    ["Konto", data.user.createdAt || "", data.user.displayName || "", [data.user.email, data.user.phone, data.user.status].filter(Boolean).join(" | "), data.user.uid],
    ...data.linkedAccounts.map((a) => ["Kopplat konto", "", a.displayName, a.reasons.join(", "), a.uid]),
    ...data.timeline.map((e) => [e.kind, e.at || "", e.title, e.detail, e.refId || ""]),
  ];
  return "\uFEFF" + [headers, ...rows].map((r) => r.map(csvEscape).join(";")).join("\r\n");
}

function splitName(full) {
  const parts = String(full || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { firstName: parts[0] || "", lastName: "" };
  return { firstName: parts.slice(0, -1).join(" "), lastName: parts[parts.length - 1] };
}

function quarterIndex(ms) {
  return Math.floor(new Date(ms).getUTCMonth() / 3);
}

/**
 * DAC7 / Skatteverket KU90 (lag 2022:1681) — Försäljning av personliga tjänster.
 */
export async function buildDac7Report(db, stripe, { year, reveal = false } = {}) {
  const targetYear = Number(year) || new Date().getUTCFullYear();
  const yearStart = Date.UTC(targetYear, 0, 1);
  const yearEnd = Date.UTC(targetYear + 1, 0, 1);

  const [jobDocs, userDocs, bizDocs] = await Promise.all([
    safeGetAll(db, "jobs", 1000),
    safeGetAll(db, "users", 500),
    safeGetAll(db, "businesses", 500),
  ]);

  const userMap = new Map(userDocs.map((d) => [d.id, d.data() || {}]));
  const bizMap = new Map(bizDocs.map((d) => [d.id, d.data() || {}]));

  const byWorker = new Map();
  for (const doc of jobDocs) {
    const j = doc.data() || {};
    if (j.paymentStatus !== "succeeded") continue;
    const workerId = String(j.workerId || "").trim();
    if (!workerId) continue;
    const paidMs = toMillis(j.paidAt) || toMillis(j.completedAt) || toMillis(j.updatedAt);
    if (!paidMs || paidMs < yearStart || paidMs >= yearEnd) continue;
    const grossOre = Math.max(0, Number(j.amountOre) || 0);
    const refundedOre = Math.max(0, Number(j.refundedOre) || 0);
    if (grossOre > 0 && refundedOre >= grossOre) continue;

    const workOre = Math.max(0, Number(j.workOre) || Math.max(0, grossOre - (Number(j.feeOre) || 0)));
    const feeOre = Math.max(0, Number(j.feeOre) || 0);
    const netRatio = grossOre > 0 ? Math.max(0, (grossOre - refundedOre) / grossOre) : 1;
    const adjWorkOre = Math.round(workOre * netRatio);
    const adjFeeOre = Math.round(feeOre * netRatio);

    if (!byWorker.has(workerId)) {
      byWorker.set(workerId, {
        q: [
          { considerationOre: 0, activities: 0, feesOre: 0, taxWithheldOre: 0 },
          { considerationOre: 0, activities: 0, feesOre: 0, taxWithheldOre: 0 },
          { considerationOre: 0, activities: 0, feesOre: 0, taxWithheldOre: 0 },
          { considerationOre: 0, activities: 0, feesOre: 0, taxWithheldOre: 0 },
        ],
      });
    }
    const bucket = byWorker.get(workerId).q[quarterIndex(paidMs)];
    bucket.considerationOre += adjWorkOre;
    bucket.activities += 1;
    bucket.feesOre += adjFeeOre;
  }

  const sellers = [];
  let specNo = 1;
  for (const [uid, agg] of byWorker.entries()) {
    const u = userMap.get(uid) || {};
    const biz = bizMap.get(uid) || {};
    const idInfo = await resolveNationalId(db, uid, u, reveal);

    let stripeAddress = null;
    let bankIdentifier = "";
    let bankType = "";
    if (stripe && u.stripeAccountId) {
      try {
        const acct = await stripe.accounts.retrieve(u.stripeAccountId);
        const addr = acct?.individual?.address || acct?.company?.address || null;
        if (addr) {
          stripeAddress = {
            line1: addr.line1 || "",
            postalCode: addr.postal_code || "",
            city: addr.city || "",
            country: (addr.country || "SE").toUpperCase(),
          };
        }
        const ext = acct?.external_accounts?.data?.[0];
        if (ext) {
          bankIdentifier = [ext.bank_name, ext.last4 ? "••••" + ext.last4 : ""].filter(Boolean).join(" ");
          bankType = ext.object === "bank_account" ? "Bankkonto (Stripe last4)" : "";
        }
      } catch {
        // Degrade gracefully when Stripe Connect account cannot be retrieved
      }
    }

    const isLegalEntity = Boolean(u.accountType === "business" && u.orgNumber && !/^(19|20)/.test(String(u.orgNumber).replace(/\D/g, "")));
    const fullName = u.verifiedName || u.displayName || biz.name || "";
    const { firstName, lastName } = splitName(fullName);
    const companyName = isLegalEntity ? (u.companyName || biz.companyName || fullName) : "";

    const address = {
      line1: stripeAddress?.line1 || u.addressLine1 || biz.address || "",
      postalCode: stripeAddress?.postalCode || u.postalCode || "",
      city: stripeAddress?.city || u.city || biz.city || "",
      country: stripeAddress?.country || u.country || "SE",
    };

    const totalConsiderationOre = agg.q.reduce((s, x) => s + x.considerationOre, 0);
    const totalActivities = agg.q.reduce((s, x) => s + x.activities, 0);
    const totalFeesOre = agg.q.reduce((s, x) => s + x.feesOre, 0);

    const missingFields = [];
    if (isLegalEntity) {
      if (!u.orgNumber) missingFields.push("Org.nr (215)");
      if (!companyName) missingFields.push("Företagsnamn (226)");
    } else {
      if (!idInfo.hasNationalId) missingFields.push("Personnummer (215)");
      if (!idInfo.dob) missingFields.push("Födelsedatum (1241)");
      if (!firstName || !lastName) missingFields.push("För-/efternamn (216/217)");
    }
    if (!address.line1 || !address.postalCode || !address.city) missingFields.push("Adress (218–220)");
    if (!bankIdentifier) missingFields.push("Bankkonto (1251)");
    else if (bankIdentifier.includes("••••")) missingFields.push("Fullständigt IBAN (1251)");

    const belowGoodsThreshold = totalActivities < 30 && totalConsiderationOre < 2300000;

    sellers.push({
      specNo: specNo++,
      uid,
      sellerType: isLegalEntity ? "legal_entity" : "individual",
      displayName: companyName || fullName || u.email || uid,
      firstName: isLegalEntity ? "" : firstName,
      lastName: isLegalEntity ? "" : lastName,
      companyName,
      email: u.email || "",
      orgNumber: u.orgNumber || "",
      nationalIdMasked: idInfo.nationalIdMasked,
      nationalId: reveal ? (isLegalEntity ? u.orgNumber || "" : idInfo.nationalId) : "",
      tin: u.tin || "",
      tinCountry: u.tinCountry || (u.tin ? "SE" : ""),
      vatNumber: u.vatNumber || "",
      dob: idInfo.dob,
      residenceCountry: address.country || "SE",
      address,
      bankIdentifier,
      bankType,
      quarters: agg.q,
      totalConsiderationOre,
      totalActivities,
      totalFeesOre,
      missingFields,
      complete: missingFields.length === 0,
      belowGoodsThreshold,
    });
  }

  sellers.sort((a, b) => b.totalConsiderationOre - a.totalConsiderationOre);

  return {
    year: targetYear,
    formType: "KU90",
    legalBasis: "Lag (2022:1681) om plattformsoperatörers inhämtande av vissa uppgifter på skatteområdet",
    deadline: String(targetYear + 1) + "-01-31",
    summary: {
      sellerCount: sellers.length,
      completeCount: sellers.filter((s) => s.complete).length,
      missingDataCount: sellers.filter((s) => !s.complete).length,
      totalConsiderationOre: sellers.reduce((s, x) => s + x.totalConsiderationOre, 0),
      totalActivities: sellers.reduce((s, x) => s + x.totalActivities, 0),
      totalFeesOre: sellers.reduce((s, x) => s + x.totalFeesOre, 0),
    },
    sellers,
  };
}

export function dac7ToCsv(report) {
  const headers = [
    "203_Inkomstar",
    "570_Specifikationsnummer",
    "Kontrolluppgift",
    "Saljartyp",
    "215_Person_eller_orgnr",
    "216_Fornamn",
    "217_Efternamn",
    "226_Namn_juridisk_person",
    "1241_Fodelsedatum",
    "218_Gatuadress",
    "219_Postnummer",
    "220_Postort",
    "221_Landskod",
    "1245_Hemvistland",
    "252_Utlandskt_TIN",
    "076_TIN_landskod",
    "1209_Saknar_utlandskt_TIN",
    "1231_Momsregnr",
    "1251_Bankkontonummer",
    "1252_Kontotyp",
    "1311_Q1_Ersattning_SEK",
    "1312_Q1_Valuta",
    "1313_Q1_Antal",
    "1314_Q1_Avgifter_SEK",
    "1316_Q1_Skatt_SEK",
    "1321_Q2_Ersattning_SEK",
    "1322_Q2_Valuta",
    "1323_Q2_Antal",
    "1324_Q2_Avgifter_SEK",
    "1326_Q2_Skatt_SEK",
    "1331_Q3_Ersattning_SEK",
    "1332_Q3_Valuta",
    "1333_Q3_Antal",
    "1334_Q3_Avgifter_SEK",
    "1336_Q3_Skatt_SEK",
    "1341_Q4_Ersattning_SEK",
    "1342_Q4_Valuta",
    "1343_Q4_Antal",
    "1344_Q4_Avgifter_SEK",
    "1346_Q4_Skatt_SEK",
    "Totalt_Ersattning_SEK",
    "Totalt_Antal",
    "Saknade_uppgifter",
  ];
  const krStr = (ore) => (Math.round(Number(ore) || 0) / 100).toFixed(2);
  const rows = (report.sellers || []).map((s) => {
    const idVal = s.sellerType === "legal_entity" ? s.orgNumber : (s.nationalId || s.nationalIdMasked);
    const qCols = s.quarters.flatMap((q) => [
      krStr(q.considerationOre),
      "SEK",
      String(q.activities),
      krStr(q.feesOre),
      krStr(q.taxWithheldOre),
    ]);
    return [
      String(report.year),
      String(s.specNo),
      "KU90",
      s.sellerType === "legal_entity" ? "Juridisk person" : "Fysisk person",
      idVal,
      s.firstName,
      s.lastName,
      s.companyName,
      s.dob,
      s.address.line1,
      s.address.postalCode,
      s.address.city,
      s.address.country,
      s.residenceCountry,
      s.tin,
      s.tinCountry,
      s.tin ? "" : "1",
      s.vatNumber,
      s.bankIdentifier,
      s.bankType,
      ...qCols,
      krStr(s.totalConsiderationOre),
      String(s.totalActivities),
      s.missingFields.join(", "),
    ];
  });
  return "\uFEFF" + [headers, ...rows].map((r) => r.map(csvEscape).join(";")).join("\r\n");
}

/**
 * Revenue breakdown for VELIO:
 * (a) Service platform fees via Stripe (real Stripe balanceTransactions fees; Apple 0 kr)
 * (b) Guldram profile boost (recorded iOS IAP + Web Stripe purchases; Apple cut editable, default 15% Small Business)
 */
export async function buildRevenueReport(db, stripe, { range = "month", appleRate = 15, now = Date.now() } = {}) {
  const DAY = 24 * 60 * 60 * 1000;
  const days = range === "day" ? 1 : range === "week" ? 7 : range === "year" ? 365 : 30;
  const sinceMs = now - days * DAY;
  const sinceSec = Math.floor(sinceMs / 1000);
  const safeAppleRate = Math.min(50, Math.max(0, Number.isFinite(Number(appleRate)) ? Number(appleRate) : 15));

  const [jobDocs, goldDocsA, goldDocsB] = await Promise.all([
    safeGetAll(db, "jobs", 1000),
    safeGetAll(db, "goldPurchases", 500),
    safeGetAll(db, "guldramPurchases", 500),
  ]);

  let serviceGrossOre = 0;
  let serviceFeeOre = 0;
  let serviceRefundedOre = 0;
  let serviceRefundedFeeOre = 0;
  let serviceJobsCount = 0;

  const bucketCount = range === "day" ? 6 : range === "week" ? 7 : range === "year" ? 12 : 10;
  const bucketSpan = (days * DAY) / bucketCount;
  const series = Array.from({ length: bucketCount }, (_, i) => ({
    label: range === "week" ? ["6d", "5d", "4d", "3d", "2d", "Igår", "Idag"][i] : String(i + 1),
    serviceNetOre: 0,
    guldramNetOre: 0,
  }));

  const addBucket = (ms, field, amount) => {
    const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((ms - sinceMs) / bucketSpan)));
    series[idx][field] += amount;
  };

  for (const doc of jobDocs) {
    const j = doc.data() || {};
    if (j.paymentStatus !== "succeeded") continue;
    const paidMs = toMillis(j.paidAt) || toMillis(j.updatedAt) || toMillis(j.createdAt);
    if (!paidMs || paidMs < sinceMs || paidMs > now) continue;
    const amt = Math.max(0, Number(j.amountOre) || 0);
    const fee = Math.max(0, Number(j.feeOre) || 0);
    const ref = Math.max(0, Number(j.refundedOre) || 0);
    serviceGrossOre += amt;
    serviceFeeOre += fee;
    serviceRefundedOre += ref;
    const refFee = amt > 0 ? Math.round((ref * fee) / amt) : 0;
    serviceRefundedFeeOre += refFee;
    serviceJobsCount += 1;
    addBucket(paidMs, "serviceNetOre", Math.max(0, fee - refFee));
  }

  let stripeFeeOre = 0;
  let stripeFeeSource = "unavailable";
  let stripeGuldramGrossOre = 0;
  let stripeGuldramFeeOre = 0;
  let stripeGuldramCount = 0;

  if (stripe?.balanceTransactions?.list) {
    try {
      let startingAfter;
      let pages = 0;
      while (pages < 5) {
        const list = await stripe.balanceTransactions.list({
          created: { gte: sinceSec },
          limit: 100,
          ...(startingAfter ? { starting_after: startingAfter } : {}),
        });
        const items = list?.data || [];
        for (const tx of items) {
          if (tx.type === "charge" || tx.type === "payment") {
            const fee = Math.max(0, Number(tx.fee) || 0);
            const desc = String(tx.description || "").toLowerCase();
            if (desc.includes("guldram")) {
              stripeGuldramGrossOre += Math.max(0, Number(tx.amount) || 0);
              stripeGuldramFeeOre += fee;
              stripeGuldramCount += 1;
            } else {
              stripeFeeOre += fee;
            }
          }
        }
        stripeFeeSource = "stripe";
        if (!list?.has_more || !items.length) break;
        startingAfter = items[items.length - 1].id;
        pages += 1;
      }
    } catch {
      stripeFeeSource = "error";
    }
  }

  const serviceNetOre = serviceFeeOre - serviceRefundedFeeOre - stripeFeeOre;

  const goldDocs = [...goldDocsA, ...goldDocsB];
  let iosGrossOre = 0;
  let iosAppleFeeOre = 0;
  let iosAppleEstimated = false;
  let iosCount = 0;
  let webGrossOre = stripeGuldramGrossOre;
  let webStripeFeeOre = stripeGuldramFeeOre;
  let webCount = stripeGuldramCount;

  for (const doc of goldDocs) {
    const g = doc.data() || {};
    if (g.status && g.status !== "paid" && g.status !== "succeeded" && g.status !== "active") continue;
    const at = toMillis(g.paidAt) || toMillis(g.createdAt);
    if (!at || at < sinceMs || at > now) continue;
    const amt = Math.max(0, Number(g.amountOre) || Math.round((Number(g.amountSek) || 0) * 100));
    if (!amt) continue;
    const platform = String(g.platform || g.channel || "ios").toLowerCase();
    if (platform === "web" || platform === "stripe") {
      webGrossOre += amt;
      const sf = Math.max(0, Number(g.stripeFeeOre) || 0);
      webStripeFeeOre += sf;
      webCount += 1;
      addBucket(at, "guldramNetOre", amt - sf);
    } else {
      iosGrossOre += amt;
      if (typeof g.appleFeeOre === "number" && Number.isFinite(g.appleFeeOre)) {
        iosAppleFeeOre += Math.max(0, g.appleFeeOre);
        addBucket(at, "guldramNetOre", amt - Math.max(0, g.appleFeeOre));
      } else {
        const est = Math.round((amt * safeAppleRate) / 100);
        iosAppleFeeOre += est;
        iosAppleEstimated = true;
        addBucket(at, "guldramNetOre", amt - est);
      }
      iosCount += 1;
    }
  }

  const guldramGrossOre = iosGrossOre + webGrossOre;
  const guldramNetOre = guldramGrossOre - iosAppleFeeOre - webStripeFeeOre;

  return {
    range,
    days,
    appleRatePercent: safeAppleRate,
    services: {
      jobsCount: serviceJobsCount,
      grossVolumeOre: serviceGrossOre,
      platformFeeOre: serviceFeeOre,
      refundedOre: serviceRefundedOre,
      refundedFeeOre: serviceRefundedFeeOre,
      stripeFeeOre,
      stripeFeeSource,
      appleFeeOre: 0,
      netRevenueOre: serviceNetOre,
    },
    guldram: {
      purchasesCount: iosCount + webCount,
      iosCount,
      webCount,
      grossOre: guldramGrossOre,
      iosGrossOre,
      webGrossOre,
      appleFeeOre: iosAppleFeeOre,
      appleFeeEstimated: iosAppleEstimated || iosCount === 0,
      stripeFeeOre: webStripeFeeOre,
      netRevenueOre: guldramNetOre,
    },
    totalNetRevenueOre: serviceNetOre + guldramNetOre,
    series,
  };
}
