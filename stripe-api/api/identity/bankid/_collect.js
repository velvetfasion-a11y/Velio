import { applyCors } from "../../../lib/cors.js";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb, userFromRequest } from "../../../lib/firebase.js";
import { hintText, iduraConfigured, pollHeadless, qrImage, saveVerifiedIdentity } from "../../../lib/idura.js";
import { loginSessionKey, readLoginSessionId, signInWithBankIdClaims, wantsLogin } from "../../../lib/bankid-login.js";

/** Standalone BankID login poll: { sessionId } in, customToken out once BankID completes. */
async function collectLogin(req, res) {
  if (!iduraConfigured()) {
    return res.status(200).json({ configured: false, status: "unavailable", message: "BankID kommer snart" });
  }
  const sessionId = readLoginSessionId(req);
  if (!sessionId) return res.status(400).json({ error: "BankID-sessionen saknas. Starta igen." });
  const session = await adminDb().collection("identitySessions").doc(loginSessionKey(sessionId)).get();
  const reqId = session.data()?.mode === "login" ? session.data()?.reqId : "";
  if (!reqId || Number(session.data()?.expiresAt || 0) < Date.now()) {
    await session.ref.delete().catch(() => undefined);
    return res.status(200).json({ configured: true, mode: "login", status: "expired", message: "BankID-sessionen har gått ut. Starta igen." });
  }
  const polled = await pollHeadless(reqId);
  if (polled.status === "complete") {
    const db = adminDb();
    const ref = db.collection("identitySessions").doc(loginSessionKey(sessionId));
    // One poll mints the token. A second overlapping poll sees consumed and stops.
    const won = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists ? snap.data() : null;
      if (!data || data.mode !== "login" || data.consumed || !data.reqId) return false;
      tx.set(ref, { consumed: true }, { merge: true });
      return true;
    });
    if (!won) {
      return res.status(200).json({ configured: true, mode: "login", status: "expired", message: "BankID-sessionen har gått ut. Starta igen." });
    }
    const signedIn = await signInWithBankIdClaims(polled.claims);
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
  if (polled.status === "failed") {
    await session.ref.delete().catch(() => undefined);
    return res.status(200).json({ configured: true, mode: "login", status: "failed", message: polled.message || "BankID avbröts." });
  }
  return res.status(200).json({ configured: true, mode: "login", status: "pending", qrImage: await qrImage(polled.qrData), hint: hintText(polled.hintCode) });
}

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    if (wantsLogin(req)) return await collectLogin(req, res);
    const user = await userFromRequest(req);
    if (!iduraConfigured()) {
      return res.status(200).json({ configured: false, status: "unavailable", message: "BankID kommer snart" });
    }
    const session = await adminDb().collection("identitySessions").doc(user.uid).get();
    const reqId = session.data()?.reqId;
    if (!reqId || Number(session.data()?.expiresAt || 0) < Date.now()) {
      return res.status(200).json({ configured: true, status: "expired", message: "BankID-sessionen har gått ut. Starta igen." });
    }
    const polled = await pollHeadless(reqId);
    if (polled.status === "complete") {
      const { name, ageBand } = await saveVerifiedIdentity(user.uid, polled.claims);
      await session.ref.delete().catch(() => undefined);
      return res.status(200).json({ configured: true, status: "verified", name, ageBand });
    }
    if (polled.status === "failed") {
      const current = await adminDb().collection("users").doc(user.uid).get();
      if (current.data()?.idVerified !== true) {
        await current.ref.set({ idVerified: false, idStatus: "canceled", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
      await session.ref.delete().catch(() => undefined);
      return res.status(200).json({ configured: true, status: "failed", message: polled.message || "BankID avbröts." });
    }
    return res.status(200).json({
      configured: true,
      status: "pending",
      qrImage: await qrImage(polled.qrData),
      hint: hintText(polled.hintCode),
    });
  } catch (error) {
    const status = error.status || 500;
    if (error.code === "pii_not_configured") {
      return res.status(200).json({ configured: false, status: "unavailable", message: "BankID aktiveras när nycklarna är inlagda." });
    }
    return res.status(status).json({ error: error.message || "BankID kunde inte kontrolleras" });
  }
}
