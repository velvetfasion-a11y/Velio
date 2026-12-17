import { applyCors } from "../../../lib/cors.js";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb, userFromRequest } from "../../../lib/firebase.js";
import { loginSessionKey, readLoginSessionId, signInWithBankIdClaims, wantsLogin } from "../../../lib/bankid-login.js";
import { saveVerifiedIdentity } from "../../../lib/identity-store.js";
import { clientOrderFields, clientStatusBody, iduraConfigured, pollHeadless } from "../../../lib/idura.js";
import { bankidEnabled } from "../../../lib/idura-env.js";
import { clientError } from "../../../lib/api-errors.js";

function wantsCancel(req) {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  return body.cancel === true || body.cancel === "1";
}

function sessionReqId(data) {
  if (!data || (data.provider && data.provider !== "idura")) return "";
  return String(data.reqId || "");
}

async function finishFailure(ref, res, extra, message) {
  await ref.delete().catch(() => undefined);
  return res.status(200).json(clientStatusBody(extra, { kind: "failed", message }));
}

/**
 * Poll Idura. The animated QR string comes back on each pending response.
 * Idura has no documented cancel call; dropping the session is what stops us
 * from accepting a later token. The BankID app order expires on its own.
 */
async function pollOrder(ref, data) {
  let polled;
  try {
    polled = await pollHeadless(sessionReqId(data));
  } catch (error) {
    if (error.code === "bankid_high_risk") {
      await ref.delete().catch(() => undefined);
      return { kind: "failed", message: error.message };
    }
    throw error;
  }
  if (polled.status === "expired") return { kind: "expired", message: polled.message };
  if (polled.status === "failed") return { kind: "failed", message: polled.message };
  if (polled.status === "complete") return { kind: "complete", claims: polled.claims };
  const order = {
    autoStartToken: polled.autoStartToken || data.autoStartToken || "",
    qrData: polled.qrData || "",
    hintCode: polled.hintCode || data.hintCode || "",
    hint: polled.message || "",
  };
  await ref.set(
    {
      autoStartToken: order.autoStartToken,
      hintCode: order.hintCode,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return { kind: "pending", fields: await clientOrderFields(order) };
}

async function collectLogin(req, res) {
  if (!bankidEnabled() || !iduraConfigured()) {
    return res.status(200).json({ configured: false, provider: "idura", status: "unavailable", message: "BankID kommer snart" });
  }
  const sessionId = readLoginSessionId(req);
  if (!sessionId) return res.status(400).json({ error: "BankID-sessionen saknas. Starta igen." });
  const ref = adminDb().collection("identitySessions").doc(loginSessionKey(sessionId));
  const session = await ref.get();
  const data = session.data()?.mode === "login" ? session.data() : null;
  if (!sessionReqId(data) || Number(data.expiresAt || 0) < Date.now()) {
    await ref.delete().catch(() => undefined);
    return res.status(200).json(clientStatusBody({ mode: "login" }, { kind: "expired" }));
  }
  if (wantsCancel(req)) return finishFailure(ref, res, { mode: "login" }, "BankID avbröts.");
  const result = await pollOrder(ref, data);
  if (result.kind === "expired") {
    await ref.delete().catch(() => undefined);
    return res.status(200).json(clientStatusBody({ mode: "login" }, result));
  }
  if (result.kind === "failed") return finishFailure(ref, res, { mode: "login" }, result.message);
  if (result.kind === "complete") {
    const won = await adminDb().runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists ? snap.data() : null;
      if (!current || current.mode !== "login" || current.consumed || !sessionReqId(current)) return false;
      tx.set(ref, { consumed: true }, { merge: true });
      return true;
    });
    if (!won) {
      return res.status(200).json(clientStatusBody({ mode: "login" }, { kind: "expired" }));
    }
    const signedIn = await signInWithBankIdClaims(result.claims);
    await ref.delete().catch(() => undefined);
    return res.status(200).json(
      clientStatusBody(
        { mode: "login" },
        { kind: "verified", name: signedIn.name, ageBand: signedIn.ageBand, created: signedIn.created, customToken: signedIn.customToken },
      ),
    );
  }
  return res.status(200).json(clientStatusBody({ mode: "login" }, result));
}

async function markCanceled(uid) {
  const current = await adminDb().collection("users").doc(uid).get();
  if (current.data()?.idVerified !== true) {
    await current.ref.set({ idVerified: false, idStatus: "canceled", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
}

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    if (wantsLogin(req)) return await collectLogin(req, res);
    const user = await userFromRequest(req);
    if (!bankidEnabled() || !iduraConfigured()) {
      return res.status(200).json({ configured: false, provider: "idura", status: "unavailable", message: "BankID kommer snart" });
    }
    const ref = adminDb().collection("identitySessions").doc(user.uid);
    const session = await ref.get();
    const data = session.data()?.mode === "verify" || sessionReqId(session.data()) ? session.data() : null;
    if (!sessionReqId(data) || Number(data.expiresAt || 0) < Date.now()) {
      return res.status(200).json(clientStatusBody({}, { kind: "expired" }));
    }
    if (wantsCancel(req)) {
      await markCanceled(user.uid);
      return finishFailure(ref, res, {}, "BankID avbröts.");
    }
    const result = await pollOrder(ref, data);
    if (result.kind === "expired") {
      await ref.delete().catch(() => undefined);
      return res.status(200).json(clientStatusBody({}, result));
    }
    if (result.kind === "failed") {
      await markCanceled(user.uid);
      return finishFailure(ref, res, {}, result.message);
    }
    if (result.kind === "complete") {
      const { name, ageBand } = await saveVerifiedIdentity(user.uid, result.claims);
      await ref.delete().catch(() => undefined);
      return res.status(200).json(clientStatusBody({}, { kind: "verified", name, ageBand }));
    }
    return res.status(200).json(clientStatusBody({}, result));
  } catch (error) {
    const status = error.status || 500;
    if (error.code === "pii_not_configured" || error.code === "idura_not_configured") {
      return res.status(200).json({ configured: false, provider: "idura", status: "unavailable", message: "BankID aktiveras när nycklarna är inlagda." });
    }
    return res.status(status).json({ error: clientError(error, "BankID kunde inte kontrolleras", { where: "identity/bankid/_collect" }).message });
  }
}
