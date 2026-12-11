import { applyCors } from "../../lib/cors.js";
import { adminDb, userFromRequest } from "../../lib/firebase.js";
import { ensureConnectAccount, onboardingLink, refreshConnectStatus } from "../../lib/connect-account.js";
import { stripeClient, stripeIsLive, stripeV2 } from "../../lib/stripe.js";

/**
 * POST /api/connect/account
 *   {}                  -> make sure the worker has a Connect account in the active Stripe mode
 *                          (a stale test-mode account is replaced) and return its live status.
 *   { action: "status" } -> pull the status from Stripe and sync it to Firestore.
 *   { action: "link" }   -> hosted onboarding URL (works without a publishable key) back to velio.nu.
 * (One function file: the Vercel Hobby plan caps the project at 12 functions.)
 */
export default async function handler(req, res) {
  if (applyCors(req, res)) return;
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const user = await userFromRequest(req);
    const db = adminDb();
    const stripe = stripeClient();
    const action = String(req.body?.action || "");
    const livemode = stripeIsLive();
    if (action === "status") {
      const status = await refreshConnectStatus({ db, stripe, uid: user.uid });
      return res.status(200).json({
        accountId: status.accountId,
        onboardingStatus: status.missing ? "none" : status.stripeOnboardingStatus,
        accountState: status.stripeAccountState,
        requirements: status.stripeRequirements,
        livemode,
      });
    }
    const ensured = await ensureConnectAccount({ db, stripe, stripeV2, user });
    const status = await refreshConnectStatus({ db, stripe, uid: user.uid, account: ensured.account || undefined });
    const body = {
      accountId: ensured.accountId,
      onboardingStatus: status.stripeOnboardingStatus,
      accountState: status.stripeAccountState,
      requirements: status.stripeRequirements,
      replaced: ensured.replaced,
      entityType: ensured.entityType,
      livemode,
    };
    if (action === "link") body.url = await onboardingLink({ stripe, accountId: ensured.accountId });
    return res.status(200).json(body);
  } catch (error) {
    const status = error.status || (error.statusCode >= 400 && error.statusCode < 500 ? 400 : 500);
    return res.status(status).json({ error: error.message || "Kontot kunde inte skapas" });
  }
}
