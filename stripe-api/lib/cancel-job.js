import { FieldValue } from "firebase-admin/firestore";
import { stripeClient } from "./stripe.js";
import { notifyJobStatus, safePush } from "./push.js";

const RELEASABLE = new Set(["requires_payment_method", "requires_confirmation", "requires_action", "requires_capture", "processing"]);
const CAPTURED = new Set(["succeeded", "refunded", "partially_refunded", "disputed"]);

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

export async function cancelJobForUser(db, uid, jobId, reason, options = {}) {
  const keepOpen = Boolean(options?.keepOpen);
  const ref = db.collection("jobs").doc(jobId);
  const snap = await ref.get();
  if (!snap.exists) fail(404, "Uppdraget finns inte");
  const job = snap.data();
  const offersSnap = await db.collection("offers").where("jobId", "==", jobId).limit(20).get();
  const accepted = offersSnap.docs.find((doc) => doc.data().status === "accepted" && doc.data().ownerId === uid);
  const anyAccepted = offersSnap.docs.find((doc) => doc.data().status === "accepted");
  const isCustomer = job.ownerId === uid;
  const isWorker = job.workerId === uid || Boolean(accepted);
  if (!isCustomer && !isWorker) fail(403, "Bara kunden eller utföraren kan avboka");
  if (job.status !== "open" && job.status !== "assigned") fail(409, "Uppdraget kan inte avbokas");
  if (job.payoutStatus === "paid" || job.payoutStatus === "scheduled" || job.transferId) {
    fail(409, "Utbetalningen har redan startat");
  }
  if (CAPTURED.has(job.paymentStatus)) fail(409, "Betalningen är redan genomförd");

  let released = false;
  if (job.paymentMethod === "saldo") {
    fail(409, job.paymentStatus === "succeeded" ? "Betalningen är redan genomförd" : "Betalningen med Saldo behandlas");
  }
  if (job.paymentIntentId) {
    const stripe = stripeClient();
    const intent = await stripe.paymentIntents.retrieve(job.paymentIntentId);
    if (intent.status === "succeeded") fail(409, "Betalningen är redan genomförd");
    if (RELEASABLE.has(intent.status)) {
      await stripe.paymentIntents.cancel(job.paymentIntentId);
      released = true;
    }
  }

  const note = String(reason || "").trim().slice(0, 500);
  // A helper withdrawing from a booking puts the mission back into open listings.
  // If the customer cancels, the customer's keep-or-delete choice decides.
  const reopen = isCustomer ? keepOpen : Boolean(isWorker && (job.status === "assigned" || job.workerId || anyAccepted));
  const other = isCustomer
    ? job.workerId || anyAccepted?.data()?.ownerId || offersSnap.docs.find((doc) => doc.data().status === "pending")?.data()?.ownerId
    : job.ownerId;

  if (reopen) {
    const batch = db.batch();
    batch.set(
      ref,
      {
        status: "open",
        workerId: FieldValue.delete(),
        assignedWorkerId: FieldValue.delete(),
        offerId: FieldValue.delete(),
        paymentStatus: "canceled",
        reopenedAt: FieldValue.serverTimestamp(),
        noticeSentAt: FieldValue.delete(),
        renotifiedAt: FieldValue.delete(),
        renotifyCount: FieldValue.delete(),
        cancelledBy: FieldValue.delete(),
        cancelReason: FieldValue.delete(),
        cancelledAt: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    for (const offerDoc of offersSnap.docs) {
      const st = offerDoc.data().status;
      if (st === "accepted" || st === "pending") {
        batch.set(offerDoc.ref, { status: "declined", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
    }
    await batch.commit();
  } else {
    await ref.set(
      {
        status: "cancelled",
        cancelledBy: uid,
        cancelReason: note,
        cancelledAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        ...(released ? { paymentStatus: "canceled" } : {}),
      },
      { merge: true },
    );
  }

  if (other && other !== uid) {
    const chats = await db.collection("chats").where("participantIds", "array-contains", uid).limit(30).get();
    const found = chats.docs.find((doc) => (doc.data().participantIds || []).includes(other));
    const chatRef = found
      ? found.ref
      : await db.collection("chats").add({
          participantIds: [uid, other],
          jobId,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
    await chatRef.collection("messages").add({
      senderId: uid,
      type: "cancelled",
      text: reopen ? (isCustomer ? "Kunden har avbokat bokningen och lagt upp uppdraget igen." : "Utföraren har avbokat bokningen. Uppdraget är öppet igen.") : "Uppdraget är avbokat.",
      jobId,
      createdAt: FieldValue.serverTimestamp(),
    });
    await chatRef.set({ updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }

  await safePush(() => notifyJobStatus(db, jobId, uid));
  return { ok: true, released, reopened: reopen };
}
