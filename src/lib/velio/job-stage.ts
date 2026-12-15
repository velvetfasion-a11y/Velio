/**
 * One status for a job, the same words for the customer and the worker.
 * Until the customer has accepted (paid) the worker's offer, both sides see "Väntar på svar".
 */
export type JobStageInput = {
  cancelled?: boolean;
  /** jobs/{id}.status: open, assigned, worker_completed, completed, cancelled */
  jobStatus?: string;
  /** The offer is paid (money is held by VELIO). */
  paid?: boolean;
  /** 2 = worker on the way, 3 = arrived. */
  step?: number;
};

export type JobStage = { label: string; tone: "active" | "done" | "muted" | "waiting" };

export function jobStage(input: JobStageInput): JobStage {
  if (input.cancelled || input.jobStatus === "cancelled") return { label: "Avbokad", tone: "muted" };
  if (input.jobStatus === "completed") return { label: "Klar", tone: "done" };
  if (input.jobStatus === "worker_completed") return { label: "Klar – väntar på godkännande", tone: "active" };
  if (input.paid || input.jobStatus === "assigned") {
    if ((input.step ?? 0) >= 3) return { label: "Framme", tone: "active" };
    if ((input.step ?? 0) >= 2) return { label: "På väg", tone: "active" };
    return { label: "Bokad och betald", tone: "active" };
  }
  return { label: "Väntar på svar", tone: "waiting" };
}
