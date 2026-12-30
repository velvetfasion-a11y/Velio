import { isJobOpenToWorkers } from "./job-availability";

export type NotificationJob = {
  ownerId?: string;
  workerId?: string;
  assignedWorkerId?: string;
  directWorkerId?: string;
  status?: string;
  paymentStatus?: string;
};

/** The view the signed-in person may see. Never exposes another person's taken or private mission. */
export function notificationJobAccess(
  job: NotificationJob,
  uid: string,
  view: "owner" | "helper" | "auto" = "auto",
  blockedIds: string[] = [],
): "owner" | "assigned" | "helper" | "unavailable" {
  if (!uid) return "unavailable";
  if (job.ownerId === uid) return view === "helper" ? "unavailable" : "owner";
  if (view === "owner") return "unavailable";
  if (job.ownerId && blockedIds.includes(job.ownerId)) return "unavailable";
  if (!isJobOpenToWorkers(job) && (job.workerId === uid || job.assignedWorkerId === uid)) return "assigned";
  if (isJobOpenToWorkers(job) && (!job.directWorkerId || job.directWorkerId === uid)) return "helper";
  return "unavailable";
}
