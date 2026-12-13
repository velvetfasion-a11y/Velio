import { applyCors } from "../../../lib/cors.js";
import { adminDb, userFromRequest } from "../../../lib/firebase.js";
import { completeStripeIdentity, stripeIdentityNotReadyBody } from "../../../lib/stripe-identity.js";
import { stripeClient, stripeIsLive } from "../../../lib/stripe.js";

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const user = await userFromRequest(req);
    let stripe;
    try {
      stripe = stripeClient();
    } catch {
      return res.status(200).json(stripeIdentityNotReadyBody());
    }
    const result = await completeStripeIdentity(stripe, adminDb(), user.uid, { live: stripeIsLive(), ref: String(req.body?.ref || "") });
    return res.status(200).json(result);
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ error: error.message || "ID-kontrollen kunde inte kontrolleras" });
  }
}
