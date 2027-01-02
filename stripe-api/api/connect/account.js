import { applyCors } from "../../lib/cors.js";
import { adminDb, userFromRequest } from "../../lib/firebase.js";
import { ensureConnectAccount, onboardingLink, refreshConnectStatus } from "../../lib/connect-account.js";
import { stripeClient, stripeIsLive, stripeV2 } from "../../lib/stripe.js";
import { createWithdrawal, manageLink, walletBalance } from "../../lib/wallet.js";
import { clientError } from "../../lib/api-errors.js";
import { savePayoutBank } from "../../lib/payout-bank.js";
import { assertPayoutOnboardingAllowed } from "../../lib/adult-only.js";
import {
  hiddenAvailableFor,
  hiddenOnboardingEnabled,
  hiddenPrefill,
  hiddenRequirementsReport,
  onboardingModeFor,
  requirementMessages,
  submitHiddenDocument,
  submitHiddenOnboarding,
  updateHiddenBank,
  verificationSummary,
} from "../../lib/hidden-onboarding.js";

/**
 * POST /api/connect/account
 *   {}                  -> make sure the worker has a Connect account in the active Stripe mode
 *                          (a stale test-mode account is replaced) and return its live status.
 *   { action: "status" } -> pull the status from Stripe and sync it to Firestore.
 *   { action: "link" }   -> hosted onboarding URL (works without a publishable key) back to velio.nu.
 *   { action: "balance" } -> withdrawable kr, pending kr and the payout account (last 4) of the worker.
 *   { action: "manage" }  -> Stripe Express dashboard link to change the payout account or card.
 *   { action: "save_payout_bank", iban | clearing+account } -> save the bank account for future withdrawals (Stripe external
 *                          account). Only last4, bank name and the external account id are stored. Never creates an account.
 *   { action: "payout", amountSek, method: "standard"|"instant", requestId } -> one withdrawal.
 *                          "instant" costs 15 kr + 1,5 % (rounded up to whole kr), taken from the amount sent and pulled to
 *                          the platform with an Account Debit (lib/wallet.js collectInstantFee).
 * Hidden onboarding (VE-24, only when CONNECT_HIDDEN_ONBOARDING=on, see lib/hidden-onboarding.js):
 *   { action: "hidden_prefill" } -> name, date of birth and phone we already know (for the in-app form).
 *   { action: "hidden_submit", ...form } -> creates the dashboard "none" account, terms, bank account.
 *   { action: "hidden_bank", iban | clearing+account } -> in-app bank change for those accounts.
 *   { action: "hidden_document", documentType: passport|id_card|driving_license, documentFront, documentBack? }
 *                          -> VE-36: ID photos (data URLs) go straight to Stripe Files (identity_document) and are
 *                          attached to the account. Nothing but the type and time is stored by Velio.
 *   { action: "hidden_requirements", probe?: "1" } -> test mode only: requirements report (6-month review).
 *   With the flag on, {} and "link" no longer create an Express account for helpers without a finished
 *   Express account; they return hiddenOnboarding: true and the app shows the in-app form instead.
 *   "manage" returns { inApp: true } for hidden accounts instead of an Express dashboard link.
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
    const hiddenOn = hiddenOnboardingEnabled();
    if (action === "status") {
      const status = await refreshConnectStatus({ db, stripe, uid: user.uid });
      return res.status(200).json({
        accountId: status.accountId,
        onboardingStatus: status.missing ? "none" : status.stripeOnboardingStatus,
        accountState: status.stripeAccountState,
        requirements: status.stripeRequirements,
        livemode,
        ...(hiddenOn ? await hiddenFields({ db, uid: user.uid, status }) : {}),
      });
    }
    if (action === "hidden_prefill" || action === "hidden_submit" || action === "hidden_bank" || action === "hidden_document" || action === "hidden_requirements") {
      if (!hiddenOn) return res.status(404).json({ error: "Finns inte" });
      if (action === "hidden_requirements") {
        // Test mode only: used for the six-month requirements review (README.md).
        return res.status(200).json(await hiddenRequirementsReport({ db, stripe, stripeV2, user, probe: String(req.body?.probe || "") === "1", livemode }));
      }
      // VELIO is for adults only.
      // submitHiddenOnboarding also checks the age from the personnummer (assertPayoutAge).
      if (action === "hidden_prefill" || action === "hidden_submit") await assertPayoutOnboardingAllowed(db, user.uid);
      if (action === "hidden_prefill") return res.status(200).json(await hiddenPrefill({ db, user }));
      if (action === "hidden_document") {
        return res.status(200).json({ ...(await submitHiddenDocument({ db, stripe, stripeV2, user, body: req.body || {}, livemode })), livemode });
      }
      if (action === "hidden_bank") return res.status(200).json({ ...(await updateHiddenBank({ db, stripe, user, body: req.body || {} })), livemode });
      const result = await submitHiddenOnboarding({ db, stripe, stripeV2, user, req, body: req.body || {} });
      return res.status(200).json({ ...result, hiddenOnboarding: true, onboardingMode: "hidden", livemode });
    }
    if (action === "hosted_link") {
      // Fallback when the in-app form cannot satisfy Stripe's requirements: a Stripe-hosted onboarding link
      // for THIS helper's existing connected account only. Never creates an account.
      await assertPayoutOnboardingAllowed(db, user.uid);
      const snap = await db.collection("users").doc(user.uid).get();
      const accountId = String(snap.exists ? snap.data()?.stripeAccountId || "" : "").trim();
      if (!accountId) return res.status(409).json({ error: "Börja med utbetalningsregistreringen först." });
      const url = await onboardingLink({ stripe, accountId });
      return res.status(200).json({ url, livemode });
    }
    if (action === "save_payout_bank") {
      // "Ta ut pengar": save bank details for future withdrawals. Sent to Stripe only; Velio stores last4, bank name, external id.
      try {
        return res.status(200).json({ ...(await savePayoutBank({ db, stripe, user, body: req.body || {} })), livemode });
      } catch (error) {
        const failure = clientError(error, "Bankkontot kunde inte sparas. Försök igen.", { where: "connect/account" });
        const code = typeof error?.code === "string" && /^[a-z_]+$/.test(error.code) && failure.status < 500 ? error.code : undefined;
        return res.status(failure.status).json({ error: failure.message, ...(code ? { code } : {}) });
      }
    }
    if (action === "balance") {
      return res.status(200).json({ ...(await walletBalance({ db, stripe, uid: user.uid })), livemode });
    }
    if (action === "manage") {
      if (hiddenOn && (await onboardingModeFor({ db, uid: user.uid })) === "hidden") return res.status(200).json({ inApp: true });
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
    // VELIO is for adults only.
    if (action === "" || action === "link") await assertPayoutOnboardingAllowed(db, user.uid);
    if (hiddenOn && (action === "" || action === "link")) {
      const profileSnap = await db.collection("users").doc(user.uid).get();
      const profile = profileSnap.exists ? profileSnap.data() || {} : {};
      const mode = await onboardingModeFor({ db, uid: user.uid });
      const finishedExpress = mode === "express" && profile.stripeOnboardingStatus === "complete";
      if (hiddenAvailableFor(profile) && !finishedExpress) {
        // No Express account and no Stripe link: the app shows the in-app form.
        const status = mode ? await refreshConnectStatus({ db, stripe, uid: user.uid }) : null;
        return res.status(200).json({
          accountId: mode === "hidden" ? status?.accountId || "" : "",
          onboardingStatus: mode === "hidden" && status && !status.missing ? status.stripeOnboardingStatus : "none",
          accountState: mode === "hidden" ? status?.stripeAccountState || "" : "",
          requirements: mode === "hidden" ? status?.stripeRequirements || [] : [],
          livemode,
          ...(await hiddenFields({ db, uid: user.uid, status })),
        });
      }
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
    return res.status(failure.status).json({ error: failure.message, ...(failure.status < 500 && typeof error?.code === "string" && /^adult_only$/.test(error.code) ? { code: error.code } : {}) });
  }
}

/** Extra status fields while CONNECT_HIDDEN_ONBOARDING is on (never sent with the flag off). */
async function hiddenFields({ db, uid, status }) {
  const [profileSnap, payoutSnap] = await Promise.all([db.collection("users").doc(uid).get(), db.collection("payoutAccounts").doc(uid).get()]);
  const profile = profileSnap.exists ? profileSnap.data() || {} : {};
  const payout = payoutSnap.exists ? payoutSnap.data() || {} : {};
  const mode = await onboardingModeFor({ db, uid });
  const finishedExpress = mode === "express" && profile.stripeOnboardingStatus === "complete";
  return {
    hiddenOnboarding: hiddenAvailableFor(profile) && !finishedExpress,
    onboardingMode: mode || "none",
    bankLast4: mode === "hidden" ? String(payout.bankLast4 || "") : "",
    messages: requirementMessages(status?.stripeRequirements || []),
    // VE-36: "Verifieras" / "Klar för utbetalning" / "Behöver komplettering" in the app.
    ...(mode === "hidden" ? verificationSummary(status?.account) : { verification: "none", needs: [], verificationErrors: [], payoutsEnabled: false }),
    idDocumentType: mode === "hidden" ? String(payout.idDocumentType || "") : "",
  };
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
