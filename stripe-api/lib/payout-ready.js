/**
 * Customer-facing payout readiness of a helper.
 * Mirrors the payment-start guard (connect-gate.js workerNotPayableReason) and publishes ONE boolean,
 * publicIdentity/{uid}.payoutReady, which signed-in users may read. No personal or Stripe data is exposed.
 */
import { workerNotPayableReason } from "./connect-gate.js";

export function helperPayoutReady(worker) {
  return workerNotPayableReason(worker) === "";
}

/** Writes payoutReady only when it changed. Never throws: readiness is a convenience flag, the backend guard stays. */
export async function syncPayoutReady(db, uid, worker) {
  if (!uid) return null;
  const ready = helperPayoutReady(worker);
  try {
    const ref = db.collection("publicIdentity").doc(uid);
    const snap = await ref.get();
    if (snap.exists && snap.data()?.payoutReady === ready) return ready;
    await ref.set({ payoutReady: ready }, { merge: true });
  } catch (error) {
    console.error("payoutReady sync failed", String(error?.message || error).slice(0, 200));
  }
  return ready;
}

/** After a status refresh: read the stored user (it may hold stripePayoutsEnabled) and publish readiness. */
export async function publishPayoutReady(db, uid) {
  if (!uid) return null;
  try {
    const snap = await db.collection("users").doc(uid).get();
    return await syncPayoutReady(db, uid, snap.exists ? snap.data() : null);
  } catch (error) {
    console.error("payoutReady publish failed", String(error?.message || error).slice(0, 200));
    return null;
  }
}
