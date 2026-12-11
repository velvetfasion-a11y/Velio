import { applyCors } from "../../lib/cors.js";
import { adminDb, userFromRequest } from "../../lib/firebase.js";
import { ensureConnectAccount } from "../../lib/connect-account.js";
import { stripeClient, stripeV2 } from "../../lib/stripe.js";

export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const user = await userFromRequest(req);
    const stripe = stripeClient();
    // Replaces a stored account that does not exist in the active mode (test acct_ under live keys).
    const { accountId } = await ensureConnectAccount({ db: adminDb(), stripe, stripeV2, user });
    const session = await stripe.accountSessions.create({
      account: accountId,
      components: {
        account_onboarding: { enabled: true },
      },
    });
    return res.status(200).json({ clientSecret: session.client_secret, livemode: session.livemode === true });
  } catch (error) {
    const status = error.status || (error.statusCode >= 400 && error.statusCode < 500 ? 400 : 500);
    return res.status(status).json({ error: error.message || "Onboarding kunde inte öppnas" });
  }
}
