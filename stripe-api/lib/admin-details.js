import { stamp, toMillis } from "./admin-tools.js";

const str = (v) => (typeof v === "string" ? v : "");
const pos = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function safeImage(v) {
  const s = typeof v === "string" ? v : typeof v?.url === "string" ? v.url : "";
  if (/^https:\/\//i.test(s) || /^data:image\/(jpeg|png|webp|gif);base64,/i.test(s)) return s;
  return "";
}

function docReader(db) {
  const cache = new Map();
  return (col, id) => {
    if (!id || typeof id !== "string" || id.includes("/")) return Promise.resolve(null);
    const key = col + "/" + id;
    if (!cache.has(key)) {
      cache.set(key, Promise.resolve().then(async () => {
        const s = await db.collection(col).doc(id).get();
        return s.exists ? s.data() || {} : null;
      }).catch(() => null));
    }
    return cache.get(key);
  };
}

async function query(db, col, field, op, value, limit = 30) {
  if (!value) return [];
  try {
    const s = await db.collection(col).where(field, op, value).limit(limit).get();
    return s.docs.map((d) => ({ ...d.data(), id: d.id }));
  } catch {
    return [];
  }
}

export function jobPriceFields(j = {}) {
  return {
    price: pos(j.price) || null,
    budget: pos(j.budget) || null,
    priceType: str(j.priceType),
    priceFrom: pos(j.priceFrom) || null,
    amount: pos(j.amount) || null,
    estHours: pos(j.estHours) || null,
  };
}

export async function addOfferPrices(db, jobs) {
  // Only display data is added; amountOre remains the actual payment amount used for refunds.
  const need = jobs.filter((j) => !pos(j.amountOre) && !(j.priceType !== "quote" && (pos(j.price) || pos(j.budget))) && !pos(j.priceFrom));
  if (!need.length) return jobs;
  const accepted = new Map();
  let offers = [];
  try {
    const s = await db.collection("offers").limit(500).get();
    offers = s.docs.map((d) => ({ ...d.data(), id: d.id }));
  } catch {}
  for (const j of need) {
    const list = offers.filter((o) => o.jobId === j.id && pos(o.amount));
    const a = list.find((o) => o.status === "accepted");
    const active = list.filter((o) => o.status === "accepted" || o.status === "pending" || !o.status);
    if (a) accepted.set(j.id, { agreedOffer: pos(a.amount) });
    else if (active.length) accepted.set(j.id, { lowestOffer: Math.min(...active.map((o) => pos(o.amount))) });
  }
  return jobs.map((j) => accepted.has(j.id) ? { ...j, ...accepted.get(j.id) } : j);
}

function personReader(read, auth) {
  const cache = new Map();
  return (uid) => {
    if (!uid) return Promise.resolve(null);
    if (cache.has(uid)) return cache.get(uid);
    const p = (async () => {
      const [u, profile, business, photos] = await Promise.all([
        read("users", uid), read("profiles", uid), read("businesses", uid), read("photos", uid),
      ]);
      let a = null;
      if (auth && (!u || !u.email || !u.phone)) {
        try { a = await auth().getUser(uid); } catch {}
      }
      return {
        uid,
        name: str(u?.displayName) || str(u?.verifiedName) || str(profile?.displayName) || str(business?.companyName) || str(u?.companyName) || str(a?.displayName) || str(u?.email) || "Borttaget konto",
        email: str(u?.email) || str(a?.email),
        phone: str(u?.phone) || str(u?.phoneNumber) || str(a?.phoneNumber),
        avatar: safeImage(photos?.avatar) || safeImage(profile?.photoURL) || safeImage(u?.photoURL) || safeImage(u?.avatar) || safeImage(business?.photoURL) || safeImage(a?.photoURL),
        status: str(u?.status) || "active",
      };
    })();
    cache.set(uid, p);
    return p;
  };
}

export async function getJobDetail(db, id, auth) {
  const s = await db.collection("jobs").doc(id).get();
  if (!s.exists) throw Object.assign(new Error("Uppdraget finns inte"), { status: 404 });
  const j = s.data() || {};
  const read = docReader(db);
  const person = personReader(read, auth);
  const helperId = str(j.workerId) || str(j.assignedWorkerId);
  const [customer, helper, offers, reports, directChats, ownerChats, addressSnap] = await Promise.all([
    person(str(j.ownerId)),
    person(helperId),
    query(db, "offers", "jobId", "==", id),
    query(db, "reports", "jobId", "==", id),
    query(db, "chats", "jobId", "==", id),
    helperId ? query(db, "chats", "participantIds", "array-contains", str(j.ownerId)) : Promise.resolve([]),
    Promise.resolve().then(() => db.collection("jobs").doc(id).collection("private").doc("address").get()).catch(() => null),
  ]);

  const chatMap = new Map();
  if (j.chatId && typeof j.chatId === "string") {
    const c = await read("chats", j.chatId);
    if (c) chatMap.set(j.chatId, { ...c, id: j.chatId });
  }
  for (const c of directChats) chatMap.set(c.id, c);
  for (const c of ownerChats) {
    if (Array.isArray(c.participantIds) && c.participantIds.includes(helperId)) chatMap.set(c.id, c);
  }
  const chats = await Promise.all([...chatMap.values()].map(async (c) => {
    const peerId = (Array.isArray(c.participantIds) ? c.participantIds : []).find((p) => p !== j.ownerId) || "";
    const peer = await person(peerId);
    return { id: c.id, peerName: peer?.name || "Chatt", peerId };
  }));

  const timeline = [];
  const events = [
    ["createdAt", "Skapat", "info"],
    ["assignedAt", "Hjälpare tilldelad", "info"],
    ["acceptedAt", "Accepterat", "info"],
    ["startedAt", "Startat", "info"],
    ["paidAt", "Betalt", "ok"],
    ["workerCompletedAt", "Hjälparen klar", "ok"],
    ["completedAt", "Klart", "ok"],
    ["transferredAt", "Utbetalt", "ok"],
    ["problemReportedAt", "Rapport", "warn"],
    ["refundedAt", "Återbetalt", "warn"],
    ["cancelledAt", "Avbokat", "danger"],
    ["reopenedAt", "Återöppnat", "info"],
    ["archivedAt", "Arkiverat", "info"],
  ];
  for (const [key, label, tone] of events) {
    const at = stamp(j[key]);
    if (at) timeline.push({ label, at, tone, detail: key === "cancelledAt" ? str(j.cancelReason) : "" });
  }
  for (const a of await query(db, "auditLogs", "targetId", "==", id, 30)) {
    if (a.action === "payout.retry") {
      const at = stamp(a.createdAt);
      if (at) timeline.push({ label: "Utbetalning körd igen", at, tone: "info", detail: "" });
    }
  }

  const enrichedOffers = await Promise.all(offers.map(async (o) => {
    const p = await person(str(o.ownerId));
    return {
      id: o.id, workerId: str(o.ownerId), name: p?.name || "", amount: pos(o.amount),
      status: str(o.status) || "pending", message: str(o.message), createdAt: stamp(o.createdAt),
    };
  }));
  const accepted = enrichedOffers.find((o) => o.status === "accepted");
  if (accepted?.createdAt && !timeline.some((t) => t.label === "Hjälpare tilldelad" || t.label === "Accepterat")) {
    timeline.push({ label: "Offert accepterad", at: stamp(offers.find((o) => o.id === accepted.id)?.updatedAt) || accepted.createdAt, tone: "info", detail: accepted.name });
  }
  timeline.sort((a, b) => String(a.at).localeCompare(String(b.at)));

  const photos = [];
  for (const list of [j.photos, j.images, j.photoUrls, j.imageUrls, j.attachments]) {
    if (Array.isArray(list)) for (const item of list) {
      const img = safeImage(item);
      if (img && !photos.includes(img)) photos.push(img);
    }
  }
  for (const item of [j.photo, j.image, j.imageUrl, j.photoUrl]) {
    const img = safeImage(item);
    if (img && !photos.includes(img)) photos.push(img);
  }

  const schedule = j.schedule && typeof j.schedule === "object" ? j.schedule : {};
  const scheduleText = str(schedule.when) || str(j.schedule) ||
    [str(schedule.date) || str(j.date), str(schedule.time) || str(j.time)].filter(Boolean).join(" · ") ||
    stamp(j.scheduledAt) || "";
  const activeOffers = enrichedOffers.filter((o) => o.amount > 0 && (o.status === "pending" || o.status === "accepted"));

  const fields = ["title","category","status","paymentStatus","payoutStatus","amountOre","feeOre","workOre","refundedOre","paymentIntentId","ownerId","workerId","assignedWorkerId","transferId","description","cancelReason","payoutHoldReason","disputeStatus","paymentMethod"];
  const job = { id };
  for (const f of fields) if (j[f] !== undefined) job[f] = typeof j[f] === "object" && j[f] !== null ? undefined : j[f];
  Object.assign(job, jobPriceFields(j), {
    title: str(j.title) || str(j.category) || "Uppdrag",
    status: str(j.status) || "open",
    createdAt: stamp(j.createdAt),
    paidAt: stamp(j.paidAt),
    workerId: helperId,
    agreedOffer: accepted?.amount || null,
    lowestOffer: activeOffers.length ? Math.min(...activeOffers.map((o) => o.amount)) : null,
  });
  // Don't show a private address? The admin detail is audited by the route.
  return {
    detail: true,
    job,
    customer,
    helper,
    address: str(addressSnap?.exists ? addressSnap.data()?.formattedAddress : "") || str(j.locationLabel) || str(j.address),
    area: str(j.areaLabel),
    schedule: scheduleText,
    photos,
    timeline,
    offers: enrichedOffers,
    chats,
    reports: reports.map((r) => ({
      id: r.id, reason: reportReason(r.reason), details: str(r.note) || str(r.details),
      status: str(r.status), reporterId: str(r.reporterId), targetId: str(r.targetUid) || str(r.targetId),
      createdAt: stamp(r.createdAt),
    })),
  };
}

export function reportReason(reason) {
  const map = {
    noshow: "Dök inte upp", late: "Försenad", quality: "Dålig kvalitet", pay: "Betalning",
    abuse: "Olagligt eller kränkande", illegal: "Olagligt", off_platform: "Betalning utanför appen",
    other: "Övrigt", spam: "Spam", fraud: "Bedrägeri",
  };
  return map[reason] || str(reason) || "Okänd anledning";
}

function requirementText(body) {
  const names = {
    "business_profile.url": "Webbplats saknas",
    external_account: "Bankkonto saknas",
    "individual.address.city": "Ort i adressen saknas",
    "individual.address.line1": "Gatuadress saknas",
    "individual.address.postal_code": "Postnummer saknas",
    "individual.verification.document": "ID-dokument saknas",
    "individual.phone": "Telefonnummer saknas",
    "individual.email": "E-post saknas",
    rejected: "Kontot avvisades",
  };
  return String(body || "").split(",").map((x) => x.trim()).filter(Boolean).map((x) => names[x] || x).join(" · ");
}

export function alertMeta(a) {
  const type = str(a.type) || str(a.key).split(":")[0] || str(a.id).split(":")[0];
  const body = str(a.body) || str(a.message);
  let label = str(a.title) || "Larm";
  let source = "system";
  let kind = "system";
  let detail = body;
  if (type === "payment_failed") { label = "Betalning misslyckad"; source = "payment"; kind = "payment"; }
  else if (type === "payout_failed") { label = "Utbetalning misslyckad"; source = "payment"; kind = "payout"; }
  else if (/refund.*failed|reversal_failed/.test(type)) { label = "Återföring misslyckad"; source = "payment"; kind = "payment"; }
  else if (type.startsWith("dispute")) {
    label = type === "dispute_lost" ? "Tvist förlorad" : "Betalning bestriden"; source = "payment"; kind = "dispute";
    const reasons = { fraudulent: "Kunden uppger bedrägeri", product_not_received: "Kunden säger att tjänsten inte utfördes", product_unacceptable: "Kunden är missnöjd med tjänsten", duplicate: "Dubbel betalning", subscription_canceled: "Avbrutet", unrecognized: "Kunden känner inte igen betalningen", general: "Allmän invändning" };
    detail = reasons[body] || body;
  }
  else if (type === "connect_requirements") { label = "Utbetalningsuppgifter saknas"; source = "payment"; kind = "connect"; detail = requirementText(body); }
  else if (type === "problem_reported" || type.includes("report")) { label = "Rapport: " + reportReason(a.reportReason || a.reasonCode || ""); source = "report"; kind = "report"; if (label === "Rapport: Okänd anledning") label = "Ny rapport"; }
  else if (type === "support_waiting") { label = "Support väntar"; source = "support"; kind = "support"; }
  else if (type === "booking_stuck") { label = /utan betalning/.test(body) ? "Ingen betalning 24h" : "Uppdrag har fastnat"; kind = "stuck"; }
  else if (type === "no_helper" || type === "no_worker") { label = "Ingen hjälpare 24h"; kind = "stuck"; }
  if (a.reason && typeof a.reason === "string") label = a.reason;
  return { type, reason: label, detail, source: str(a.source) || source, kind };
}

export async function enrichAlerts(db, alerts, auth, withAvatars = false) {
  const read = docReader(db);
  const basicPerson = personReader(read, auth);
  return Promise.all(alerts.map(async (a) => {
    const meta = alertMeta(a);
    let jobId = str(a.jobId);
    if (!jobId && ["payment_failed","payout_failed","booking_stuck","problem_reported","dispute_opened","dispute_lost","refund_reversal_failed","dispute_reversal_failed"].includes(meta.type)) {
      const key = str(a.key) || str(a.id);
      const m = key.match(/^([a-z_]+):(.+)$/);
      if (m) jobId = m[2];
    }
    const job = jobId ? await read("jobs", jobId) : null;
    const reportId = str(a.reportId) || (meta.source === "report" ? str(job?.problemReportId) : "");
    const report = reportId ? await read("reports", reportId) : null;
    if (report) {
      meta.reason = "Rapport: " + reportReason(report.reason);
      meta.detail = str(report.note) || str(report.details) || meta.detail;
    }
    const customerId = str(job?.ownerId);
    const helperId = str(job?.workerId) || str(job?.assignedWorkerId);
    let userId = str(a.userId) || str(a.uid) || customerId || helperId;
    if (!userId && meta.type === "connect_requirements") {
      const m = (str(a.key) || str(a.id)).match(/^connect_requirements:(.+)$/);
      if (m) userId = m[1];
    }
    const creatorId = str(a.creatorId) || str(a.createdBy) || str(report?.reporterId) || (meta.source === "support" ? str(a.userId) : "");
    const ids = [...new Set([userId, customerId, helperId, creatorId].filter(Boolean))];
    const people = (await Promise.all(ids.map(async (id) => {
      if (withAvatars) {
        const p = await basicPerson(id);
        return p;
      }
      const u = await read("users", id);
      return { uid: id, name: str(u?.displayName) || str(u?.verifiedName) || str(u?.companyName) || str(u?.email) || "Användare", email: "", phone: "", avatar: "", status: str(u?.status) || "active" };
    }))).filter(Boolean);

    const subject = meta.type === "connect_requirements" ? await read("users", userId) : null;
    const out = {
      ...a,
      ...meta,
      jobId,
      userId,
      creatorId,
      creatorName: creatorId ? people.find((p) => p.uid === creatorId)?.name || "" : "",
      createdAt: stamp(a.createdAt),
      updatedAt: stamp(a.updatedAt),
      people: people.map((p) => ({
        ...p,
        role: [p.uid === customerId ? "Kund" : "", p.uid === helperId ? "Hjälpare" : "", p.uid === creatorId ? "Anmälde" : ""].filter(Boolean).join(" · "),
      })),
      jobTitle: job ? str(job.title) || str(job.category) || "Uppdrag" : "",
      jobStatus: job ? str(job.status) : "",
      paymentStatus: job ? str(job.paymentStatus) : "",
      payoutStatus: job ? str(job.payoutStatus) : "",
      reportId,
    };
    if (subject) {
      out.connectState = str(subject.stripeAccountState) || "none";
      if (withAvatars) {
        const jobs = await query(db, "jobs", "ownerId", "==", userId, 10);
        const helped = await query(db, "jobs", "workerId", "==", userId, 10);
        const map = new Map([...jobs, ...helped].map((j) => [j.id, j]));
        out.relatedJobs = [...map.values()].map((j) => ({
          id: j.id, title: str(j.title) || str(j.category) || "Uppdrag",
          status: str(j.status) || "open", paymentStatus: str(j.paymentStatus),
        }));
      }
      out.connectRequirements = Array.isArray(subject.stripeRequirements) ? requirementText(subject.stripeRequirements.join(",")) : "";
    } else if (meta.type === "connect_requirements") {
      out.connectState = "none";
    }
    return out;
  }));
}
