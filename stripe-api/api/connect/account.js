import { applyCors } from "../../lib/cors.js";
import { adminDb, userFromRequest } from "../../lib/firebase.js";
import { ensureConnectAccount, onboardingLink, refreshConnectStatus } from "../../lib/connect-account.js";
import { stripeClient, stripeIsLive, stripeV2 } from "../../lib/stripe.js";
import { createWithdrawal, manageLink, walletBalance } from "../../lib/wallet.js";
import { clientError } from "../../lib/api-errors.js";

/**
 * POST /api/connect/account
 *   {}                  -> make sure the worker has a Connect account in the active Stripe mode
 *                          (a stale test-mode account is replaced) and return its live status.
 *   { action: "status" } -> pull the status from Stripe and sync it to Firestore.
 *   { action: "link" }   -> hosted onboarding URL (works without a publishable key) back to velio.nu.
 *   { action: "balance" } -> withdrawable kr, pending kr and the payout account (last 4) of the worker.
 *   { action: "manage" }  -> Stripe Express dashboard link to change the payout account or card.
 *   { action: "payout", amountSek, method: "standard"|"instant", requestId } -> one withdrawal.
 *                          "instant" costs 15 kr, taken from the amount sent and pulled to
 *                          the platform with an Account Debit (lib/wallet.js collectInstantFee).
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
    if (action === "balance") {
      return res.status(200).json({ ...(await walletBalance({ db, stripe, uid: user.uid })), livemode });
    }
    if (action === "manage") {
      return res.status(200).json(await manageLink({ db, stripe, uid: user.uid }));
    }
    if (action === "payout") {
      const result = await createWithdrawal({
        db,
        stripe,
        uid: user.uid,
        amountSek: req.body?.amountSek,
        method: String(req.body?.method || ""),
        requestId: req.body?.requestId,
      });
      return res.status(200).json(result);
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
    const failure = clientError(error, "Kontot kunde inte skapas. Försök igen.", { where: "connect/account" });
    await logPlatformContext();
    return res.status(failure.status).json({ error: failure.message });
  }
}

/** Logs which Stripe account/mode the API key belongs to (ids only, never the key) to make failures traceable. */
async function logPlatformContext() {
  try {
    const platform = await stripeClient().accounts.retrieve();
    console.error("[connect/account] platform", JSON.stringify({
      id: platform.id,
      livemode: stripeIsLive(),
      chargesEnabled: platform.charges_enabled,
      payoutsEnabled: platform.payouts_enabled,
      detailsSubmitted: platform.details_submitted,
      due: platform.requirements?.currently_due || [],
    }));
  } catch (inner) {
    console.error("[connect/account] platform lookup failed", String(inner?.message || inner).slice(0, 200));
  }
}
