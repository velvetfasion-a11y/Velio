import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "./firebase.js";
import { maybeAwardReferral, prepareReferral } from "./referral.js";
import {
  ageBandFor,
  birthDateFromPersonalNumber,
  encryptPersonalNumber,
  normalizePersonalNumber,
  personalNumberLookupHash,
  personalNumberSecret,
} from "./personal-number.js";

/**
 * Server-only write after Idura Verify returns a verified BankID id_token.
 * - users/{uid}: idVerified, ageBand and display name only.
 * - identityPrivate/{uid}: AES-256-GCM personnummer and HMAC lookup hash. No client access.
 * The plaintext number is never kept on users/{uid} and never returned by the HTTP API.
 */
export async function saveVerifiedIdentity(uid, claims, { ref = "" } = {}) {
  const name = String(claims.name || [claims.given_name, claims.family_name].filter(Boolean).join(" ")).slice(0, 80);
  const pn = normalizePersonalNumber(claims.ssn || claims.socialno || claims.personalNumber);
  if (!pn) {
    const error = new Error("BankID gav inget personnummer. Försök igen.");
    error.status = 502;
    throw error;
  }
  const secret = personalNumberSecret();
  const birth = birthDateFromPersonalNumber(pn);
  const ageBand = ageBandFor(birth);
  if (!ageBand) {
    const error = new Error("Personnumret från BankID kunde inte läsas.");
    error.status = 502;
    throw error;
  }
  const lookupHash = personalNumberLookupHash(pn, secret);
  const db = adminDb();
  if (ref) {
    const existing = await db.collection("users").doc(uid).get();
    if (!existing.exists) {
      await db.collection("users").doc(uid).set({
        uid,
        accountType: "private",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    await prepareReferral(db, uid, ref);
  }
  const userRef = db.collection("users").doc(uid);
  const privateRef = db.collection("identityPrivate").doc(uid);
  const lookupRef = db.collection("identityLookup").doc(lookupHash);
  const businessRef = db.collection("businesses").doc(uid);
  await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const lookupSnap = await tx.get(lookupRef);
    const businessSnap = await tx.get(businessRef);
    if (businessSnap.exists) tx.update(businessRef, { idVerified: true });
    const otherUid = lookupSnap.exists ? lookupSnap.data()?.uid : null;
    if (otherUid && otherUid !== uid) {
      const error = new Error("Det här BankID är redan kopplat till ett annat VELIO-konto. Logga in med BankID i stället.");
      error.status = 409;
      error.code = "identity_in_use";
      throw error;
    }
    tx.set(
      privateRef,
      {
        uid,
        method: "bankid",
        provider: "idura",
        personnummerEnc: encryptPersonalNumber(pn, secret),
        personnummerHash: lookupHash,
        dob: birth.iso,
        ageBand,
        verifiedName: name,
        verifiedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    if (!lookupSnap.exists) tx.set(lookupRef, { uid, createdAt: FieldValue.serverTimestamp() });
    tx.set(
      userRef,
      {
        ...(userSnap.exists ? {} : { uid, accountType: "private", createdAt: FieldValue.serverTimestamp() }),
        idVerified: true,
        idMethod: "bankid",
        idStatus: "verified",
        ...(name ? { verifiedName: name } : {}),
        ageBand,
        idVerifiedAt: FieldValue.serverTimestamp(),
        nationalId: FieldValue.delete(),
        personnummerHash: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  });
  try {
    await maybeAwardReferral(db, uid);
  } catch (error) {
    console.error("referral award failed", error);
  }
  return { name, ageBand };
}

/** Copies the server-verified BankID badge onto a business published after verification. */
export async function syncVerifiedBadge(uid) {
  const db = adminDb();
  const user = await db.collection("users").doc(uid).get();
  const verified = user.data()?.idVerified === true;
  const businessRef = db.collection("businesses").doc(uid);
  const business = await businessRef.get();
  if (business.exists && business.data()?.idVerified !== verified) {
    await businessRef.update({ idVerified: verified });
  }
  return verified;
}
