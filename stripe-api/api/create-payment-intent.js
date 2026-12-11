import { applyCors } from "../lib/cors.js";
import { preparePaymentIntent } from "../lib/checkout.js";
import { adminDb, userFromRequest } from "../lib/firebase.js";
import { stripeClient } from "../lib/stripe.js";

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const user = await userFromRequest(req);
    const db = adminDb();
    const account = await db.collection("users").doc(user.uid).get();
    if (account.exists && (account.data().status === "suspended" || account.data().status === "blocked")) {
      return res.status(403).json({ error: "Kontot är pausat" });
    }
    const result = await preparePaymentIntent({
      db,
      stripe: stripeClient(),
      uid: user.uid,
      offerId: String(req.body?.offerId || ""),
    });
    return res.status(200).json(result);
  } catch (error) {
    const status = error.status || 500;
    const body = { error: error.message || "Betalningen kunde inte startas" };
    if (error.code && typeof error.code === "string" && status < 500) body.code = error.code;
    if (error.reason) body.reason = error.reason;
    return res.status(status).json(body);
  }
}
