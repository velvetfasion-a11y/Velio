import { createPublicKey, createVerify } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "./firebase.js";
import {
  ageBandFor,
  birthDateFromPersonalNumber,
  encryptPersonalNumber,
  normalizePersonalNumber,
  personalNumberLookupHash,
  personalNumberSecret,
} from "./personal-number.js";

import QRCode from "qrcode";
import { iduraBrokerDomain, iduraEnvironment } from "./idura-env.js";

export { iduraBrokerDomain, iduraEnvironment };

const hintSv = {
  outstandingTransaction: "Starta BankID-appen.",
  noClient: "Starta BankID-appen.",
  started: "BankID startar.",
  userSign: "Skriv in din säkerhetskod i BankID-appen.",
  userMrtd: "Legitimera dig i BankID-appen.",
};

export function iduraConfigured() {
  return Boolean(process.env.IDURA_DOMAIN && process.env.IDURA_CLIENT_ID && process.env.IDURA_CLIENT_SECRET);
}

function issuer() {
  return `https://${iduraBrokerDomain()}`;
}

function form(fields) {
  return new URLSearchParams(fields);
}

async function iduraPost(path, fields) {
  const id = process.env.IDURA_CLIENT_ID || "";
  const secret = process.env.IDURA_CLIENT_SECRET || "";
  const basic = Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString("base64");
  const response = await fetch(`${issuer()}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form({ ...fields, client_id: id, client_secret: secret }),
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

export function bankIdLaunchUrl(autoStartToken) {
  return `https://app.bankid.com/?autostarttoken=${encodeURIComponent(autoStartToken)}&redirect=null`;
}

export async function qrImage(qrData) {
  if (!qrData) return "";
  return QRCode.toDataURL(String(qrData), { margin: 1, width: 280, errorCorrectionLevel: "M" });
}

export async function startHeadless(endUserIp) {
  const started = await iduraPost("/headless/authorize", {
    scope: "openid",
    acr_values: "urn:grn:authn:se:bankid",
    end_user_ip: endUserIp || "127.0.0.1",
  });
  if (!started.ok || !started.data.headless_req_id) {
    const error = new Error(started.data.error_description || started.data.error || "BankID kunde inte startas");
    error.status = started.status >= 500 ? 502 : 400;
    throw error;
  }
  const acr = started.data.acr_data || {};
  return {
    reqId: started.data.headless_req_id,
    expiresIn: Number(started.data.expires_in) || 120,
    qrData: acr.qrData || "",
    autoStartToken: acr.autoStartToken || "",
    hintCode: acr.hintCode || "outstandingTransaction",
  };
}

export async function pollHeadless(reqId) {
  const polled = await iduraPost("/oauth2/token", {
    grant_type: "urn:grn:params:grant-type:headless",
    headless_req_id: reqId,
  });
  if (polled.ok && polled.data.id_token) {
    const claims = await verifiedClaims(polled.data.id_token);
    return { status: "complete", claims };
  }
  const error = polled.data.error || "";
  if (error === "authorization_pending" || error === "slow_down") {
    const acr = polled.data.acr_data || {};
    return { status: "pending", qrData: acr.qrData || "", hintCode: acr.hintCode || "" };
  }
  return { status: "failed", message: polled.data.error_description || "BankID avbröts." };
}

let jwksCache = { url: "", keys: [], exp: 0 };

async function jwks() {
  if (jwksCache.keys.length && Date.now() < jwksCache.exp) return jwksCache.keys;
  const config = await fetch(`${issuer()}/.well-known/openid-configuration`).then((response) => response.json());
  const set = await fetch(config.jwks_uri).then((response) => response.json());
  jwksCache = { url: config.jwks_uri, keys: set.keys || [], exp: Date.now() + 10 * 60 * 1000 };
  return jwksCache.keys;
}

function b64urlJson(part) {
  const padded = part.replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
}

/** Header and claims checks that do not need the network. Signature is verified separately. */
export function assertIdTokenShape(header, payload, { issuer: expectedIss, audience, now = Date.now() } = {}) {
  if (header?.alg !== "RS256") throw new Error("BankID-svaret har fel signaturmetod");
  if (!header?.kid || typeof header.kid !== "string") throw new Error("BankID-nyckeln saknas");
  if (!payload || payload.iss !== expectedIss) throw new Error("BankID-svaret kom från fel utfärdare");
  const exp = Number(payload.exp);
  if (!Number.isFinite(exp) || exp * 1000 < now - 60_000) throw new Error("BankID-svaret har gått ut");
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audience || !audiences.includes(audience)) throw new Error("BankID-svaret gäller inte VELIO");
  const method = String(payload.acr || payload.authenticationtype || "");
  if (!method.includes("se:bankid")) throw new Error("BankID-svaret är inte en BankID-inloggning");
  return payload;
}

async function verifiedClaims(idToken) {
  const [headerPart, payloadPart, signaturePart] = String(idToken).split(".");
  if (!headerPart || !payloadPart || !signaturePart) throw new Error("Ogiltigt BankID-svar");
  const header = b64urlJson(headerPart);
  const payload = b64urlJson(payloadPart);
  assertIdTokenShape(header, payload, { issuer: issuer(), audience: process.env.IDURA_CLIENT_ID || "" });
  const jwk = (await jwks()).find((key) => key.kid === header.kid && (key.use === "sig" || !key.use));
  if (!jwk) throw new Error("BankID-nyckeln saknas");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  const verify = createVerify("RSA-SHA256");
  verify.update(`${headerPart}.${payloadPart}`);
  verify.end();
  const signature = Buffer.from(signaturePart.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (!verify.verify(key, signature)) throw new Error("BankID-svaret kunde inte kontrolleras");
  return payload;
}

/** Keyed HMAC lookup hash. Throws PiiConfigError when VELIO_PN_SECRET is missing in production. */
export function hashPersonnummer(value) {
  const pn = normalizePersonalNumber(value);
  if (!pn) return "";
  return personalNumberLookupHash(pn);
}

export function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  const first = Array.isArray(forwarded) ? forwarded[0] : String(forwarded || "").split(",")[0];
  return first.trim() || req.socket?.remoteAddress || "127.0.0.1";
}

/**
 * Server-only write after a verified BankID id_token.
 * - users/{uid}: idVerified, ageBand and display name only (owner-readable, client cannot write these).
 * - identityPrivate/{uid}: AES-256-GCM personnummer, HMAC lookup hash, birth date. No client access.
 * The plaintext number and any legacy client-written nationalId are never kept on users/{uid}.
 */
export async function saveVerifiedIdentity(uid, claims) {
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
  const userRef = db.collection("users").doc(uid);
  const privateRef = db.collection("identityPrivate").doc(uid);
  const lookupRef = db.collection("identityLookup").doc(lookupHash);
  const businessRef = db.collection("businesses").doc(uid);
  await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const lookupSnap = await tx.get(lookupRef);
    const businessSnap = await tx.get(businessRef);
    // Public badge only. No name, number or age on the public listing.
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

export function hintText(code) {
  return hintSv[code] || "Väntar på BankID.";
}
