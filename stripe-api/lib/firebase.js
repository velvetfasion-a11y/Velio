import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

function app() {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not set");
  const credentials = JSON.parse(raw);
  return initializeApp({ credential: cert(credentials) });
}

export function adminDb() {
  app();
  return getFirestore();
}

// These mean the Admin SDK itself failed. A bad or expired client token is everything else under auth/.
const SERVER_SIDE_AUTH_CODES = new Set([
  "auth/internal-error",
  "auth/network-request-failed",
  "auth/insufficient-permission",
  "auth/project-not-found",
  "auth/service-account-not-found",
  "auth/invalid-credential",
]);

export function isBadTokenError(error) {
  const code = String(error?.code || "");
  if (code.startsWith("auth/")) return !SERVER_SIDE_AUTH_CODES.has(code);
  return /Decoding Firebase ID token failed|Firebase ID token has (expired|incorrect|no)|ID token (has|is)/i.test(String(error?.message || ""));
}

export function invalidSessionError() {
  const error = new Error("Din inloggning har gått ut. Logga in igen.");
  error.status = 401;
  error.code = "invalid_token";
  return error;
}

export async function userFromRequest(req, deps = {}) {
  const header = String(req.headers.authorization || "").trim();
  const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, "").trim() : "";
  if (!token) {
    const error = new Error("Logga in igen");
    error.status = 401;
    throw error;
  }
  try {
    const decoded = deps.verifyIdToken
      ? await deps.verifyIdToken(token)
      : (app(), await getAuth().verifyIdToken(token));
    return decoded;
  } catch (error) {
    if (isBadTokenError(error)) throw invalidSessionError();
    throw error;
  }
}

export async function requireAdmin(req) {
  const user = await userFromRequest(req);
  if (user.admin === true) return user;
  const snap = await adminDb().collection("admins").doc(user.uid).get();
  if (snap.exists) return user;
  const error = new Error("Du har inte behörighet");
  error.status = 403;
  throw error;
}

export function adminAuth() {
  app();
  return getAuth();
}
