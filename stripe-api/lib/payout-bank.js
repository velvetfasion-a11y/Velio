import { FieldValue } from "firebase-admin/firestore";
import { refreshConnectStatus } from "./connect-account.js";
import { normalizeBankAccount } from "./se-bank-account.js";
import { accountHolderName, splitRegisteredName } from "./person-name.js";
import { friendlyHiddenError, onboardingModeFor, updateHiddenBank } from "./hidden-onboarding.js";

/**
 * "Ta ut pengar" (VUD-39): save the helper's bank account for future withdrawals.
 * The clearing/account number or IBAN is forwarded to Stripe as an external account and never stored by Velio.
 * Firestore keeps only bankLast4, bankName, bankCountry and the Stripe external account id (bankExternalId).
 * Hidden (in-app) accounts reuse updateHiddenBank unchanged. Express accounts get the same attach here.
 * Never creates a connected account: without payout registration the helper is told to finish it first.
 */

function fail(message, status = 400, code = "") {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

const clean = (value, max = 100) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export async function savePayoutBank({ db, stripe, user, body = {} }) {
  const uid = user.uid;
  const mode = await onboardingModeFor({ db, uid });
  if (mode === "hidden") {
    const result = await updateHiddenBank({ db, stripe, user, body });
    let bankName = "";
    let externalId = "";
    try {
      const list = await stripe.accounts.listExternalAccounts(result.accountId, { object: "bank_account", limit: 5 });
      const best = (list?.data || []).find((item) => item.default_for_currency) || (list?.data || [])[0];
      bankName = String(best?.bank_name || "");
      externalId = String(best?.id || "");
    } catch {
      // last4 is enough for the masked display.
    }
    await db.collection("payoutAccounts").doc(uid).set({ bankName, ...(externalId ? { bankExternalId: externalId } : {}) }, { merge: true });
    return { ...result, bankName, saved: true };
  }

  const profileSnap = await db.collection("users").doc(uid).get();
  const profile = profileSnap.exists ? profileSnap.data() || {} : {};
  const accountId = String(profile.stripeAccountId || "").trim();
  if (!accountId || mode !== "express") {
    throw fail("Slutför utbetalningsregistreringen först.", 409, "payout_setup_required");
  }
  const status = await refreshConnectStatus({ db, stripe, uid });
  if (status.missing || status.stripeOnboardingStatus !== "complete") {
    throw fail("Slutför utbetalningsregistreringen först.", 409, "payout_setup_required");
  }

  const bank = normalizeBankAccount({ iban: body?.iban, clearing: body?.clearing, account: body?.account });
  const payoutSnap = await db.collection("payoutAccounts").doc(uid).get();
  const payout = payoutSnap.exists ? payoutSnap.data() || {} : {};
  const savedParts = payout.nameParts || null;
  const splitHolder = splitRegisteredName(profile.verifiedName);
  const holder =
    clean(
      savedParts
        ? accountHolderName(savedParts.givenName, savedParts.surname)
        : accountHolderName(splitHolder.firstName, splitHolder.lastName) || profile.displayName,
      100,
    ) || undefined;

  let created;
  try {
    created = await stripe.accounts.createExternalAccount(accountId, {
      external_account: {
        object: "bank_account",
        country: "SE",
        currency: "sek",
        account_number: bank.iban,
        account_holder_name: holder,
        account_holder_type: "individual",
      },
      default_for_currency: true,
    });
  } catch (error) {
    const friendly = friendlyHiddenError(error);
    if (friendly !== error) throw friendly;
    // Express accounts can refuse bank changes from the platform; the app then opens the existing Stripe page.
    throw fail("Bankkontot kunde inte sparas här. Ändra det via Stripe.", 409, "bank_change_external");
  }
  // Same as the in-app flow: older bank accounts are removed so payouts only go to the account just entered.
  try {
    const list = await stripe.accounts.listExternalAccounts(accountId, { object: "bank_account", limit: 20 });
    for (const item of list?.data || []) {
      if (item.id !== created.id) await stripe.accounts.deleteExternalAccount(accountId, item.id).catch(() => undefined);
    }
  } catch {
    // The new account is the default either way.
  }
  const bankName = String(created?.bank_name || "");
  await db.collection("payoutAccounts").doc(uid).set(
    {
      bankLast4: bank.last4,
      bankCountry: "SE",
      bankName,
      bankExternalId: String(created?.id || ""),
      bankUpdatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return {
    accountId,
    onboardingStatus: status.stripeOnboardingStatus,
    accountState: status.stripeAccountState,
    bankLast4: bank.last4,
    bankName,
    saved: true,
  };
}
