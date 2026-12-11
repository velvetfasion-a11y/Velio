import { createHash, randomBytes } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "./firebase.js";
import { normalizePersonalNumber, personalNumberLookupHash, personalNumberSecret } from "./personal-number.js";
import { saveVerifiedIdentity } from "./idura.js";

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
  const lookupRef = adminDb().collection("identityLookup").doc(personalNumberLookupHash(pn, personalNumberSecret()));
  const lookup = await lookupRef.get();
  let uid = await liveUid(lookup.data()?.uid);
  let created = false;
  if (!uid) {
    const name = String(claims.name || [claims.given_name, claims.family_name].filter(Boolean).join(" ")).slice(0, 80);
    const user = await adminAuth().createUser({ ...(name ? { displayName: name } : {}) });
    uid = user.uid;
    created = true;
    // Point the lookup at the new account (also repairs a lookup left by a deleted account).
    await lookupRef.set({ uid, createdAt: FieldValue.serverTimestamp() });
  }
  const { name, ageBand } = await saveVerifiedIdentity(uid, claims);
  const customToken = await adminAuth().createCustomToken(uid, { bankid: true });
  return { uid, created, name, ageBand, customToken };
}
