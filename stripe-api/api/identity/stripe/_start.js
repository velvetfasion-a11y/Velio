import { applyCors } from "../../../lib/cors.js";
import { adminDb, userFromRequest } from "../../../lib/firebase.js";
import { beginStripeIdentity, stripeIdentityNotReadyBody, stripeIdentityUnavailableError } from "../../../lib/stripe-identity.js";
import { prepareReferral } from "../../../lib/referral.js";
import { stripeClient, stripeIsLive } from "../../../lib/stripe.js";

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const user = await userFromRequest(req);
    const ref = String(req.body?.ref || "");
    if (ref) await prepareReferral(adminDb(), user.uid, ref);
    let stripe;
    try {
      stripe = stripeClient();
    } catch {
      return res.status(200).json(stripeIdentityNotReadyBody());
    }
    const started = await beginStripeIdentity(stripe, adminDb(), user.uid, { live: stripeIsLive() });
    return res.status(200).json(started);
  } catch (error) {
    const unavailable = stripeIdentityUnavailableError(error);
    if (unavailable) return res.status(unavailable.status).json({ error: unavailable.message, code: unavailable.code });
    const status = error.status || 500;
    return res.status(status).json({ error: error.message || "ID-kontrollen kunde inte startas" });
  }
}
