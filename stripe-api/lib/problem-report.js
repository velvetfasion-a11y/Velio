import { FieldValue } from "firebase-admin/firestore";
import { upsertAlert } from "./alerts.js";

const VALID_REASONS = new Set(["noshow", "late", "quality", "pay", "abuse", "off_platform", "other"]);

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

/**
 * Customer reports a problem on a job. Always creates a report in reports/{id} for admin review,
 * and if the job has not been paid out yet, pauses the 30-minute auto-release (payoutStatus: "on_hold").
 */
export async function reportJobProblem({ db, uid, jobId, reason, note }) {
  const cleanJobId = String(jobId || "").trim();
  if (!cleanJobId) fail(400, "jobId saknas");
  const ref = db.collection("jobs").doc(cleanJobId);
  const snap = await ref.get();
  if (!snap.exists) fail(404, "Uppdraget finns inte");
  const job = snap.data();
  if (job.ownerId !== uid) fail(403, "Bara kunden kan rapportera problem på uppdraget");

  const cleanReason = VALID_REASONS.has(String(reason || "")) ? String(reason) : "other";
  const cleanNote = String(note || "").trim().slice(0, 4000);
  const workerId = String(job.workerId || job.assignedWorkerId || "").trim();

  const reportPayload = {
    reporterId: uid,
    targetType: "user",
    targetId: workerId || cleanJobId,
    targetUid: workerId || "",
    jobId: cleanJobId,
    reason: cleanReason,
    status: "open",
    createdAt: FieldValue.serverTimestamp(),
    ...(cleanNote ? { note: cleanNote } : {}),
  };
  const reportRef = await db.collection("reports").add(reportPayload);

  const alreadyPaid = Boolean(job.transferId) || job.payoutStatus === "paid";
  if (!alreadyPaid) {
    await ref.set(
      {
        problemReported: true,
        problemReportStatus: "open",
        problemReportId: reportRef.id,
        problemReportedAt: FieldValue.serverTimestamp(),
        payoutStatus: "on_hold",
        payoutHoldReason: "problem_reported",
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    await upsertAlert(db, {
      key: `payout_on_hold:${cleanJobId}`,
      type: "payout_on_hold",
      severity: "warning",
      title: "Utbetalning pausad",
      body: "Kunden har rapporterat ett problem. Utbetalningen är pausad tills ärendet är granskat.",
      jobId: cleanJobId,
      userId: workerId,
    });
    return { ok: true, reportId: reportRef.id, payoutPaused: true, payoutStatus: "on_hold" };
  }

  return { ok: true, reportId: reportRef.id, payoutPaused: false, payoutStatus: job.payoutStatus || "paid" };
}
