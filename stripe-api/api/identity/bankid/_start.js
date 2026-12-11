import { applyCors } from "../../../lib/cors.js";
import { userFromRequest, adminDb } from "../../../lib/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import { piiConfigured } from "../../../lib/personal-number.js";
import { bankidAuth, bankidReadiness, clientIp, clientOrderFields } from "../../../lib/bankid-rp.js";
import { loginSessionKey, newLoginSessionId, wantsLogin } from "../../../lib/bankid-login.js";

const notReadyMessage = {
  bankid: "BankID aktiveras när BANKID_ENV är satt till test eller production.",
  bankid_cert: "BankID aktiveras när certifikatet från banken är inlagt.",
  pii_secret: "BankID aktiveras när krypteringsnyckeln är inlagd.",
};

// Two modes, both through BankID RP API v6.0 (mutual TLS, not a broker):
// - verify (Authorization: Bearer <Firebase ID token>): BankID-verify the signed-in account.
// - login (no bearer, or body.mode === "login"): standalone "Fortsätt med BankID".
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const login = wantsLogin(req);
    const user = login ? null : await userFromRequest(req);
    const bankid = bankidReadiness();
    if (!bankid.ready) {
      return res.status(200).json({ configured: false, reason: bankid.missing, message: notReadyMessage[bankid.missing] });
    }
    if (!piiConfigured()) {
      return res.status(200).json({ configured: false, reason: "pii_secret", message: notReadyMessage.pii_secret });
    }
    const started = await bankidAuth({
      endUserIp: clientIp(req),
      userAgent: req.headers["user-agent"] || "",
    });
    const now = Date.now();
    const order = {
      autoStartToken: started.autoStartToken,
      qrStartToken: started.qrStartToken,
      qrStartSecret: started.qrStartSecret,
      orderStartedAt: now,
      hintCode: "outstandingTransaction",
      hint: "Starta BankID-appen.",
    };
    const record = {
      provider: "bankid-direct",
      orderRef: started.orderRef,
      ...order,
      expiresAt: now + 5 * 60 * 1000,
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
      provider: "bankid-direct",
      mode: login ? "login" : "verify",
      environment: bankid.environment,
      ...(login ? { sessionId } : {}),
      ...(await clientOrderFields(order, now)),
    });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ error: error.message || "BankID kunde inte startas" });
  }
}
