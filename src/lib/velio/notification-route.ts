export type NotificationData = {
  id?: string;
  kind?: string;
  peer?: string;
  chatId?: string;
  jobId?: string;
  route?: string;
};

export type NotificationDestination =
  | { type: "chat"; peer: string }
  | { type: "mission"; jobId: string; view: "owner" | "helper" | "auto" }
  | { type: "helper-home" }
  | { type: "notifications" };

const value = (v: unknown) => (typeof v === "string" ? v : "");

/** Reads new routed payloads and the payloads of notifications sent before routes existed. */
export function resolveNotification(data: NotificationData | null | undefined): NotificationDestination | null {
  if (!data || typeof data !== "object") return null;
  const jobId = value(data.jobId);
  const peer = value(data.peer);
  const route = value(data.route);
  const id = value(data.id);

  if (data.kind === "chat") return peer ? { type: "chat", peer } : null;
  if (route === "helper-home" || data.kind === "helper-count") return { type: "helper-home" };

  if (jobId && jobId.length <= 128 && !jobId.includes("/")) {
    if (route === "mission-owner" || id.startsWith("mission-stale-")) return { type: "mission", jobId, view: "owner" };
    if (route === "mission-helper" || id.startsWith("job-reminder-")) return { type: "mission", jobId, view: "helper" };
    // Older job and offer notifications that name a person still open that conversation.
    if (peer && data.kind !== "info") return { type: "chat", peer };
    return { type: "mission", jobId, view: "auto" };
  }
  if (peer) return { type: "chat", peer };
  if (route === "notifications" || data.kind === "job" || route === "mission-owner" || route === "mission-helper") {
    return { type: "notifications" };
  }
  return null;
}
