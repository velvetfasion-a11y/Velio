import { FieldValue } from "firebase-admin/firestore";
import categories from "./job-categories.js";
import { adultStatus } from "./adult-only.js";
import { MISSION_STALE_DAYS } from "./mission-activity.js";

const HOUR = 60 * 60 * 1000;
const LOCKED = new Set(["processing", "succeeded", "partially_refunded", "refunded", "disputed", "dispute_lost"]);
const norm = (v) => String(v ?? "").trim().toLocaleLowerCase("sv-SE");

export function millis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (typeof value.seconds === "number") return value.seconds * 1000;
  if (typeof value === "string") return Date.parse(value) || 0;
  return 0;
}

export function isReminderOpen(job) {
  if (!job || job.status !== "open" || LOCKED.has(job.paymentStatus)) return false;
  if (job.workerId || job.assignedWorkerId) {
    return ["requires_payment", "failed", "canceled"].includes(job.paymentStatus);
  }
  return true;
}

export function isPublicJob(job) {
  return Boolean(job) &&
    !job.directWorkerId && !job.schedule?.directWorkerId &&
    job.visibility !== "private" && job.jobVisibility !== "private" &&
    job.private !== true && job.isPublic !== false && job.hidden !== true && !job.deleted;
}

/** 1 = first reminder (24 h), 2 = last reminder (72 h), 0 = nothing due. */
export function dueReminder(job, now = Date.now()) {
  if (!isReminderOpen(job) || !isPublicJob(job)) return 0;
  const count = Number(job.renotifyCount || 0);
  if (count >= 2) return 0;
  const start = millis(job.reopenedAt) || millis(job.createdAt);
  if (!start) return 0;
  // The customer's inactivity notice takes priority over helper reminders.
  if (millis(job.noticeSentAt)) return 0;
  const latest = Math.max(start, millis(job.createdAt), millis(job.updatedAt), millis(job.lastActiveAt));
  if (now - latest >= MISSION_STALE_DAYS * 24 * HOUR) return 0;
  const age = now - start;
  if (age >= 72 * HOUR) return 2;
  if (age >= 24 * HOUR && count === 0) return 1;
  return 0;
}

function canonical(value, sub = false) {
  const v = norm(value);
  if (!v) return "";
  if (v === "ank") return "til";
  for (const [id, names] of categories) {
    if (norm(names[0]) === v || norm(names[1]) === v) return id;
  }
  if (sub) {
    for (const [id, names] of categories) {
      if (names.slice(2).some((name) => norm(name) === v)) return id;
    }
  }
  return v;
}

function point(lat, lng) {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

export function distanceKm(a, b) {
  const rad = (n) => n * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

export function helperMatches({ job, helperId, business, user = {}, blocked = new Set(), now = Date.now() }) {
  if (!business || helperId === job.ownerId) return false;
  if (business.published !== true || business.profileVisibility === "private") return false;
  if (user.status && user.status !== "active") return false;
  if (adultStatus(user, {}, new Date(now)) === "underage") return false;
  if (blocked.has(helperId + "\n" + job.ownerId) || blocked.has(job.ownerId + "\n" + helperId)) return false;
  const active = millis(business.lastActiveAt) || millis(business.updatedAt);
  if (!active || now - active > 30 * 24 * HOUR) return false;

  const category = canonical(job.schedule?.serviceId || job.category);
  const titleCategory = canonical(job.category);
  const offered = Array.isArray(business.services) ? business.services : [];
  const matches = offered.some((service) => {
    const c = canonical(service, true);
    return Boolean(c && (c === category || c === titleCategory));
  });
  if (!matches) return false;

  const a = point(job.fuzzLat, job.fuzzLng) || point(job.lat, job.lng);
  const b = point(business.lat, business.lng);
  const radius = business.radiusKm;
  if (!a || !b || typeof radius !== "number" || !Number.isFinite(radius) || radius < 0) return false;
  return distanceKm(a, b) <= radius;
}

export function reminderTitle(job) {
  const title = String(job.schedule?.jobTitle || job.title || job.category || "nytt uppdrag").replace(/\s+/g, " ").trim();
  return "Uppdrag nära dig: " + (title.length > 60 ? title.slice(0, 59).trimEnd() + "…" : title);
}

export async function renotifyOpenJobs(db, deps = {}) {
  const now = deps.now ?? Date.now();
  const push = deps.push || (await import("./push.js")).pushToUsers;
  const jobs = await db.collection("jobs").where("status", "==", "open").get();
  const due = jobs.docs.filter((d) => dueReminder(d.data(), now));
  const summary = { jobs: 0, recipients: 0, pushed: 0, errors: 0 };
  if (!due.length) return summary;

  const [businesses, blocks] = await Promise.all([
    db.collection("businesses").where("published", "==", true).get(),
    db.collection("blocks").get(),
  ]);
  const blocked = new Set(blocks.docs.map((d) => d.data()).map((b) => b.blockerId + "\n" + b.blockedId));
  const users = new Map();

  for (const candidate of due) {
    try {
      const jobId = candidate.id;
      const ref = db.collection("jobs").doc(jobId);
      const offers = await db.collection("offers").where("jobId", "==", jobId).get();
      if (offers.docs.some((d) => d.data().status === "accepted")) continue;

      const claimed = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return null;
        const job = snap.data();
        const stage = dueReminder(job, now);
        if (!stage) return null;
        tx.set(ref, {
          renotifiedAt: FieldValue.serverTimestamp(),
          renotifyCount: stage,
        }, { merge: true });
        return { job, stage };
      });
      if (!claimed) continue;
      summary.jobs++;

      const { job, stage } = claimed;
      const recipients = [];
      for (const d of businesses.docs) {
        const business = d.data();
        const helperId = d.id;
        if (!users.has(helperId)) users.set(helperId, (await db.collection("users").doc(helperId).get()).data() || {});
        if (helperMatches({ job, helperId, business, user: users.get(helperId), blocked, now })) recipients.push(helperId);
      }
      if (!recipients.length) continue;

      // The mission may have been taken since the claim.
      const latest = await ref.get();
      if (!latest.exists || !isReminderOpen(latest.data()) || !isPublicJob(latest.data())) continue;

      const title = reminderTitle(job);
      const body = job.areaLabel ? "Uppdraget är fortfarande öppet · " + String(job.areaLabel).slice(0, 80) : "Uppdraget är fortfarande öppet.";
      const cycle = millis(job.reopenedAt);
      for (const helperId of recipients) {
        const id = "job-reminder-" + jobId + "-" + (cycle ? cycle + "-" : "") + stage;
        await db.collection("users").doc(helperId).collection("notifications").doc(id).set({
          kind: "info",
          title,
          body,
          jobId,
          route: "mission-helper",
          createdAt: new Date(now).toISOString(),
          read: false,
        });
      }
      summary.recipients += recipients.length;
      const result = await push(db, recipients, {
        title: "VELIO",
        body: title,
        actorUid: job.ownerId,
        thread: jobId,
        data: { kind: "job", jobId, route: "mission-helper" },
      });
      summary.pushed += Number(result?.sent || 0);
    } catch (error) {
      summary.errors++;
      console.warn("[renotify-jobs]", candidate.id, String(error?.message || error).slice(0, 200));
    }
  }
  return summary;
}
