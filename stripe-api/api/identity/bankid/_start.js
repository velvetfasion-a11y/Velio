import { applyCors } from "../../../lib/cors.js";
import { userFromRequest, adminDb } from "../../../lib/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import { piiConfigured } from "../../../lib/personal-number.js";
import { clientIp, clientOrderFields, ticConfigured, ticEnvironment, ticStart } from "../../../lib/tic.js";
import { loginSessionKey, newLoginSessionId, wantsLogin } from "../../../lib/bankid-login.js";

// Two modes, both through TIC Identity's BankID REST API (not OIDC):
// - verify (Authorization: Bearer <Firebase ID token>): BankID-verify the signed-in account.
// - login (no bearer, or body.mode === "login"): standalone "Fortsätt med BankID".
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const login = wantsLogin(req);
    const user = login ? null : await userFromRequest(req);
    if (!ticConfigured()) {
      return res.status(200).json({ configured: false, reason: "tic", message: "BankID aktiveras när TIC Identity-nyckeln är inlagd." });
    }
    if (ticEnvironment() === "unconfigured") {
      return res.status(200).json({ configured: false, reason: "tic_env", message: "BankID aktiveras när TIC_ENV är satt till test eller production." });
    }
    if (!piiConfigured()) {
      return res.status(200).json({ configured: false, reason: "pii_secret", message: "BankID aktiveras när krypteringsnyckeln är inlagd." });
    }
    const started = await ticStart({
      endUserIp: clientIp(req),
      userAgent: req.headers["user-agent"] || "",
    });
    const now = Date.now();
    const order = {
      autoStartToken: started.autoStartToken || "",
      qrStartToken: started.qrStartToken || "",
      qrStartSecret: started.qrStartSecret || "",
      orderStartedAt: now,
      hintCode: "outstandingTransaction",
      hint: "Starta BankID-appen.",
    };
    const expiresAt = started.sessionExpiresAt ? Date.parse(started.sessionExpiresAt) : now + 5 * 60 * 1000;
    const record = {
      provider: "tic",
      ticSessionId: started.sessionId,
      ...order,
      expiresAt: Number.isFinite(expiresAt) ? expiresAt : now + 5 * 60 * 1000,
      createdAt: FieldValue.serverTimestamp(),
    };
    let sessionId = "";
    if (login) {
      sessionId = newLoginSessionId();
      await adminDb().collection("identitySessions").doc(loginSessionKey(sessionId)).set({ mode: "login", ...record });
    } else {
      await adminDb().collection("identitySessions").doc(user.uid).set({ mode: "verify", uid: user.uid, ...record });
      await adminDb().collection("users").doc(user.uid).set({ idStatus: "pending", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return res.status(200).json({
      configured: true,
      provider: "tic",
      mode: login ? "login" : "verify",
      environment: ticEnvironment(),
      ...(login ? { sessionId } : {}),
      ...(await clientOrderFields(order, now)),
    });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ error: error.message || "BankID kunde inte startas" });
  }
}
