import { applyCors } from "../../../lib/cors.js";
import { userFromRequest, adminDb } from "../../../lib/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import { piiConfigured } from "../../../lib/personal-number.js";
import { clientIp, clientOrderFields, iduraReadiness, startHeadless } from "../../../lib/idura.js";
import { bankidEnabled } from "../../../lib/idura-env.js";
import { loginSessionKey, newLoginSessionId, wantsLogin } from "../../../lib/bankid-login.js";
import { clientError } from "../../../lib/api-errors.js";

const notReadyMessage = {
  idura: "BankID är inte aktiverat ännu. Verifiera med ID-handling i stället.",
  pii_secret: "BankID aktiveras när krypteringsnyckeln är inlagd.",
};

function requestedDevice(req) {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const value = String(body.device || "").trim().toLowerCase();
  if (value === "same" || value === "same-device") return "same";
  if (value === "qr" || value === "another-device") return "qr";
  return "";
}

// Two modes, both through Idura Verify headless Swedish BankID:
// - verify (Authorization: Bearer <Firebase ID token>): BankID-verify the signed-in account.
// - login (no bearer, or body.mode === "login"): standalone "Fortsätt med BankID".
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const login = wantsLogin(req);
    const user = login ? null : await userFromRequest(req);
    const idura = bankidEnabled() ? iduraReadiness() : { ready: false, missing: "idura" };
    if (!idura.ready) {
      return res.status(200).json({ configured: false, provider: "idura", reason: idura.missing, message: notReadyMessage[idura.missing] });
    }
    if (!piiConfigured()) {
      return res.status(200).json({ configured: false, provider: "idura", reason: "pii_secret", message: notReadyMessage.pii_secret });
    }
    const started = await startHeadless(clientIp(req), { device: requestedDevice(req) });
    const now = Date.now();
    const order = {
      autoStartToken: started.autoStartToken,
      qrData: started.qrData,
      hintCode: started.hintCode,
    };
    const record = {
      provider: "idura",
      reqId: started.reqId,
      autoStartToken: started.autoStartToken,
      hintCode: started.hintCode,
      expiresAt: now + started.expiresIn * 1000,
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
      provider: "idura",
      mode: login ? "login" : "verify",
      environment: idura.environment,
      ...(login ? { sessionId } : {}),
      ...(await clientOrderFields(order)),
    });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ error: clientError(error, "BankID kunde inte startas", { where: "identity/bankid/_start" }).message });
  }
}
