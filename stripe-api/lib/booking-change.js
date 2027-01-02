import { FieldValue } from "firebase-admin/firestore";

const CAPTURED = new Set(["succeeded", "refunded", "partially_refunded", "disputed"]);

/** District/city only: "Götgatan 12, 118 46 Stockholm" -> "Stockholm". Mirrors src/lib/velio/data.ts. */
export function publicAreaLabel(address) {
  const head = String(address || "").split("·")[0].trim();
  const parts = head.split(",").map((part) => part.trim()).filter(Boolean);
  const rest = parts.length > 1 ? parts.slice(1) : parts;
  for (let index = rest.length - 1; index >= 0; index -= 1) {
    const cleaned = rest[index].replace(/\d{3}\s?\d{2}/g, "").trim();
    if (cleaned && !/\d/.test(cleaned) && !/^sverige$/i.test(cleaned) && !/län$/i.test(cleaned)) return cleaned.slice(0, 80);
  }
  return "";
}

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

export async function applyBookingChangeForUser(db, uid, jobId, messageId) {
  const ref = db.collection("jobs").doc(jobId);
  const snap = await ref.get();
  if (!snap.exists) fail(404, "Uppdraget finns inte");
  const job = snap.data();
  const offers = await db.collection("offers").where("jobId", "==", jobId).where("status", "==", "accepted").limit(5).get();
  const accepted = offers.docs.find((doc) => doc.data().ownerId === uid);
  const isCustomer = job.ownerId === uid;
  const isWorker = job.workerId === uid || Boolean(accepted);
  if (!isCustomer && !isWorker) fail(403, "Bara kunden eller utföraren kan ändra bokningen");
  if (job.status !== "open" && job.status !== "assigned") fail(409, "Bokningen kan inte ändras");
  if (job.payoutStatus === "paid" || job.payoutStatus === "scheduled" || job.transferId) {
    fail(409, "Utbetalningen har redan startat");
  }
  if (CAPTURED.has(job.paymentStatus)) fail(409, "Betalningen är redan genomförd");

  const chats = await db.collection("chats").where("participantIds", "array-contains", uid).limit(30).get();
  let messageRef = null;
  let message = null;
  for (const chat of chats.docs) {
    const candidate = chat.ref.collection("messages").doc(String(messageId || ""));
    const found = await candidate.get();
    if (found.exists) {
      messageRef = candidate;
      message = found.data();
      break;
    }
  }
  if (!message || message.type !== "booking_change" || message.status !== "pending") fail(404, "Förslaget finns inte");
  if (message.senderId === uid) fail(403, "Du kan inte godkänna ditt eget förslag");
  // The proposal must belong to this job, never to another job between the same two people.
  if (message.jobId && message.jobId !== jobId) fail(409, "Förslaget hör till ett annat uppdrag");

  const when = `${String(message.date || "").slice(0, 40)}, ${String(message.time || "").slice(0, 8)}`.slice(0, 80);
  const schedule = { ...(job.schedule && typeof job.schedule === "object" ? job.schedule : {}), when };
  const patch = { schedule, updatedAt: FieldValue.serverTimestamp() };
  const place = String(message.place || "").trim();
  const description = String(message.description || "").trim();
  // Exact address stays private (jobs/{id}/private/address); the public job keeps the district only.
  if (place) {
    const area = publicAreaLabel(place);
    if (area) patch.areaLabel = area;
    patch.locationLabel = FieldValue.delete();
  }
  if (description) {
    patch.description = description.slice(0, 2000);
    if (patch.description !== (job.description || "")) {
      const { checkBookingDescription } = await import("./moderation-publish.js");
      await checkBookingDescription(db, { jobId, uid, description: patch.description });
    }
  }
  await ref.set(patch, { merge: true });
  if (place) {
    await ref.collection("private").doc("address").set(
      { ownerId: job.ownerId, formattedAddress: place.slice(0, 300), updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
  }
  await messageRef.set({ status: "accepted" }, { merge: true });
  return { ok: true };
}
