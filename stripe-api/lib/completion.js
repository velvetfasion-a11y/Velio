import { FieldValue } from "firebase-admin/firestore";

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

/**
 * The assigned worker marks a paid job as done. The customer then has 48h to confirm or
 * object; after that the payout cron auto-releases it (see isAutoReleaseDue).
 */
export async function markWorkerCompleted(db, uid, jobId) {
  const ref = db.collection("jobs").doc(jobId);
  const snap = await ref.get();
  if (!snap.exists) fail(404, "Uppdraget finns inte");
  const job = snap.data();
  const workerId = job.workerId || job.assignedWorkerId;
  if (!workerId || workerId !== uid) fail(403, "Bara utföraren kan markera uppdraget som utfört");
  if (job.paymentStatus !== "succeeded") fail(409, "Uppdraget är inte betalt");
  if (job.status === "completed") return { jobId, status: "completed", payoutStatus: job.payoutStatus || "" };
  if (job.status === "cancelled") fail(409, "Uppdraget är avbokat");
  if (job.status === "worker_completed") return { jobId, status: "worker_completed" };
  await ref.set(
    {
      status: "worker_completed",
      workerCompletedAt: FieldValue.serverTimestamp(),
      payoutStatus: "awaiting_customer",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return { jobId, status: "worker_completed", payoutStatus: "awaiting_customer" };
}
