import { applyCors } from "../../../lib/cors.js";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb, userFromRequest } from "../../../lib/firebase.js";
import { loginSessionKey, readLoginSessionId, signInWithBankIdClaims, wantsLogin } from "../../../lib/bankid-login.js";
import { saveVerifiedIdentity } from "../../../lib/identity-store.js";
import { bankidCancel, bankidCollect, bankidConfigured, clientOrderFields, describeCollect, nextOrderClock } from "../../../lib/bankid-rp.js";

function wantsCancel(req) {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  return body.cancel === true || body.cancel === "1";
}

function orderRefOf(data) {
  return String(data?.orderRef || "");
}

async function finishFailure(ref, res, extra, message) {
  await ref.delete().catch(() => undefined);
  return res.status(200).json({ configured: true, status: "failed", message: message || "BankID avbröts.", ...extra });
}

/** Poll BankID, keep the QR clock from /auth, and return a browser-safe pending payload. */
async function pollOrder(ref, data) {
  const polled = await bankidCollect(orderRefOf(data));
  let described;
  try {
    described = describeCollect(polled.status, polled.data);
  } catch (error) {
    if (error.code === "bankid_high_risk") {
      await bankidCancel(orderRefOf(data)).catch(() => undefined);
      await ref.delete().catch(() => undefined);
      return { kind: "failed", message: error.message };
    }
    throw error;
  }
  if (described.status === "expired") return { kind: "expired", message: described.message };
  if (described.status === "failed") return { kind: "failed", message: described.message };
  if (described.status === "complete") return { kind: "complete", claims: described.claims };
  const order = nextOrderClock(data, described);
  await ref.set({ ...order, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { kind: "pending", fields: await clientOrderFields(order) };
}

async function collectLogin(req, res) {
  if (!bankidConfigured()) {
    return res.status(200).json({ configured: false, status: "unavailable", message: "BankID kommer snart" });
  }
  const sessionId = readLoginSessionId(req);
  if (!sessionId) return res.status(400).json({ error: "BankID-sessionen saknas. Starta igen." });
  const ref = adminDb().collection("identitySessions").doc(loginSessionKey(sessionId));
  const session = await ref.get();
  const data = session.data()?.mode === "login" ? session.data() : null;
  if (!orderRefOf(data) || Number(data.expiresAt || 0) < Date.now()) {
    await ref.delete().catch(() => undefined);
    return res.status(200).json({ configured: true, mode: "login", status: "expired", message: "BankID-sessionen har gått ut. Starta igen." });
  }
  if (wantsCancel(req)) {
    await bankidCancel(orderRefOf(data)).catch(() => undefined);
    return finishFailure(ref, res, { mode: "login" }, "BankID avbröts.");
  }
  const result = await pollOrder(ref, data);
  if (result.kind === "expired") {
    await ref.delete().catch(() => undefined);
    return res.status(200).json({ configured: true, mode: "login", status: "expired", message: result.message });
  }
  if (result.kind === "failed") return finishFailure(ref, res, { mode: "login" }, result.message);
  if (result.kind === "complete") {
    const won = await adminDb().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists ? snap.data() : null;
      if (!current || current.mode !== "login" || current.consumed || !orderRefOf(current)) return false;
      tx.set(ref, { consumed: true }, { merge: true });
      return true;
    });
    if (!won) {
      return res.status(200).json({ configured: true, mode: "login", status: "expired", message: "BankID-sessionen har gått ut. Starta igen." });
    }
    const signedIn = await signInWithBankIdClaims(result.claims);
    await ref.delete().catch(() => undefined);
    return res.status(200).json({
      configured: true,
      mode: "login",
      status: "verified",
      name: signedIn.name,
      ageBand: signedIn.ageBand,
      created: signedIn.created,
      customToken: signedIn.customToken,
    });
  }
  return res.status(200).json({ configured: true, mode: "login", status: "pending", ...result.fields });
}

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    if (wantsLogin(req)) return await collectLogin(req, res);
    const user = await userFromRequest(req);
    if (!bankidConfigured()) {
      return res.status(200).json({ configured: false, status: "unavailable", message: "BankID kommer snart" });
    }
    const ref = adminDb().collection("identitySessions").doc(user.uid);
    const session = await ref.get();
    const data = session.data()?.mode === "verify" || orderRefOf(session.data()) ? session.data() : null;
    if (!orderRefOf(data) || Number(data.expiresAt || 0) < Date.now()) {
      return res.status(200).json({ configured: true, status: "expired", message: "BankID-sessionen har gått ut. Starta igen." });
    }
    if (wantsCancel(req)) {
      await bankidCancel(orderRefOf(data)).catch(() => undefined);
      return finishFailure(ref, res, {}, "BankID avbröts.");
    }
    const result = await pollOrder(ref, data);
    if (result.kind === "expired") {
      await ref.delete().catch(() => undefined);
      return res.status(200).json({ configured: true, status: "expired", message: result.message });
    }
    if (result.kind === "failed") {
      const current = await adminDb().collection("users").doc(user.uid).get();
      if (current.data()?.idVerified !== true) {
        await current.ref.set({ idVerified: false, idStatus: "canceled", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
      return finishFailure(ref, res, {}, result.message);
    }
    if (result.kind === "complete") {
      const { name, ageBand } = await saveVerifiedIdentity(user.uid, result.claims);
      await ref.delete().catch(() => undefined);
      return res.status(200).json({ configured: true, status: "verified", name, ageBand });
    }
    return res.status(200).json({ configured: true, status: "pending", ...result.fields });
  } catch (error) {
    const status = error.status || 500;
    if (error.code === "pii_not_configured" || error.code === "bankid_not_configured") {
      return res.status(200).json({ configured: false, status: "unavailable", message: "BankID aktiveras när nycklarna är inlagda." });
    }
    return res.status(status).json({ error: error.message || "BankID kunde inte kontrolleras" });
  }
}
