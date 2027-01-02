import { firebaseAuth } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";

export const MODERATION_NOTICE =
  "Vi accepterar inte sexuellt explicit eller olagligt innehåll.";

export type ModerationDecision = "allow" | "review" | "block";
export type ModerationCategory = "sexual_explicit" | "sexual_minors" | "illegal" | null;
export type ModerationUploadType =
  | "job"
  | "job_photo"
  | "chat_image"
  | "chat_text"
  | "profile_photo"
  | "provider_photo";

export interface ModerationResponse {
  decision: ModerationDecision;
  category: ModerationCategory;
  csamSuspected?: boolean;
  userMessage?: string | null;
  reportId?: string | null;
  provider?: string;
}

const CSAM_LOCAL =
  /\b(barnporr|barnp0rr|cp\s*vid|csam|pedofil|sex\s+med\s+barn|minderårig\w*\s+sex|underage\s+sex|child\s+porn)\b/i;
const EXPLICIT_BLOCK_LOCAL =
  /\b(köpa\s+sex|sälja\s+sex|sexuella\s+tjänster|sexuell\s+tjänst|sexarbete|eskorttjänst|escort\s+service|happy\s+ending|erotisk\s+massage|sexmassage|sex\s+massage|nakenstädning|städning\s+naken|nakenbilder|porrfilm|spela\s+in\s+porr|blowjob|handjob|sug\s+av\s+mig|knulla\s+mig|söker\s+sex|betalar\s+för\s+sex|betala\s+för\s+sex|onlyfans\s+sex|prostitution|sexträff|sexdejt)\b/i;
const EXPLICIT_REVIEW_LOCAL =
  /\b(nakenmodell|nakenfotografering|boudoir\s+naken|sensuell\s+massage|tantramassage|strippa|striptease|escort|eskort)\b/i;
const ILLEGAL_BLOCK_LOCAL =
  /\b(köpa\s+kokain|sälja\s+kokain|köpa\s+amfetamin|sälja\s+amfetamin|köpa\s+heroin|sälja\s+knark|köpa\s+knark|köpa\s+cannabis|sälja\s+gräs|langa\s+droger|köpa\s+skjutvapen|sälja\s+pistol|köpa\s+vapen|göra\s+inbrott|stjäla\s+bil|bilstöld|penningtvätt|falska\s+sedlar|köpa\s+falskt\s+id|mörda\s+någon|misshandla\s+någon|hitman|buy\s+cocaine|sell\s+cocaine|buy\s+meth|illegal\s+weapons?)\b/i;

export function precheckTextLocally(rawText: string): ModerationResponse {
  const text = String(rawText || "").normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!text) return { decision: "allow", category: null };
  if (CSAM_LOCAL.test(text)) {
    return { decision: "block", category: "sexual_minors", csamSuspected: true, userMessage: MODERATION_NOTICE };
  }
  if (EXPLICIT_BLOCK_LOCAL.test(text)) {
    return { decision: "block", category: "sexual_explicit", userMessage: MODERATION_NOTICE };
  }
  if (ILLEGAL_BLOCK_LOCAL.test(text)) {
    return { decision: "block", category: "illegal", userMessage: MODERATION_NOTICE };
  }
  if (EXPLICIT_REVIEW_LOCAL.test(text)) {
    return { decision: "review", category: "sexual_explicit", userMessage: "Vi granskar ditt uppdrag." };
  }
  return { decision: "allow", category: null };
}

export async function moderateUpload(input: {
  type: ModerationUploadType;
  text?: string;
  images?: string[];
  jobId?: string;
  messageId?: string;
  conversationId?: string;
}): Promise<ModerationResponse> {
  const local = input.text ? precheckTextLocally(input.text) : { decision: "allow" as const, category: null };

  try {
    const user = firebaseAuth()?.currentUser;
    const base = paymentsApiBase();
    if (!user || !base) return local;
    const token = await user.getIdToken();
    const res = await fetch(`${base}/api/support/moderate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        type: input.type,
        text: input.text || "",
        images: (input.images || []).slice(0, 5),
        jobId: input.jobId || null,
        messageId: input.messageId || null,
        conversationId: input.conversationId || null,
      }),
    });
    if (!res.ok) return local;
    const data = (await res.json()) as ModerationResponse;
    if (data && (data.decision === "allow" || data.decision === "review" || data.decision === "block")) {
      return data;
    }
    return local;
  } catch {
    return local;
  }
}

export async function attachModerationJobId(reportId: string, jobId: string): Promise<void> {
  try {
    const user = firebaseAuth()?.currentUser;
    const base = paymentsApiBase();
    if (!user || !base || !reportId || !jobId) return;
    const token = await user.getIdToken();
    await fetch(`${base}/api/support/moderate-attach`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ reportId, jobId }),
    });
  } catch {
    // Non-blocking
  }
}

export const PUBLISHING_MESSAGE = "Publiceras…";
export const QUEUED_JOB_MESSAGE = "Granskas – publiceras snart";
export const REJECTED_JOB_MESSAGE = "Avvisat – uppdraget har inte publicerats.";

export type ServerModeration = ModerationResponse & { jobStatus?: string; messageId?: string | null };

export async function requestModeration(body: Record<string, unknown>): Promise<ServerModeration> {
  const user = firebaseAuth()?.currentUser;
  const base = paymentsApiBase();
  if (!user || !base) throw new Error("Logga in igen för att publicera.");
  const token = await user.getIdToken();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(`${base}/api/support/moderate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !["allow", "review", "block"].includes(data.decision)) {
      throw new Error(data?.error || "Granskningen kunde inte slutföras.");
    }
    return data as ServerModeration;
  } finally {
    clearTimeout(timer);
  }
}

const publication = new Map<string, string>();
export function publishingJobStatus(id: string): string | undefined {
  return publication.get(id);
}

export function clearPublishingJobStatus(id: string) {
  publication.delete(id);
}

export async function publishCloudJob(jobId: string): Promise<string> {
  publication.set(jobId, "publishing");
  const store = (await import("@/lib/velio/store")).useVelio;
  store.getState().showToast(PUBLISHING_MESSAGE);
  let status = "pending_review";
  try {
    const result = await requestModeration({ type: "job", jobId, publish: true });
    const { firebaseDb } = await import("@/lib/firebase/client");
    const { doc, getDocFromServer } = await import("firebase/firestore");
    const snap = await getDocFromServer(doc(firebaseDb(), "jobs", jobId));
    status = snap.exists() ? String(snap.data().status || "pending_review") : "pending_review";
    if (result.decision === "block") status = snap.exists() ? status : "rejected";
  } catch {
    // The job was created as pending_review and remains hidden if the check fails.
    status = "pending_review";
  }
  publication.set(jobId, status);
  return status;
}

export function jobPublicationMessage(status: string): string {
  if (status === "open") return "Uppdraget är publicerat";
  if (status === "rejected") return "Uppdraget avvisades och har inte publicerats. Vi accepterar inte sexuellt explicit eller olagligt innehåll.";
  return QUEUED_JOB_MESSAGE;
}
