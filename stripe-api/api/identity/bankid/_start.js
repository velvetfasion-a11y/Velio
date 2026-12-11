import { applyCors } from "../../../lib/cors.js";
import { userFromRequest, adminDb } from "../../../lib/firebase.js";
import { FieldValue } from "firebase-admin/firestore";
import { piiConfigured } from "../../../lib/personal-number.js";
import { iduraEnvironment } from "../../../lib/idura-env.js";
import { bankIdLaunchUrl, clientIp, iduraConfigured, qrImage, startHeadless, hintText } from "../../../lib/idura.js";
import { loginSessionKey, newLoginSessionId, wantsLogin } from "../../../lib/bankid-login.js";

// Two modes:
// - verify (Authorization: Bearer <Firebase ID token>): BankID-verify the signed-in account.
// - login (no bearer, or body.mode === "login"): standalone "Fortsätt med BankID"; returns a sessionId to poll with.
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const login = wantsLogin(req);
    const user = login ? null : await userFromRequest(req);
    if (!iduraConfigured()) {
      return res.status(200).json({ configured: false, reason: "idura", message: "BankID aktiveras när Idura-nycklarna är inlagda." });
    }
    // Fail closed before the person signs in BankID: a verified result could not be stored safely.
    if (!piiConfigured()) {
      return res.status(200).json({ configured: false, reason: "pii_secret", message: "BankID aktiveras när krypteringsnyckeln är inlagd." });
    }
    const started = await startHeadless(clientIp(req));
    const expiresAt = Date.now() + started.expiresIn * 1000;
    let sessionId = "";
    if (login) {
      sessionId = newLoginSessionId();
      await adminDb()
        .collection("identitySessions")
        .doc(loginSessionKey(sessionId))
        .set({ mode: "login", reqId: started.reqId, expiresAt, createdAt: FieldValue.serverTimestamp() });
    } else {
      await adminDb()
        .collection("identitySessions")
        .doc(user.uid)
        .set({ uid: user.uid, reqId: started.reqId, expiresAt, createdAt: FieldValue.serverTimestamp() });
      await adminDb().collection("users").doc(user.uid).set({ idStatus: "pending", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return res.status(200).json({
      configured: true,
      mode: login ? "login" : "verify",
      environment: iduraEnvironment(),
      ...(login ? { sessionId } : {}),
      autoStartToken: started.autoStartToken || "",
      autoStartUrl: started.autoStartToken ? bankIdLaunchUrl(started.autoStartToken) : "",
      qrImage: await qrImage(started.qrData),
      hint: hintText(started.hintCode),
    });
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ error: error.message || "BankID kunde inte startas" });
  }
}
