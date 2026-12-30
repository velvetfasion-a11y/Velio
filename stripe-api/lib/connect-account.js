/**
 * Stripe Connect account lifecycle for VELIO workers (utförare):
 * - ensureConnectAccount: reuse the stored account, or replace it when it does not exist
 *   in the active Stripe mode (e.g. a test-mode acct_ after STRIPE_MODE switched to live).
 * - refreshConnectStatus: pull the account from Stripe and sync the onboarding fields to
 *   Firestore, so a worker is never stuck on "not completed" because a webhook was missed.
 * - onboardingLink: hosted Stripe onboarding (no publishable key needed) that returns to velio.nu.
 */
import { FieldValue } from "firebase-admin/firestore";
import { entityTypeFor } from "./connect-gate.js";
import { publishPayoutReady, syncPayoutReady } from "./payout-ready.js";

export const SITE_URL = String(process.env.VELIO_SITE_URL || "https://velio.nu").replace(/\/$/, "");

/** True when Stripe says the account does not exist (or is not ours) in the key's mode. */
export function isMissingAccountError(error) {
  if (!error) return false;
  const code = error.code || error.raw?.code || "";
  if (code === "resource_missing" || code === "account_invalid") return true;
  const status = error.statusCode || error.raw?.statusCode;
  const message = String(error.message || "");
  if (status === 404 && /account/i.test(message)) return true;
  if (status === 403 && /account|access|exist|platform/i.test(message)) return true;
  return /No such account|does not have access to account|not connected to your platform/i.test(message);
}

/** Onboarding status fields from a v1-shaped Account (also what account.updated delivers). */
export function connectStatusFromAccount(account) {
  const transfers =
    account?.capabilities?.transfers === "active" ||
    account?.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status === "active";
  const due = [...(account?.requirements?.currently_due || []), ...(account?.requirements?.past_due || [])];
  const uniqueDue = [...new Set(due)];
  const disabled = String(account?.requirements?.disabled_reason || "");
  let state;
  if (disabled.startsWith("rejected")) state = "rejected";
  else if (transfers) state = "enabled";
  else if (uniqueDue.length) state = "restricted";
  else state = "pending";
  return {
    stripeOnboardingStatus: transfers ? "complete" : "pending",
    stripeAccountState: state,
    stripeRequirements: uniqueDue.slice(0, 20),
  };
}

async function createAccount({ stripeV2, user, profile }) {
  const entityType = entityTypeFor(profile || {});
  const companyForm = String(profile?.companyForm || "").trim().slice(0, 40);
  // Recipient account: the customer pays the job plus the VELIO fee. The worker receives the job amount.
  // Express dashboard, Stripe collects KYC in onboarding.
  // v2 uses identity.entity_type (not the v1 business_type field). Enskild firma is a sole
  // proprietorship, so entity_type is "individual". Aktiebolag and the other legal entities are "company".
  const account = await stripeV2("POST", "/v2/core/accounts", {
    contact_email: user.email || undefined,
    display_name: user.name || undefined,
    dashboard: "express",
    identity: { country: "se", entity_type: entityType },
    configuration: {
      recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } },
    },
    defaults: {
      currency: "sek",
      locales: ["sv-SE"],
      responsibilities: { fees_collector: "application", losses_collector: "application" },
    },
    metadata: {
      velioUid: user.uid,
      velioEntityType: entityType,
      ...(companyForm ? { velioCompanyForm: companyForm } : {}),
    },
  });
  return { account, entityType };
}

/**
 * Returns { accountId, account, replaced, entityType }. `account` is the v1-shaped Account when the
 * stored one was verified, or null for a brand-new account.
 */
export async function ensureConnectAccount({ db, stripe, stripeV2, user }) {
  const ref = db.collection("users").doc(user.uid);
  const snap = await ref.get();
  const profile = snap.exists ? snap.data() || {} : {};
  const existing = String(profile.stripeAccountId || "").trim();
  if (existing) {
    try {
      const account = await stripe.accounts.retrieve(existing);
      if (account && account.deleted !== true) {
        return { accountId: existing, account, replaced: false, entityType: account.metadata?.velioEntityType || "" };
      }
    } catch (error) {
      // Only a definitive "this account does not exist here" replaces it. Network/5xx errors bubble up
      // so a temporary Stripe outage never wipes a worker's real account.
      if (!isMissingAccountError(error)) throw error;
    }
  }
  const { account, entityType } = await createAccount({ stripeV2, user, profile });
  await ref.set(
    {
      stripeAccountId: account.id,
      stripeOnboardingStatus: "pending",
      stripeAccountState: "pending",
      stripeRequirements: [],
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return { accountId: account.id, account: null, replaced: Boolean(existing), entityType };
}

/** Pulls the worker's account from Stripe and writes the onboarding fields. Returns the status. */
export async function refreshConnectStatus({ db, stripe, uid, account: known }) {
  const ref = db.collection("users").doc(uid);
  let account = known;
  if (!account) {
    const snap = await ref.get();
    const accountId = String(snap.exists ? snap.data()?.stripeAccountId || "" : "").trim();
    if (!accountId) {
      await syncPayoutReady(db, uid, null);
      return { accountId: "", stripeOnboardingStatus: "none", stripeAccountState: "", stripeRequirements: [], missing: true };
    }
    try {
      account = await stripe.accounts.retrieve(accountId);
    } catch (error) {
      if (isMissingAccountError(error)) {
        // The stored account no longer exists in this Stripe mode: the helper cannot be paid until a new one is set up.
        await syncPayoutReady(db, uid, { stripeAccountId: "" });
        return { accountId, stripeOnboardingStatus: "pending", stripeAccountState: "missing", stripeRequirements: [], missing: true };
      }
      throw error;
    }
  }
  const status = connectStatusFromAccount(account);
  await ref.set({ stripeAccountId: account.id, ...status, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  // Customers see only this boolean (publicIdentity/{uid}.payoutReady) to know if the helper can be paid yet.
  await publishPayoutReady(db, uid);
  // The v1-shaped Account is also returned for the helper-facing verification status (VE-36); never sent as is.
  return { accountId: account.id, ...status, missing: false, account };
}

/** Hosted onboarding link. Stripe sends the worker back to velio.nu, which refreshes the status. */
export async function onboardingLink({ stripe, accountId }) {
  const link = await stripe.accountLinks.create({
    account: accountId,
    type: "account_onboarding",
    collection_options: { fields: "eventually_due" },
    return_url: `${SITE_URL}/?connect=klar`,
    refresh_url: `${SITE_URL}/?connect=igen`,
  });
  return link.url;
}
