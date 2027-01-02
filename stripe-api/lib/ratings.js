import { FieldValue } from "firebase-admin/firestore";
import { refreshPublicIdentity } from "./public-identity.js";

/**
 * Two-way ratings. After a job is completed (the customer approved it, or the 48 h auto-release ran) each side rates the
 * other once: 1 to 5 stars and an optional short comment.
 *
 *   ratings/{jobId}_{customer|worker}  the ledger. One document per side per job, so a second rating is impossible.
 *       raterRole "customer" = the customer rated the worker, "worker" = the worker rated the customer.
 *       Only velio-api writes it. Readable by the person who wrote it (rules).
 *   reviews/{jobId}_customer            public copy of a customer's rating of a worker (the worker profile and
 *       offer cards read it). A worker's rating of a customer is never public: there is no customer profile.
 *   publicIdentity/{uid}                ratingAvg/ratingCount (as a helper), customerRatingAvg/customerRatingCount (as a customer)
 */

export const MAX_COMMENT = 200;

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

export function cleanComment(value) {
  return String(value ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_COMMENT);
}

export function ratingId(jobId, role) {
  return jobId + "_" + role;
}

function cleanId(value) {
  const text = String(value ?? "").trim();
  return /^[A-Za-z0-9_-]{1,128}$/.test(text) ? text : "";
}

/** The person this user would rate for a job, or null. Pure. */
export function ratingTarget(job, uid) {
  const worker = job.workerId || job.assignedWorkerId || "";
  if (job.ownerId && job.ownerId === uid) return worker ? { role: "customer", rateeId: worker } : null;
  if (worker && worker === uid) return job.ownerId ? { role: "worker", rateeId: job.ownerId } : null;
  return null;
}

/**
 * POST /api/support/ratings/submit  { jobId, stars, comment? }
 * Only the customer or the assigned worker of a completed job, once each.
 */
export async function submitRating(db, uid, body = {}) {
  const jobId = cleanId(body.jobId);
  if (!jobId) fail(400, "Uppdraget saknas");
  const stars = Number(body.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) fail(400, "Välj mellan 1 och 5 stjärnor");
  const comment = cleanComment(body.comment);

  const jobSnap = await db.collection("jobs").doc(jobId).get();
  if (!jobSnap.exists) fail(404, "Uppdraget finns inte");
  const job = jobSnap.data();
  const target = ratingTarget(job, uid);
  if (!target) fail(403, "Du kan bara betygsätta ditt eget uppdrag");
  if (job.status !== "completed") fail(409, "Du kan betygsätta när uppdraget är avslutat");

  const identity = await db.collection("publicIdentity").doc(uid).get();
  const raterName = identity.exists ? String(identity.data().shortName || "").slice(0, 80) : "";

  const ledger = db.collection("ratings").doc(ratingId(jobId, target.role));
  const publicReview = db.collection("reviews").doc(ratingId(jobId, "customer"));
  const result = await db.runTransaction(async (tx) => {
    const existing = await tx.get(ledger);
    if (existing.exists) return false;
    const now = FieldValue.serverTimestamp();
    tx.set(ledger, {
      jobId,
      raterId: uid,
      rateeId: target.rateeId,
      raterRole: target.role,
      stars,
      comment,
      raterName,
      createdAt: now,
    });
    if (target.role === "customer") {
      tx.set(publicReview, {
        reviewerId: uid,
        workerId: target.rateeId,
        rating: stars,
        text: comment,
        reviewerName: raterName,
        jobId,
        createdAt: now,
        updatedAt: now,
      });
    }
    return true;
  });
  if (!result) fail(409, "Du har redan betygsatt det här uppdraget");
  // The average and the count are recomputed on the server, from the stored ratings.
  try {
    await refreshPublicIdentity(db, target.rateeId);
  } catch (error) {
    console.error("rating aggregate refresh failed", { rateeId: target.rateeId, message: String(error?.message || error).slice(0, 200) });
  }
  return { ok: true, jobId, role: target.role, stars };
}

/** Rounded average (one decimal) and count of star values; values outside 1 to 5 are ignored. */
export function averageOf(values) {
  const list = values.map(Number).filter((value) => Number.isFinite(value) && value >= 1 && value <= 5);
  if (!list.length) return { avg: 0, count: 0 };
  return { avg: Math.round((list.reduce((sum, value) => sum + value, 0) / list.length) * 10) / 10, count: list.length };
}
