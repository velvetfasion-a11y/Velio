import { applyCors } from "../../../lib/cors.js";
import { adminDb, userFromRequest } from "../../../lib/firebase.js";
import { completeStripeIdentity, stripeIdentityNotReadyBody } from "../../../lib/stripe-identity.js";
import { stripeClient, stripeIsLive } from "../../../lib/stripe.js";
import { clientError } from "../../../lib/api-errors.js";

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
    const result = await completeStripeIdentity(stripe, adminDb(), user.uid, { live: stripeIsLive() });
    return res.status(200).json(result);
  } catch (error) {
    const status = error.status || 500;
    return res.status(status).json({ error: clientError(error, "ID-kontrollen kunde inte kontrolleras", { where: "identity/stripe/_complete" }).message });
  }
}
