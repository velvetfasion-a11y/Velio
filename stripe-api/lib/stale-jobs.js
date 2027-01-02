import { Timestamp } from "firebase-admin/firestore";
import { millis, isReminderOpen } from "./renotify-jobs.js";
import { MISSION_STALE_DAYS, MISSION_GRACE_DAYS } from "./mission-activity.js";

const DAY = 24 * 60 * 60 * 1000;

export function missionEligibleForStaleCheck(job) {
  return isReminderOpen(job) && !job.workerId && !job.assignedWorkerId;
}

/** Latest edit, offer, related message, reopening or manual refresh. */
const cached = (cache, key, load) => {
  if (!cache) return load();
  if (!cache.has(key)) cache.set(key, load());
  return cache.get(key);
};

export async function latestMissionActivity(db, jobId, job, cache) {
  const [offers, chats] = await Promise.all([
    db.collection("offers").where("jobId", "==", jobId).get(),
    cached(cache, "owner:" + job.ownerId, () => db.collection("chats").where("participantIds", "array-contains", job.ownerId).get()),
  ]);
  let latest = Math.max(millis(job.createdAt), millis(job.updatedAt), millis(job.lastActiveAt), millis(job.reopenedAt));
  let accepted = false;
  for (const d of offers.docs) {
    const o = d.data();
    if (o.status === "accepted") accepted = true;
    latest = Math.max(latest, millis(o.createdAt), millis(o.updatedAt));
  }
  for (const c of chats.docs) {
    const chat = c.data();
    // A chat unchanged since the latest known activity cannot contain a newer message,
    // except that touching the chat is best-effort. Read messages unless the chat is unrelated
    // and clearly older than the mission.
    if (chat.updatedAt && millis(chat.updatedAt) < millis(job.createdAt) && chat.jobId !== jobId) continue;
    const messages = await cached(cache, "chat:" + c.id, () => db.collection("chats").doc(c.id).collection("messages").get());
    for (const m of messages.docs) {
      const data = m.data();
      const related = data.jobId ? data.jobId === jobId : chat.jobId === jobId;
      if (related) latest = Math.max(latest, millis(data.createdAt), millis(data.editedAt));
    }
  }
  return { latest, accepted };
}

export function staleAction(job, latest, now = Date.now()) {
  if (!missionEligibleForStaleCheck(job)) return "none";
  const sent = millis(job.noticeSentAt);
  if (sent) {
    if (latest > sent) return "reset";
    return now - sent >= MISSION_GRACE_DAYS * DAY ? "archive" : "none";
  }
  return latest && now - latest >= MISSION_STALE_DAYS * DAY ? "notify" : "none";
}

export async function checkStaleJobs(db, deps = {}) {
  const now = deps.now ?? Date.now();
  const push = deps.push || (await import("./push.js")).pushToUsers;
  const jobs = await db.collection("jobs").where("status", "==", "open").get();
  const summary = { notified: 0, archived: 0, reset: 0, errors: 0 };
  const cache = new Map();

  for (const candidate of jobs.docs) {
    const jobId = candidate.id;
    const initial = candidate.data();
    if (!missionEligibleForStaleCheck(initial)) continue;
    // Recent document activity: only need a full read if a notice is pending.
    const docLatest = Math.max(millis(initial.createdAt), millis(initial.updatedAt), millis(initial.lastActiveAt), millis(initial.reopenedAt));
    if (!initial.noticeSentAt && now - docLatest < MISSION_STALE_DAYS * DAY) continue;
    try {
      const activity = await latestMissionActivity(db, jobId, initial, cache);
      const ref = db.collection("jobs").doc(jobId);
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return null;
        const job = snap.data();
        if (activity.accepted) return null;
        const latest = Math.max(activity.latest, millis(job.createdAt), millis(job.updatedAt), millis(job.lastActiveAt), millis(job.reopenedAt));
        // Don't act on a snapshot that changed between reading offers/messages and this transaction.
        if (millis(job.noticeSentAt) !== millis(initial.noticeSentAt)) return null;
        const action = staleAction(job, latest, now);
        if (action === "reset") {
          tx.set(ref, { noticeSentAt: null }, { merge: true });
          return { action };
        }
        if (action === "archive") {
          tx.set(ref, { status: "archived", archivedAt: Timestamp.fromMillis(now) }, { merge: true });
          return { action };
        }
        if (action === "notify") {
          const title = "Behöver du fortfarande hjälp?";
          const mission = String(job.schedule?.jobTitle || job.title || job.category || "nytt uppdrag").replace(/\s+/g, " ").trim().slice(0, 120);
          const body = "Uppdatera ditt uppdrag ”" + mission + "” så når det fler hjälpare.";
          const id = "mission-stale-" + jobId + "-" + now;
          tx.set(ref, { noticeSentAt: Timestamp.fromMillis(now) }, { merge: true });
          tx.set(db.collection("users").doc(job.ownerId).collection("notifications").doc(id), {
            kind: "info", title, body, jobId, route: "mission-owner", createdAt: new Date(now).toISOString(), read: false,
          });
          return { action, title, body, ownerId: job.ownerId };
        }
        return null;
      });
      if (!result) continue;
      if (result.action === "reset") summary.reset++;
      if (result.action === "archive") summary.archived++;
      if (result.action === "notify") {
        summary.notified++;
        await push(db, [result.ownerId], {
          title: result.title,
          body: result.body,
          thread: jobId,
          data: { kind: "job", jobId, route: "mission-owner" },
        });
      }
    } catch (error) {
      summary.errors++;
      console.warn("[stale-jobs]", jobId, String(error?.message || error).slice(0, 200));
    }
  }
  return summary;
}

