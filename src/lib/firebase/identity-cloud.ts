import { doc, getDoc, onSnapshot } from "firebase/firestore";
import { firebaseAuth, firebaseDb } from "@/lib/firebase/client";
import { paymentsApiBase } from "@/lib/stripe/config";
import { identityFromData, type BookingParties, type PublicIdentity } from "@/lib/velio/identity";
import { useVelio } from "@/lib/velio/store";

/**
 * Public names. publicIdentity/{uid} is written by velio-api (Stripe Identity result, first name, company name);
 * the app only reads it. See stripe-api/lib/public-identity.js and the publicIdentity rules.
 */

const requested = new Set<string>();

/** Asks velio-api to refresh the signed-in user's card (and creates it for new accounts). Null when offline. */
export async function syncPublicIdentity(options: { companyName?: string; preferredFirstName?: string } = {}): Promise<PublicIdentity | null> {
  const base = paymentsApiBase();
  const user = firebaseAuth().currentUser;
  if (!base || !user) return null;
  const token = await user.getIdToken().catch(() => undefined);
  if (!token) return null;
  const response = await fetch(base + "/api/support/identity/sync", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ ...(options.companyName ? { companyName: options.companyName } : {}), ...(options.preferredFirstName ? { preferredFirstName: options.preferredFirstName } : {}) }),
  }).catch(() => null);
  if (!response) return null;
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    const error = new Error(typeof body.error === "string" ? body.error : "Namnet kunde inte uppdateras. Försök igen.");
    (error as Error & { friendly?: boolean }).friendly = true;
    throw error;
  }
  const snap = await getDoc(doc(firebaseDb(), "publicIdentity", user.uid)).catch(() => null);
  if (!snap?.exists()) return null;
  const identity = identityFromData(user.uid, snap.data());
  useVelio.setState({ myIdentity: identity, identities: { ...useVelio.getState().identities, [user.uid]: identity } });
  return identity;
}

/** Live copy of the signed-in user's own card (shortName, verified badge). Returns the unsubscribe function. */
export function watchOwnIdentity(uid: string) {
  return onSnapshot(
    doc(firebaseDb(), "publicIdentity", uid),
    (snap) => {
      if (!snap.exists()) return;
      const identity = identityFromData(uid, snap.data());
      const state = useVelio.getState();
      useVelio.setState({ myIdentity: identity, identities: { ...state.identities, [uid]: identity } });
    },
    () => undefined,
  );
}

/** Loads the cards of people that show up in jobs, offers and chats, then renames matching chat peers. */
export async function ensureIdentities(uids: Iterable<string>) {
  const missing = [...new Set([...uids].filter((uid) => uid && !requested.has(uid) && !useVelio.getState().identities[uid]))].slice(0, 60);
  if (!missing.length) return;
  for (const uid of missing) requested.add(uid);
  const database = firebaseDb();
  const found: Record<string, PublicIdentity> = {};
  await Promise.all(
    missing.map(async (uid) => {
      try {
        const snap = await getDoc(doc(database, "publicIdentity", uid));
        if (snap.exists()) found[uid] = identityFromData(uid, snap.data());
        else requested.delete(uid);
      } catch {
        requested.delete(uid);
      }
    }),
  );
  if (!Object.keys(found).length) return;
  const state = useVelio.getState();
  const peers = { ...state.peers };
  for (const [uid, identity] of Object.entries(found)) {
    const peer = peers[uid];
    if (peer && (peer.name === "Kontakt" || peer.name === "Kund" || peer.name !== identity.publicName)) peers[uid] = { ...peer, name: identity.publicName };
  }
  useVelio.setState({ identities: { ...state.identities, ...found }, peers });
}

export function forgetIdentities() {
  requested.clear();
}

/** Full legal names of both sides. Readable only by the customer and the booked worker, once the booking is paid. */
export async function loadBookingParties(jobId: string): Promise<BookingParties | null> {
  if (!jobId) return null;
  const known = useVelio.getState().bookingParties[jobId];
  if (known) return known;
  try {
    const snap = await getDoc(doc(firebaseDb(), "jobs", jobId, "private", "parties"));
    if (!snap.exists()) return null;
    const data = snap.data();
    const parties = {
      customerName: typeof data.customerName === "string" ? data.customerName.slice(0, 120) : "",
      workerName: typeof data.workerName === "string" ? data.workerName.slice(0, 120) : "",
    };
    useVelio.setState({ bookingParties: { ...useVelio.getState().bookingParties, [jobId]: parties } });
    return parties;
  } catch {
    return null;
  }
}
