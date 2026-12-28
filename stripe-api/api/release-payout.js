import { FieldValue } from "firebase-admin/firestore";
import { applyCors } from "../lib/cors.js";
import { markWorkerCompleted } from "../lib/completion.js";
import { adminDb, userFromRequest } from "../lib/firebase.js";
import { RELEASE_HOLD_MS, scheduleOrTransfer } from "../lib/payouts.js";
import { reportJobProblem } from "../lib/problem-report.js";
import { clientError } from "../lib/api-errors.js";
import { notifyJobStatus, safePush } from "../lib/push.js";
import { safeRefresh } from "../lib/public-identity.js";

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const user = await userFromRequest(req);
    const jobId = String(req.body?.jobId || "");
    if (!jobId) return res.status(400).json({ error: "jobId saknas" });
    const db = adminDb();
    if (req.body?.action === "report_problem") {
      const out = await reportJobProblem({ db, uid: user.uid, jobId, reason: req.body?.reason, note: req.body?.note });
      return res.status(200).json(out);
    }
    const ref = db.collection("jobs").doc(jobId);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: "Uppdraget finns inte" });
    const job = snap.data();
    if (job.ownerId !== user.uid) {
      // The assigned worker can mark the job as done; only the customer releases the money.
      if ((job.workerId || job.assignedWorkerId) === user.uid) {
        const done = await markWorkerCompleted(db, user.uid, jobId);
        await safePush(() => notifyJobStatus(db, jobId, user.uid));
        return res.status(200).json(done);
      }
      return res.status(403).json({ error: "Bara kunden kan avsluta uppdraget" });
    }
    // 30-minute hold from payment receipt (or now if paidAt is missing on a legacy job).
    const holdRef = db.collection("payoutHolds").doc(jobId);
    const hold = await holdRef.get();
    if (!hold.exists) {
      const paidMs = typeof job.paidAt?.toMillis === "function" ? job.paidAt.toMillis() : (typeof job.paidAt === "number" ? job.paidAt : Date.now());
      await holdRef.set({ jobId, startedAt: paidMs, releaseAt: paidMs + RELEASE_HOLD_MS, createdAt: FieldValue.serverTimestamp() });
    }
    await ref.set(
      {
        status: "completed",
        completedAt: FieldValue.serverTimestamp(),
        payoutStatus: job.payoutStatus && job.payoutStatus !== "awaiting_customer" && job.payoutStatus !== "none" ? job.payoutStatus : "scheduled",
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    const result = await scheduleOrTransfer(jobId);
    await safePush(() => notifyJobStatus(db, jobId, user.uid));
    // Completed jobs count on both profile cards.
    await safeRefresh(db, job.ownerId);
    await safeRefresh(db, job.workerId || job.assignedWorkerId);
    return res.status(200).json(result);
  } catch (error) {
    const failure = clientError(error, "Utbetalningen kunde inte planeras. Försök igen.", { where: "release-payout", status: 500 });
    return res.status(failure.status).json({ error: failure.message });
  }
}
