import { createHash, randomBytes } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "./firebase.js";
import { normalizePersonalNumber, personalNumberLookupHash, personalNumberSecret } from "./personal-number.js";
import { saveVerifiedIdentity } from "./identity-store.js";
import { firstNameOf } from "./public-identity.js";

/**
 * Standalone "Fortsätt med BankID" login (no Firebase user yet).
 * The browser only ever holds a random session secret; Firestore stores its SHA-256, so a leaked
 * identitySessions document can't be replayed. Login sessions live next to verification sessions
 * under identitySessions/login_<hash> and are server-only (no client rules).
 */
export function hasBearer(req) {
  return String(req.headers.authorization || "").startsWith("Bearer ");
}

export function wantsLogin(req) {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  return body.mode === "login" || !hasBearer(req);
}

export function loginSessionKey(sessionId) {
  return `login_${createHash("sha256").update(String(sessionId)).digest("hex")}`;
}

export function newLoginSessionId() {
  return randomBytes(32).toString("base64url");
}

export function readLoginSessionId(req) {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const id = String(body.sessionId || "");
  return /^[A-Za-z0-9_-]{40,64}$/.test(id) ? id : "";
}

async function liveUid(uid) {
  if (!uid) return "";
  try {
    await adminAuth().getUser(uid);
    return uid;
  } catch {
    return "";
  }
}

/**
 * Claims identityLookup for newUid. Returns "" when this caller won, or the uid that already owns it.
 * The transaction is the only place the pointer is created, so two first logins cannot both win.
 */
export async function claimPersonnummerUid(db, lookupRef, newUid) {
  return db.runTransaction(async (tx) => {
    const current = await tx.get(lookupRef);
    const owner = current.exists ? String(current.data()?.uid || "") : "";
    if (owner && owner !== newUid) return owner;
    tx.set(lookupRef, { uid: newUid, createdAt: FieldValue.serverTimestamp() });
    return "";
  });
}

/**
 * Finds the VELIO account already tied to this personnummer (identityLookup) or creates one,
 * stores the verified identity server-side, and returns a Firebase custom token for it.
 */
export async function signInWithBankIdClaims(claims) {
  const pn = normalizePersonalNumber(claims.ssn || claims.socialno || claims.personalNumber);
  if (!pn) {
    const error = new Error("BankID gav inget personnummer. Försök igen.");
    error.status = 502;
    throw error;
  }
  const db = adminDb();
  const lookupRef = db.collection("identityLookup").doc(personalNumberLookupHash(pn, personalNumberSecret()));
  const lookup = await lookupRef.get();
  let uid = await liveUid(lookup.data()?.uid);
  let created = false;
  if (!uid) {
    const name = String(claims.name || [claims.given_name, claims.family_name].filter(Boolean).join(" ")).slice(0, 80);
    const user = await adminAuth().createUser({ ...(firstNameOf(name) ? { displayName: firstNameOf(name) } : {}) });
    const other = await claimPersonnummerUid(db, lookupRef, user.uid);
    if (!other) {
      uid = user.uid;
      created = true;
    } else {
      const live = await liveUid(other);
      if (live) {
        await adminAuth().deleteUser(user.uid).catch(() => undefined);
        uid = live;
      } else {
        // The lookup pointed at a deleted account. Keep the user we just created.
        await lookupRef.set({ uid: user.uid, createdAt: FieldValue.serverTimestamp() });
        uid = user.uid;
        created = true;
      }
    }
  }
  const { name, ageBand } = await saveVerifiedIdentity(uid, claims);
  const customToken = await adminAuth().createCustomToken(uid, { bankid: true });
  return { uid, created, name, ageBand, customToken };
}
