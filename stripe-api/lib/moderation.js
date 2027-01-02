import { FieldValue } from "firebase-admin/firestore";
import { upsertAlert } from "./alerts.js";
import { normalizeText, sha256Hex } from "./moderation-core.js";

export * from "./moderation-core.js";

export async function assertModerationJobOwner(db, jobId, uid) {
  const forbidden = () => Object.assign(new Error("Du kan bara granska dina egna uppdrag"), { status: 403 });
  if (
    typeof jobId !== "string" || !jobId || jobId.length > 128 ||
    jobId.includes("/") || jobId === "." || jobId === ".." ||
    /^__.*__$/.test(jobId) || !uid
  ) throw forbidden();
  const job = await db.collection("jobs").doc(jobId).get();
  if (!job.exists || job.data()?.ownerId !== uid) throw forbidden();
}

export async function recordModerationReport(db, {
  type,
  uid,
  jobId = null,
  messageId = null,
  conversationId = null,
  text = "",
  images = [],
  outcome,
}) {
  const firstImage = (images || []).find((img) => typeof img === "string" && /^data:image\//.test(img)) || null;
  const imageSha256 = firstImage ? sha256Hex(firstImage) : null;

  // CRITICAL CSAM RULE: Never store suspected CSAM image bytes in Firestore.
  const safeImagePreview = outcome.csamSuspected ? null : firstImage;

  const docData = {
    type: String(type || "job").slice(0, 40),
    uid: String(uid || ""),
    jobId: jobId ? String(jobId).slice(0, 128) : null,
    messageId: messageId ? String(messageId).slice(0, 128) : null,
    conversationId: conversationId ? String(conversationId).slice(0, 128) : null,
    decision: outcome.decision,
    status: outcome.decision === "block" ? "blocked" : "pending",
    category: outcome.category || "sexual_explicit",
    csamSuspected: Boolean(outcome.csamSuspected),
    scores: outcome.scores,
    provider: outcome.provider || "heuristic",
    textSnippet: normalizeText(text).slice(0, 400),
    imagePreview: safeImagePreview,
    imageSha256,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  const ref = await db.collection("moderationReports").add(docData);

  if (outcome.decision === "block" || outcome.csamSuspected) {
    await upsertAlert(db, {
      key: `moderation:${ref.id}`,
      type: outcome.csamSuspected ? "csam_suspected" : "content_blocked",
      severity: outcome.csamSuspected ? "critical" : "warning",
      title: outcome.csamSuspected
        ? "AKUT: Misstänkt olagligt material (CSAM)"
        : "Blockerat innehåll rapporterat",
      body: outcome.csamSuspected
        ? "Materialet sparades INTE. Öppna Granska och anmäl till Polisen."
        : `${type} stoppades (${outcome.category}). Granska i admin.`,
      userId: uid || null,
      jobId: jobId || null,
      reportId: ref.id,
    }).catch(() => undefined);
  }

  return ref.id;
}
