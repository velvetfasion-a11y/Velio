import { createHash } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { Environment, NotificationTypeV2, SignedDataVerifier, Subtype } from "@apple/app-store-server-library";

export const DEFAULT_BUNDLE_ID = "nu.velio.app";
export const DEFAULT_GULDRAM_PRODUCT_ID = "nu.velio.app.guldram.weekly";
export const DEFAULT_PRICE_SEK = 49;
export const DEFAULT_SMALL_BUSINESS_RATE = 0.15;

// Fixed UUIDv5 namespace for mapping Firebase UIDs to StoreKit 2 appAccountToken UUIDs.
// Must match src/lib/velio/apple-iap.ts byte-for-byte.
const VELIO_APP_ACCOUNT_NAMESPACE = "7b9a4f10-3e5c-4b2a-9c6e-1f8d2a4b6c8e";

const APPLE_ROOT_CERT_B64 = [
  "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",
];

let cachedRootCerts = null;

export function loadAppleRootCerts() {
  if (cachedRootCerts) return cachedRootCerts;
  cachedRootCerts = APPLE_ROOT_CERT_B64.map((b64) => Buffer.from(b64, "base64"));
  return cachedRootCerts;
}

/**
 * Deterministic RFC 4122 UUIDv5 derived from a Firebase UID.
 * Used as StoreKit 2 appAccountToken so App Store Server Notifications v2 map back to users/{uid}.
 */
export function appAccountTokenForUid(uid) {
  const clean = String(uid || "").trim();
  if (!clean) return "";
  const nsHex = VELIO_APP_ACCOUNT_NAMESPACE.replace(/-/g, "");
  const nsBytes = Buffer.from(nsHex, "hex");
  const nameBytes = Buffer.from("velio:uid:" + clean, "utf8");
  const hash = createHash("sha1").update(nsBytes).update(nameBytes).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function getConfig(env = process.env) {
  const bundleId = String(env.APPLE_BUNDLE_ID || DEFAULT_BUNDLE_ID).trim();
  const productId = String(env.APPLE_IAP_GULDRAM_PRODUCT_ID || DEFAULT_GULDRAM_PRODUCT_ID).trim();
  const appAppleIdRaw = String(env.APPLE_APP_ID || "").trim();
  const appAppleId = /^\d+$/.test(appAppleIdRaw) ? Number(appAppleIdRaw) : undefined;
  const allowSandbox = String(env.APPLE_IAP_ALLOW_SANDBOX || "on").trim().toLowerCase() !== "off";
  const onlineChecks = String(env.APPLE_IAP_ONLINE_CHECKS || "off").trim().toLowerCase() === "on";
  return { bundleId, productId, appAppleId, allowSandbox, onlineChecks };
}

export function createAppleVerifiers(options = {}) {
  const cfg = { ...getConfig(), ...options };
  const certs = options.rootCerts || loadAppleRootCerts();
  const verifiers = [];
  if (cfg.appAppleId) {
    verifiers.push({
      env: Environment.PRODUCTION,
      verifier: new SignedDataVerifier(certs, cfg.onlineChecks, Environment.PRODUCTION, cfg.bundleId, cfg.appAppleId),
    });
  }
  if (cfg.allowSandbox) {
    verifiers.push({
      env: Environment.SANDBOX,
      verifier: new SignedDataVerifier(certs, cfg.onlineChecks, Environment.SANDBOX, cfg.bundleId, undefined),
    });
  }
  if (!verifiers.length) {
    const err = new Error("Apple IAP verifier is not configured (missing APPLE_APP_ID)");
    err.status = 503;
    throw err;
  }
  return { cfg, verifiers };
}

async function decodeWithFallback(verifiers, method, payload) {
  let lastErr = null;
  for (const entry of verifiers) {
    try {
      const decoded = await entry.verifier[method](payload);
      return { decoded, verifiedEnvironment: entry.env };
    } catch (err) {
      lastErr = err;
    }
  }
  const error = new Error("Ogiltig Apple-transaktion");
  error.status = 400;
  error.code = "invalid_apple_jws";
  error.cause = lastErr;
  throw error;
}

function toMs(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.round(value);
  if (value && typeof value.toMillis === "function") return value.toMillis();
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return null;
}

function priceFromTransaction(tx) {
  // Apple StoreKit 2 JWS `price` is in milliunits of currency (e.g. 49000 = 49.00 SEK).
  const currency = String(tx?.currency || "SEK").toUpperCase();
  let amountSek = DEFAULT_PRICE_SEK;
  let amountOre = DEFAULT_PRICE_SEK * 100;
  if (typeof tx?.price === "number" && Number.isFinite(tx.price) && tx.price > 0) {
    amountSek = Math.round((tx.price / 1000) * 100) / 100;
    amountOre = Math.round(tx.price / 10);
  }
  const estimatedAppleFeeOre = Math.round(amountOre * DEFAULT_SMALL_BUSINESS_RATE);
  const estimatedProceedsOre = Math.max(0, amountOre - estimatedAppleFeeOre);
  return {
    currency,
    amountSek,
    amountOre,
    estimatedProceedsOre,
    estimatedProceedsSek: Math.round((estimatedProceedsOre / 100) * 100) / 100,
  };
}

function validateTransactionClaims(tx, cfg) {
  if (!tx || typeof tx !== "object") {
    const err = new Error("Ogiltig transaktion");
    err.status = 400;
    throw err;
  }
  if (tx.bundleId && tx.bundleId !== cfg.bundleId) {
    const err = new Error("Transaktionen hör till en annan app");
    err.status = 400;
    err.code = "bundle_mismatch";
    throw err;
  }
  if (tx.productId !== cfg.productId) {
    const err = new Error("Okänd Guldram-produkt");
    err.status = 400;
    err.code = "product_mismatch";
    throw err;
  }
  if (!tx.transactionId || !tx.originalTransactionId) {
    const err = new Error("Transaktions-ID saknas");
    err.status = 400;
    throw err;
  }
}

async function syncEntitlementToFirestore(db, {
  uid,
  active,
  expiresAtMs,
  productId,
  originalTransactionId,
  transactionId,
  environment,
  source,
  appAccountToken,
}) {
  const expiresTs = expiresAtMs ? Timestamp.fromMillis(expiresAtMs) : null;
  const userPatch = {
    isGoldActive: Boolean(active),
    goldExpiresAt: expiresTs,
    goldUntil: active ? expiresTs : null,
    goldProductId: productId || DEFAULT_GULDRAM_PRODUCT_ID,
    goldOriginalTransactionId: String(originalTransactionId || ""),
    goldEnvironment: String(environment || "Production"),
    goldUpdatedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await db.collection("users").doc(uid).set(userPatch, { merge: true });

  // Also mirror goldUntil onto businesses/{uid} if the helper has a published/draft business doc,
  // because the client directory & profile cards read businesses/{uid}.goldUntil live.
  const bizRef = db.collection("businesses").doc(uid);
  const bizSnap = await bizRef.get();
  if (bizSnap.exists) {
    await bizRef.set({
      goldUntil: active ? expiresTs : null,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }

  if (originalTransactionId) {
    await db.collection("appleSubscriptions").doc(String(originalTransactionId)).set({
      uid,
      originalTransactionId: String(originalTransactionId),
      latestTransactionId: String(transactionId || ""),
      appAccountToken: appAccountToken || appAccountTokenForUid(uid),
      productId: productId || DEFAULT_GULDRAM_PRODUCT_ID,
      environment: String(environment || "Production"),
      isGoldActive: Boolean(active),
      expiresAt: expiresTs,
      lastSource: source || "verify",
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }
}

async function recordGuldramPurchase(db, {
  uid,
  tx,
  environment,
  status = "paid",
  source = "verify",
  notificationType = null,
}) {
  const txId = String(tx.transactionId);
  const ref = db.collection("guldramPurchases").doc(txId);
  const existing = await ref.get();
  const pricing = priceFromTransaction(tx);
  const paidMs = toMs(tx.purchaseDate) || Date.now();
  const expiresMs = toMs(tx.expiresDate);
  const revokedMs = toMs(tx.revocationDate);

  const base = {
    uid,
    status,
    platform: "ios",
    channel: "apple_iap",
    productId: tx.productId,
    transactionId: txId,
    originalTransactionId: String(tx.originalTransactionId),
    environment: String(environment || tx.environment || "Production"),
    currency: pricing.currency,
    amountSek: pricing.amountSek,
    amountOre: pricing.amountOre,
    grossOre: pricing.amountOre,
    estimatedProceedsOre: pricing.estimatedProceedsOre,
    estimatedProceedsSek: pricing.estimatedProceedsSek,
    paidAt: Timestamp.fromMillis(paidMs),
    expiresAt: expiresMs ? Timestamp.fromMillis(expiresMs) : null,
    revokedAt: revokedMs ? Timestamp.fromMillis(revokedMs) : null,
    transactionReason: tx.transactionReason || null,
    source,
    ...(notificationType ? { notificationType } : {}),
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (!existing.exists) {
    await ref.set({ ...base, createdAt: FieldValue.serverTimestamp() });
    return { created: true, purchaseId: txId };
  }

  // Idempotent update: preserve original createdAt; allow status transition (e.g. paid -> refunded/revoked).
  const prev = existing.data() || {};
  const nextStatus =
    prev.status === "refunded" || prev.status === "revoked"
      ? prev.status
      : status;
  await ref.set({ ...base, status: nextStatus }, { merge: true });
  return { created: false, purchaseId: txId };
}

/**
 * Called by the native iOS app after StoreKit 2 purchase or restore.
 * Verifies the JWS signedTransactionInfo, grants/updates entitlement, and records the purchase.
 */
export async function verifyApplePurchaseForUser(db, uid, body = {}, deps = {}) {
  const signedTransactionInfo = String(body?.signedTransactionInfo || body?.jwsRepresentation || "").trim();
  if (!signedTransactionInfo) {
    const err = new Error("signedTransactionInfo saknas");
    err.status = 400;
    throw err;
  }

  const { cfg, verifiers } = deps.verifiers
    ? { cfg: { ...getConfig(), ...(deps.cfg || {}) }, verifiers: deps.verifiers }
    : createAppleVerifiers(deps.cfg || {});

  const { decoded: tx, verifiedEnvironment } = await decodeWithFallback(
    verifiers,
    "verifyAndDecodeTransaction",
    signedTransactionInfo,
  );

  validateTransactionClaims(tx, cfg);

  const expectedToken = appAccountTokenForUid(uid).toLowerCase();
  const txToken = String(tx.appAccountToken || "").trim().toLowerCase();
  if (txToken && txToken !== expectedToken) {
    const err = new Error("Transaktionen hör till ett annat Velio-konto");
    err.status = 403;
    err.code = "account_token_mismatch";
    throw err;
  }

  // Also ensure another user hasn't already claimed this originalTransactionId.
  const subRef = db.collection("appleSubscriptions").doc(String(tx.originalTransactionId));
  const subSnap = await subRef.get();
  if (subSnap.exists && subSnap.data()?.uid && subSnap.data().uid !== uid) {
    const err = new Error("Prenumerationen är kopplad till ett annat Velio-konto");
    err.status = 409;
    err.code = "subscription_owned_by_other_user";
    throw err;
  }

  const now = typeof deps.now === "function" ? deps.now() : Date.now();
  const expiresAtMs = toMs(tx.expiresDate);
  const revokedMs = toMs(tx.revocationDate);
  const active = !revokedMs && Boolean(expiresAtMs && expiresAtMs > now);
  const envLabel = tx.environment || verifiedEnvironment;

  await recordGuldramPurchase(db, {
    uid,
    tx,
    environment: envLabel,
    status: revokedMs ? "refunded" : "paid",
    source: body?.restored ? "restore" : "verify",
  });

  await syncEntitlementToFirestore(db, {
    uid,
    active,
    expiresAtMs,
    productId: tx.productId,
    originalTransactionId: tx.originalTransactionId,
    transactionId: tx.transactionId,
    environment: envLabel,
    source: body?.restored ? "restore" : "verify",
    appAccountToken: expectedToken,
  });

  return {
    ok: true,
    isGoldActive: active,
    goldExpiresAt: expiresAtMs,
    goldUntil: active ? expiresAtMs : null,
    productId: tx.productId,
    transactionId: String(tx.transactionId),
    originalTransactionId: String(tx.originalTransactionId),
    environment: envLabel,
  };
}

async function resolveUidForTransaction(db, tx) {
  if (tx?.originalTransactionId) {
    const subSnap = await db.collection("appleSubscriptions").doc(String(tx.originalTransactionId)).get();
    if (subSnap.exists && subSnap.data()?.uid) return subSnap.data().uid;
  }
  if (tx?.appAccountToken) {
    const token = String(tx.appAccountToken).trim().toLowerCase();
    const byToken = await db.collection("appleSubscriptions").where("appAccountToken", "==", token).limit(1).get();
    if (!byToken.empty && byToken.docs[0].data()?.uid) return byToken.docs[0].data().uid;
  }
  if (tx?.originalTransactionId) {
    const byUser = await db.collection("users").where("goldOriginalTransactionId", "==", String(tx.originalTransactionId)).limit(1).get();
    if (!byUser.empty) return byUser.docs[0].id;
  }
  return null;
}

/**
 * App Store Server Notifications v2 webhook handler.
 * Handles SUBSCRIBED, DID_RENEW, EXPIRED, DID_FAIL_TO_RENEW, GRACE_PERIOD_EXPIRED, REFUND, REVOKE, TEST.
 */
export async function handleAppleServerNotification(db, body = {}, deps = {}) {
  const signedPayload = String(body?.signedPayload || "").trim();
  if (!signedPayload) {
    const err = new Error("signedPayload saknas");
    err.status = 400;
    throw err;
  }

  const { cfg, verifiers } = deps.verifiers
    ? { cfg: { ...getConfig(), ...(deps.cfg || {}) }, verifiers: deps.verifiers }
    : createAppleVerifiers(deps.cfg || {});

  const { decoded: notification, verifiedEnvironment } = await decodeWithFallback(
    verifiers,
    "verifyAndDecodeNotification",
    signedPayload,
  );

  const notificationUUID = String(notification?.notificationUUID || "").trim();
  const notificationType = String(notification?.notificationType || "").trim();
  const subtype = String(notification?.subtype || "").trim();

  if (notificationType === NotificationTypeV2.TEST) {
    return { ok: true, handled: "TEST", notificationUUID };
  }

  // Idempotency guard on notificationUUID
  if (notificationUUID) {
    const eventRef = db.collection("appleIapEvents").doc(notificationUUID);
    const eventSnap = await eventRef.get();
    if (eventSnap.exists) {
      return { ok: true, duplicate: true, notificationUUID, notificationType };
    }
    await eventRef.set({
      notificationUUID,
      notificationType,
      subtype: subtype || null,
      environment: notification?.data?.environment || verifiedEnvironment,
      receivedAt: FieldValue.serverTimestamp(),
    });
  }

  const signedTx = notification?.data?.signedTransactionInfo;
  if (!signedTx) {
    return { ok: true, ignored: true, reason: "no_signed_transaction", notificationType, notificationUUID };
  }

  const { decoded: tx } = await decodeWithFallback(verifiers, "verifyAndDecodeTransaction", signedTx);
  validateTransactionClaims(tx, cfg);

  let renewal = null;
  if (notification?.data?.signedRenewalInfo) {
    try {
      const r = await decodeWithFallback(verifiers, "verifyAndDecodeRenewalInfo", notification.data.signedRenewalInfo);
      renewal = r.decoded;
    } catch {
      renewal = null;
    }
  }

  const uid = await resolveUidForTransaction(db, tx);
  if (!uid) {
    return {
      ok: true,
      unmatchedUser: true,
      notificationType,
      notificationUUID,
      originalTransactionId: String(tx.originalTransactionId),
    };
  }

  const now = typeof deps.now === "function" ? deps.now() : Date.now();
  const expiresAtMs = toMs(tx.expiresDate);
  const graceExpiresMs = toMs(renewal?.gracePeriodExpiresDate);
  const envLabel = tx.environment || notification?.data?.environment || verifiedEnvironment;

  let active = Boolean(expiresAtMs && expiresAtMs > now);
  let effectiveExpiresMs = expiresAtMs;
  let purchaseStatus = null;

  switch (notificationType) {
    case NotificationTypeV2.SUBSCRIBED:
    case NotificationTypeV2.DID_RENEW:
    case NotificationTypeV2.OFFER_REDEEMED:
    case NotificationTypeV2.RENEWAL_EXTENDED:
    case NotificationTypeV2.RENEWAL_EXTENSION:
      active = Boolean(expiresAtMs && expiresAtMs > now);
      purchaseStatus = "paid";
      break;

    case NotificationTypeV2.DID_FAIL_TO_RENEW:
      if (subtype === Subtype.GRACE_PERIOD && graceExpiresMs && graceExpiresMs > now) {
        active = true;
        effectiveExpiresMs = Math.max(expiresAtMs || 0, graceExpiresMs);
      } else {
        active = Boolean(expiresAtMs && expiresAtMs > now);
      }
      break;

    case NotificationTypeV2.EXPIRED:
    case NotificationTypeV2.GRACE_PERIOD_EXPIRED:
      active = false;
      break;

    case NotificationTypeV2.REFUND:
      active = false;
      effectiveExpiresMs = null;
      purchaseStatus = "refunded";
      break;

    case NotificationTypeV2.REVOKE:
      active = false;
      effectiveExpiresMs = null;
      purchaseStatus = "revoked";
      break;

    default:
      // Informational notifications (e.g. DID_CHANGE_RENEWAL_STATUS): keep entitlement synced with expiry.
      break;
  }

  if (purchaseStatus) {
    await recordGuldramPurchase(db, {
      uid,
      tx,
      environment: envLabel,
      status: purchaseStatus,
      source: "notification",
      notificationType,
    });
  }

  await syncEntitlementToFirestore(db, {
    uid,
    active,
    expiresAtMs: effectiveExpiresMs,
    productId: tx.productId,
    originalTransactionId: tx.originalTransactionId,
    transactionId: tx.transactionId,
    environment: envLabel,
    source: `notification:${notificationType}`,
    appAccountToken: tx.appAccountToken || appAccountTokenForUid(uid),
  });

  return {
    ok: true,
    uid,
    notificationUUID,
    notificationType,
    subtype: subtype || null,
    isGoldActive: active,
    goldExpiresAt: effectiveExpiresMs,
    environment: envLabel,
  };
}

export async function getGoldStatusForUser(db, uid, now = Date.now()) {
  const snap = await db.collection("users").doc(uid).get();
  const data = snap.exists ? snap.data() || {} : {};
  const expiresAt = toMs(data.goldExpiresAt) || toMs(data.goldUntil);
  const active = Boolean(data.isGoldActive && expiresAt && expiresAt > now);
  return {
    isGoldActive: active,
    goldExpiresAt: expiresAt,
    goldUntil: active ? expiresAt : null,
    productId: data.goldProductId || DEFAULT_GULDRAM_PRODUCT_ID,
    environment: data.goldEnvironment || null,
  };
}
