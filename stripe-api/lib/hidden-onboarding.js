/**
 * Hidden ("API") Connect onboarding for VELIO helpers (VE-24).
 *
 * The helper fills in a Swedish form inside Velio. velio-api creates a Stripe connected account with
 * dashboard "none" (Custom-style: no Stripe-hosted dashboard, no Stripe-hosted onboarding), submits the
 * Stripe terms acceptance (date, IP, user agent) server-side and sends the bank account straight to Stripe.
 * The helper never sees Stripe and is never redirected.
 *
 * Behind the server flag CONNECT_HIDDEN_ONBOARDING ("on" enables it). It defaults to OFF, so production
 * keeps the existing Express flow until the team flips the flag.
 *
 * Firestore: only payoutAccounts/{uid} (server-only, default-deny rules) gets
 *   { stripeAccountId, onboardingMode: "hidden", bankLast4, termsAcceptedAt, termsVersion, ... }
 * plus the usual onboarding status fields on users/{uid}. No IBAN, account number or date of birth is stored.
 *
 * TODO(VE-24, every 6 months): Stripe requires platforms that use API onboarding to review the onboarding
 * requirements for their connected accounts at least once every six months
 * (https://docs.stripe.com/connect/api-onboarding). Re-run the test-mode check in stripe-api/README.md
 * ("Hidden Connect onboarding"), compare requirements.currently_due / eventually_due with the form fields,
 * and update this file and src/components/velio/payout-onboarding-form.tsx. Next review due: 2027-06-16.
 */
import { FieldValue } from "firebase-admin/firestore";
import { SITE_URL, connectStatusFromAccount, isMissingAccountError, refreshConnectStatus } from "./connect-account.js";
import { entityTypeFor } from "./connect-gate.js";
import { normalizeBankAccount } from "./se-bank-account.js";
import { accountHolderName, splitRegisteredName } from "./person-name.js";

export const HIDDEN_FLAG = "CONNECT_HIDDEN_ONBOARDING";
export const HIDDEN_TERMS_VERSION = "velio-helper-terms-2026-12-16";
export const REQUIREMENTS_REVIEW_DUE = "2027-06-16";
/** business_profile.url for every helper: Velio's own site (helpers have no website of their own). */
export const HELPER_BUSINESS_URL = SITE_URL;
export const HELPER_PRODUCT_DESCRIPTION = "Hushållsnära tjänster som bokas och betalas via Velio (velio.nu).";

export function hiddenOnboardingEnabled(env = process.env) {
  return ["on", "1", "true", "yes"].includes(String(env[HIDDEN_FLAG] || "").trim().toLowerCase());
}

function fail(message, status = 400, field = "") {
  return Object.assign(new Error(message), { status, ...(field ? { field } : {}) });
}

const clean = (value, max = 100) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** "0701234567" / "+46 70-123 45 67" -> "+46701234567". */
export function normalizePhone(raw) {
  let value = String(raw || "").replace(/[\s\-()]/g, "");
  if (value.startsWith("00")) value = "+" + value.slice(2);
  if (/^0\d{6,12}$/.test(value)) value = "+46" + value.slice(1);
  if (!/^\+\d{8,15}$/.test(value)) throw fail("Ange ett giltigt mobilnummer, till exempel 070 123 45 67.", 400, "phone");
  return value;
}

/** "1990-05-31" -> { year, month, day }. Helpers must be at least 13 (Youth Helper rules apply on top). */
export function parseDob(raw, now = new Date()) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw || "").trim());
  if (!match) throw fail("Ange födelsedatum som ÅÅÅÅ-MM-DD.", 400, "dob");
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw fail("Födelsedatumet finns inte. Kontrollera dag och månad.", 400, "dob");
  }
  const age = (now.getTime() - date.getTime()) / (365.25 * 24 * 3600 * 1000);
  if (age < 13 || year < 1900) throw fail("Kontrollera födelsedatumet.", 400, "dob");
  return { year, month, day };
}

export function parsePostalCode(raw) {
  const value = String(raw || "").replace(/\s/g, "");
  if (!/^\d{5}$/.test(value)) throw fail("Postnumret ska ha fem siffror, till exempel 114 32.", 400, "postalCode");
  return value.slice(0, 3) + " " + value.slice(3);
}

/** Validates the form. Returns the cleaned person and { iban, last4 }. Never logs the values. */
export function validateHiddenForm(body = {}, now = new Date()) {
  const givenName = clean(body.givenName, 60);
  const surname = clean(body.surname, 60);
  // VE-27: optional middle name, stored separately and never sent to Stripe.
  const middleName = clean(body.middleName, 60);
  if (!givenName) throw fail("Fyll i ditt förnamn.", 400, "givenName");
  if (!surname) throw fail("Fyll i ditt efternamn.", 400, "surname");
  const dob = parseDob(body.dob, now);
  const nationality = clean(body.nationality, 2).toUpperCase();
  if (!/^[A-Z]{2}$/.test(nationality)) throw fail("Välj medborgarskap.", 400, "nationality");
  const line1 = clean(body.line1, 100);
  const city = clean(body.city, 60);
  if (!line1) throw fail("Fyll i din gatuadress.", 400, "line1");
  const postalCode = parsePostalCode(body.postalCode);
  if (!city) throw fail("Fyll i ort.", 400, "city");
  const phone = normalizePhone(body.phone);
  const accepted = body.acceptTerms === true || body.acceptTerms === "1" || body.acceptTerms === "true";
  if (!accepted) throw fail("Du behöver godkänna villkoren för att få utbetalningar.", 400, "acceptTerms");
  const bank = normalizeBankAccount({ iban: body.iban, clearing: body.clearing, account: body.account });
  return { person: { givenName, middleName, surname, dob, nationality, line1, postalCode, city, phone }, bank };
}

/** Request metadata for the Stripe terms attestation. */
export function termsAttestation(req, now = new Date()) {
  const forwarded = String(req?.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwarded || String(req?.headers?.["x-real-ip"] || "").trim() || String(req?.socket?.remoteAddress || "").trim();
  if (!ip) throw fail("Vi kunde inte spara ditt godkännande. Försök igen.", 400);
  const userAgent = String(req?.headers?.["user-agent"] || "").slice(0, 500);
  return { date: now.toISOString(), ip, ...(userAgent ? { user_agent: userAgent } : {}) };
}

function identityFor(person, email, attestation) {
  return {
    country: "se",
    entity_type: "individual",
    individual: {
      // VE-27: first name and last name only. The middle name is never sent.
      given_name: person.givenName,
      surname: person.surname,
      date_of_birth: person.dob,
      nationalities: [person.nationality.toLowerCase()],
      address: { line1: person.line1, postal_code: person.postalCode, city: person.city, country: "se" },
      phone: person.phone,
      ...(email ? { email } : {}),
    },
    attestations: { terms_of_service: { account: attestation } },
  };
}

/** Body for POST /v2/core/accounts. Same recipient config and responsibilities as the Express flow. */
export function hiddenAccountBody({ uid, email, person, attestation }) {
  return {
    contact_email: email || undefined,
    display_name: accountHolderName(person.givenName, person.surname).slice(0, 100),
    dashboard: "none",
    identity: identityFor(person, email, attestation),
    configuration: {
      recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } },
    },
    defaults: {
      currency: "sek",
      locales: ["sv-SE"],
      responsibilities: { fees_collector: "application", losses_collector: "application" },
      profile: { business_url: HELPER_BUSINESS_URL, product_description: HELPER_PRODUCT_DESCRIPTION },
    },
    metadata: { velioUid: uid, velioEntityType: "individual", velioOnboarding: "hidden" },
    include: ["identity", "requirements", "configuration.recipient", "defaults"],
  };
}

const STRIPE_FIELD_ERRORS = [
  [/postal|address_postal/i, "Postnumret godkändes inte. Kontrollera det.", "postalCode"],
  [/address|town|city/i, "Adressen godkändes inte. Kontrollera gata, postnummer och ort.", "line1"],
  [/phone/i, "Mobilnumret godkändes inte. Kontrollera det.", "phone"],
  [/date_of_birth|dob/i, "Födelsedatumet godkändes inte. Kontrollera det.", "dob"],
  [/nationalit/i, "Medborgarskapet godkändes inte. Välj igen.", "nationality"],
  [/bank|iban|account_number|routing|external_account/i, "Bankkontot godkändes inte. Kontrollera clearing- och kontonumret eller IBAN.", "bank"],
];

/** Turns a Stripe validation error (400) into a Swedish one that names the field. Others pass through. */
export function friendlyHiddenError(error) {
  if (!error || !(error.stripe || error.type || error.raw)) return error;
  const status = Number(error.statusCode || error.raw?.statusCode || 0);
  if (status !== 400) return error;
  const text = String(error.code || "") + " " + String(error.param || error.raw?.param || "") + " " + String(error.message || "");
  for (const [pattern, message, field] of STRIPE_FIELD_ERRORS) {
    if (pattern.test(text)) {
      console.error("[connect/hidden] Stripe validation", JSON.stringify({ code: error.code || error.raw?.code || null, field }));
      return fail(message, 400, field);
    }
  }
  return error;
}

/** Swedish text for what is still needed (v1 requirement names). */
export function requirementMessages(requirements = []) {
  const out = new Set();
  for (const item of requirements) {
    const key = String(item);
    if (/verification\.(additional_)?document|id_number|personal_id/i.test(key)) out.add("Vi behöver kontrollera din identitet. Kontakta supporten så hjälper vi dig.");
    else if (/external_account/.test(key)) out.add("Lägg till ditt bankkonto.");
    else if (/tos_acceptance/.test(key)) out.add("Godkänn villkoren.");
    else if (/dob/.test(key)) out.add("Fyll i födelsedatum.");
    else if (/address/.test(key)) out.add("Fyll i din adress.");
    else if (/phone/.test(key)) out.add("Fyll i ditt mobilnummer.");
    else if (/first_name|last_name|given_name|surname/.test(key)) out.add("Fyll i ditt namn.");
    else if (/nationality/.test(key)) out.add("Välj medborgarskap.");
    else if (/email/.test(key)) out.add("Lägg till en e-postadress på ditt konto.");
    else out.add("Några uppgifter saknas. Kontakta supporten så hjälper vi dig.");
  }
  return [...out];
}

/** Profile data we can prefill: name (BankID-verified when available), phone, date of birth, email. */
export async function hiddenPrefill({ db, user }) {
  const snap = await db.collection("users").doc(user.uid).get();
  const profile = snap.exists ? snap.data() || {} : {};
  const verified = clean(profile.verifiedName, 120);
  const payoutSnap = await db.collection("payoutAccounts").doc(user.uid).get();
  const saved = payoutSnap.exists ? payoutSnap.data()?.nameParts || null : null;
  // VE-27: a name the helper already reviewed and saved wins; otherwise split the verified name
  // (first word = first name, last word = last name, words in between = middle names).
  const split = splitRegisteredName(verified);
  const givenName = clean(saved?.givenName, 60) || split.firstName || clean(profile.firstName, 60);
  const middleName = saved ? clean(saved.middleName, 60) : split.middleName;
  const surname = clean(saved?.surname, 60) || split.lastName; // editable in the form
  const dob = /^\d{4}-\d{2}-\d{2}$/.test(String(profile.dob || "")) ? String(profile.dob) : "";
  return {
    givenName,
    middleName,
    surname,
    nameReviewed: Boolean(saved),
    dob,
    phone: clean(profile.phoneE164 || profile.phone, 20),
    nationality: "SE",
    verified: Boolean(profile.idVerified),
    email: clean(user.email || profile.email, 120),
  };
}

async function ownerOf({ db, uid }) {
  const [userSnap, payoutSnap] = await Promise.all([
    db.collection("users").doc(uid).get(),
    db.collection("payoutAccounts").doc(uid).get(),
  ]);
  return {
    profile: userSnap.exists ? userSnap.data() || {} : {},
    payout: payoutSnap.exists ? payoutSnap.data() || {} : {},
  };
}

/** "hidden" when the stored account was made by this flow, "express" for an older account, "" for none. */
export async function onboardingModeFor({ db, uid }) {
  const { profile, payout } = await ownerOf({ db, uid });
  const accountId = String(profile.stripeAccountId || "").trim();
  if (!accountId) return "";
  return payout.onboardingMode === "hidden" && payout.stripeAccountId === accountId ? "hidden" : "express";
}

/** Whether this helper should get the in-app form (flag on, individual / enskild firma). */
export function hiddenAvailableFor(profile, env = process.env) {
  return hiddenOnboardingEnabled(env) && entityTypeFor(profile || {}) === "individual";
}

async function attachBank({ stripe, accountId, bank, holderName }) {
  const created = await stripe.accounts.createExternalAccount(accountId, {
    external_account: {
      object: "bank_account",
      country: "SE",
      currency: "sek",
      account_number: bank.iban,
      account_holder_name: holderName,
      account_holder_type: "individual",
    },
    default_for_currency: true,
  });
  // Remove older bank accounts so payouts can only go to the one the helper just entered.
  try {
    const list = await stripe.accounts.listExternalAccounts(accountId, { object: "bank_account", limit: 20 });
    for (const item of list?.data || []) {
      if (item.id !== created.id) await stripe.accounts.deleteExternalAccount(accountId, item.id).catch(() => undefined);
    }
  } catch {
    // The new account is the default either way.
  }
  return created;
}

/**
 * The form was submitted. Creates (or updates) the hidden account, adds the bank account, syncs the status.
 * Returns { accountId, onboardingStatus, accountState, requirements, messages, bankLast4 }.
 */
export async function submitHiddenOnboarding({ db, stripe, stripeV2, user, req, body, now = new Date() }) {
  const { profile, payout } = await ownerOf({ db, uid: user.uid });
  if (!hiddenAvailableFor(profile)) throw fail("Den här registreringen är inte öppen för ditt konto än.", 409);
  const { person, bank } = validateHiddenForm(body, now);
  const attestation = termsAttestation(req, now);
  const email = clean(user.email || profile.email, 120);
  const storedId = String(profile.stripeAccountId || "").trim();
  const ownHidden = storedId && payout.onboardingMode === "hidden" && payout.stripeAccountId === storedId;

  let accountId = "";
  let replaced = "";
  try {
    if (ownHidden) {
      // Same helper fixing or completing their details: update the existing account.
      try {
        await stripeV2("POST", "/v2/core/accounts/" + storedId, {
          identity: identityFor(person, email, attestation),
          include: ["identity", "requirements"],
        });
        accountId = storedId;
      } catch (error) {
        if (!isMissingAccountError(error)) throw error;
      }
    } else if (storedId && profile.stripeOnboardingStatus === "complete") {
      // A finished Express account keeps working; it changes its bank in the Express dashboard.
      throw fail("Du har redan ett utbetalningskonto. Ändra bankkontot under Plånbok.", 409);
    } else if (storedId) {
      replaced = storedId; // An unfinished Express account is replaced (country and dashboard are immutable).
    }
    if (!accountId) {
      // Stripe: "If configuration.recipient is supplied, the Account must have a contact email."
      if (!email) throw fail("Lägg till en e-postadress på ditt Velio-konto först, under Inställningar.", 400, "email");
      const account = await stripeV2("POST", "/v2/core/accounts", hiddenAccountBody({ uid: user.uid, email, person, attestation }));
      accountId = account.id;
    }
    await db.collection("payoutAccounts").doc(user.uid).set(
      {
        stripeAccountId: accountId,
        onboardingMode: "hidden",
        termsAcceptedAt: FieldValue.serverTimestamp(),
        termsVersion: HIDDEN_TERMS_VERSION,
        businessUrl: HELPER_BUSINESS_URL,
        requirementsReviewDue: REQUIREMENTS_REVIEW_DUE,
        // VE-27: the name parts the helper reviewed. Only names, no bank data.
        nameParts: { givenName: person.givenName, middleName: person.middleName, surname: person.surname },
        ...(replaced ? { replacedAccountId: replaced } : {}),
        updatedAt: FieldValue.serverTimestamp(),
        ...(payout.createdAt ? {} : { createdAt: FieldValue.serverTimestamp() }),
      },
      { merge: true },
    );
    await db.collection("users").doc(user.uid).set(
      { stripeAccountId: accountId, stripeOnboardingStatus: "pending", updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
    await attachBank({ stripe, accountId, bank, holderName: accountHolderName(person.givenName, person.surname) });
  } catch (error) {
    throw friendlyHiddenError(error);
  }
  await db.collection("payoutAccounts").doc(user.uid).set({ bankLast4: bank.last4, bankCountry: "SE" }, { merge: true });
  const status = await refreshConnectStatus({ db, stripe, uid: user.uid });
  return {
    accountId,
    onboardingStatus: status.stripeOnboardingStatus,
    accountState: status.stripeAccountState,
    requirements: status.stripeRequirements,
    messages: requirementMessages(status.stripeRequirements),
    bankLast4: bank.last4,
    replaced: Boolean(replaced),
  };
}

/** In-app "Byt bankkonto" for hidden accounts (replaces the Express dashboard link). */
export async function updateHiddenBank({ db, stripe, user, body }) {
  const { profile, payout } = await ownerOf({ db, uid: user.uid });
  const accountId = String(profile.stripeAccountId || "").trim();
  if (!accountId || payout.onboardingMode !== "hidden" || payout.stripeAccountId !== accountId) {
    throw fail("Koppla ett utbetalningskonto först", 409);
  }
  const bank = normalizeBankAccount({ iban: body?.iban, clearing: body?.clearing, account: body?.account });
  // VE-27: first name + last name only (the reviewed parts when saved, otherwise the split verified name).
  const savedParts = payout.nameParts || null;
  const splitHolder = splitRegisteredName(profile.verifiedName);
  const holder =
    clean(
      savedParts
        ? accountHolderName(savedParts.givenName, savedParts.surname)
        : accountHolderName(splitHolder.firstName, splitHolder.lastName) || profile.displayName,
      100,
    ) || undefined;
  try {
    await attachBank({ stripe, accountId, bank, holderName: holder });
  } catch (error) {
    throw friendlyHiddenError(error);
  }
  await db.collection("payoutAccounts").doc(user.uid).set(
    { bankLast4: bank.last4, bankCountry: "SE", bankUpdatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  const status = await refreshConnectStatus({ db, stripe, uid: user.uid });
  return {
    accountId,
    onboardingStatus: status.stripeOnboardingStatus,
    accountState: status.stripeAccountState,
    requirements: status.stripeRequirements,
    messages: requirementMessages(status.stripeRequirements),
    bankLast4: bank.last4,
  };
}

function summarize(v1, v2) {
  const req = v1?.requirements || {};
  return {
    accountId: v1?.id || v2?.id || "",
    currently_due: req.currently_due || [],
    eventually_due: req.eventually_due || [],
    past_due: req.past_due || [],
    pending_verification: req.pending_verification || [],
    disabled_reason: req.disabled_reason || null,
    capabilities: v1?.capabilities || {},
    payouts_enabled: v1?.payouts_enabled ?? null,
    external_accounts: (v1?.external_accounts?.data || []).map((item) => ({ last4: item.last4, country: item.country, currency: item.currency })),
    tos_acceptance: v1?.tos_acceptance ? { date: Boolean(v1.tos_acceptance.date), ip: Boolean(v1.tos_acceptance.ip), service_agreement: v1.tos_acceptance.service_agreement || null } : null,
    v2_dashboard: v2?.dashboard || null,
    v2_requirements: (v2?.requirements?.entries || []).map((entry) => ({ field: entry.description, deadline: entry.minimum_deadline?.status || null })),
    v2_recipient_capabilities: v2?.configuration?.recipient?.capabilities || null,
  };
}

/**
 * Test mode only (the six-month review in README.md): the requirements of the caller's own hidden account,
 * and with probe: a bare dashboard-"none" individual account (no details) to see what Stripe asks for.
 */
export async function hiddenRequirementsReport({ db, stripe, stripeV2, user, probe = false, livemode }) {
  if (livemode) throw fail("Finns inte", 404);
  const out = {};
  const snap = await db.collection("users").doc(user.uid).get();
  const accountId = String(snap.exists ? snap.data()?.stripeAccountId || "" : "").trim();
  if (accountId) {
    const [v1, v2] = await Promise.all([
      stripe.accounts.retrieve(accountId),
      stripeV2("GET", "/v2/core/accounts/" + accountId + "?include=requirements&include=configuration.recipient", undefined).catch(() => null),
    ]);
    out.own = summarize(v1, v2);
  }
  if (probe) {
    const bare = await stripeV2("POST", "/v2/core/accounts", {
      contact_email: user.email || "probe@velio.nu",
      dashboard: "none",
      identity: { country: "se", entity_type: "individual" },
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
      defaults: { currency: "sek", locales: ["sv-SE"], responsibilities: { fees_collector: "application", losses_collector: "application" } },
      metadata: { velioProbe: "requirements-review", velioUid: user.uid },
      include: ["requirements", "configuration.recipient"],
    });
    out.probe = summarize(await stripe.accounts.retrieve(bare.id), bare);
  }
  return out;
}

export { connectStatusFromAccount };
