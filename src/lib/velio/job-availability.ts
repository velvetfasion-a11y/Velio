/**
 * Who may see and take a job. A job is open to every worker only while it is `open`.
 * Once a customer has accepted a worker (assigned) and through the work (worker_completed,
 * completed, cancelled) only the customer and the assigned worker keep it. The same rule is
 * enforced in firestore.rules (jobs read) and by the payments API, so a hacked client gains nothing.
 */

export const JOB_TAKEN_MESSAGE = "Uppdraget har redan tagits av någon annan.";
export const JOB_GONE_MESSAGE = "Uppdraget finns inte längre. Någon annan har redan tagit det.";

/** Payment states that mean a worker has been paid for or is being paid for the job. */
const PAYMENT_LOCKED = new Set(["processing", "succeeded", "partially_refunded", "refunded", "disputed", "dispute_lost"]);

export type JobFields = {
  status?: unknown;
  ownerId?: unknown;
  workerId?: unknown;
  assignedWorkerId?: unknown;
  paymentStatus?: unknown;
};

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

/** True while any worker may still see and take the job. */
export function isJobOpenToWorkers(job: JobFields) {
  const status = text(job.status) || "open";
  if (status !== "open") return false;
  if (PAYMENT_LOCKED.has(text(job.paymentStatus))) return false;
  if (text(job.workerId) || text(job.assignedWorkerId)) {
    // Opening the payment sheet only reserves the checkout; it is not an accepted booking yet.
    return ["requires_payment", "failed", "canceled"].includes(text(job.paymentStatus));
  }
  return true;
}

/** Customer, assigned worker, or everyone while the job is open. Mirrors the jobs read rule. */
export function canSeeJob(job: JobFields, uid: string) {
  if (!uid) return false;
  if (text(job.ownerId) === uid || text(job.workerId) === uid) return true;
  return isJobOpenToWorkers(job);
}

export type AcceptDecision = "ok" | "already" | "taken";

/**
 * The customer accepts `offerWorkerId`'s offer. "ok" = write it, "already" = this very worker already has the job
 * (a late retry or the payment webhook got there first), "taken" = someone else has it or it is over.
 */
export function acceptDecision(job: JobFields, offerWorkerId: string): AcceptDecision {
  const status = text(job.status) || "open";
  const worker = text(job.workerId);
  if (status === "open") {
    if (worker && worker !== offerWorkerId && PAYMENT_LOCKED.has(text(job.paymentStatus))) return "taken";
    return "ok";
  }
  if (status === "cancelled") return "taken";
  return worker && worker === offerWorkerId ? "already" : "taken";
}
