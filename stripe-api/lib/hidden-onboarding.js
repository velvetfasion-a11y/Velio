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
import { ageBandFor, parseSwedishPersonalNumber } from "./personal-number.js";

export const HIDDEN_FLAG = "CONNECT_HIDDEN_ONBOARDING";
/**
 * VE-36 youth tier (16-17 years). Payout registration for under-18s stays closed until this flag is on
 * AND the helper's guardian has approved (see youthPayoutAllowed). Under 16 is never allowed.
 */
export const YOUTH_PAYOUTS_FLAG = "YOUTH_PAYOUTS_ENABLED";
export const HIDDEN_TERMS_VERSION = "velio-helper-terms-2026-12-16";
export const REQUIREMENTS_REVIEW_DUE = "2027-06-16";
/** business_profile.url for every helper: Velio's own site (helpers have no website of their own). */
export const HELPER_BUSINESS_URL = SITE_URL;
export const HELPER_PRODUCT_DESCRIPTION = "Hushållsnära tjänster som bokas och betalas via Velio (velio.nu).";

const flagOn = (value) => ["on", "1", "true", "yes"].includes(String(value || "").trim().toLowerCase());

export function hiddenOnboardingEnabled(env = process.env) {
  return flagOn(env[HIDDEN_FLAG]);
}

/**
 * Whether a 16-17 year old may register for payouts. Kept deliberately strict so the youth tier
 * (built separately) only has to set one of the guardian fields below when a guardian has approved:
 *   users/{uid}.guardianApproval.status === "approved"  or  users/{uid}.guardianApprovedAt (timestamp).
 */
export function youthPayoutAllowed(profile = {}, env = process.env) {
  if (!flagOn(env[YOUTH_PAYOUTS_FLAG])) return false;
  const approval = profile?.guardianApproval;
  return Boolean((approval && String(approval.status || "") === "approved") || profile?.guardianApprovedAt);
}

/** Throws a Swedish error when the helper is too young for payouts. Returns the age band. */
export function assertPayoutAge(birth, profile = {}, now = new Date(), env = process.env) {
  const band = ageBandFor(birth, now);
  if (!band) throw fail("Kontrollera personnumret.", 400, "personalNumber");
  if (band === "adult") return band;
  if (band === "youth_16_17") {
    if (youthPayoutAllowed(profile, env)) return band;
    throw fail(
      "Du är under 18 år. Din vårdnadshavare behöver godkänna innan du kan få utbetalningar. Vi hör av oss när det är öppet.",
      403,
      "personalNumber",
    );
  }
  throw fail("Du behöver vara minst 16 år för att få utbetalningar via Velio.", 403, "personalNumber");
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
  // VE-36: personnummer (or samordningsnummer) gives the date of birth. It goes to Stripe only and is never
  // stored by Velio. An older app version without the field still sends dob and is accepted without it.
  let idNumber = "";
  let dob;
  const rawPn = String(body.personalNumber ?? "").trim();
  if (rawPn || !body.dob) {
    if (!rawPn) throw fail("Fyll i ditt personnummer.", 400, "personalNumber");
    const parsed = parseSwedishPersonalNumber(rawPn, now);
    if (!parsed) throw fail("Personnumret stämmer inte. Skriv det som ÅÅÅÅMMDD-XXXX.", 400, "personalNumber");
    idNumber = parsed.pn12;
    dob = { year: parsed.birth.year, month: parsed.birth.month, day: parsed.birth.day };
  } else {
    dob = parseDob(body.dob, now);
  }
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
  return { person: { givenName, middleName, surname, dob, idNumber, nationality, line1, postalCode, city, phone }, bank };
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
      // VE-36: personnummer as se_pin. Stripe accepts the 10-digit form YYMMDDXXXX (12 digits are refused with
      // id_number_invalid, checked in the sandbox 2026-12-17). Never stored by Velio.
      ...(person.idNumber ? { id_numbers: [{ type: "se_pin", value: person.idNumber.slice(2) }] } : {}),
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
  [/id_number|se_pin/i, "Personnumret godkändes inte. Kontrollera det.", "personalNumber"],
  [/document|file/i, "Bilden på legitimationen godkändes inte. Ta en ny, skarp bild i färg och försök igen.", "document"],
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
    if (/additional_document/i.test(key)) out.add("Vi behöver ett dokument som visar din adress. Kontakta supporten så hjälper vi dig.");
    else if (/verification\.document|proof_of_liveness/i.test(key)) out.add("Ladda upp en bild på din legitimation (pass, ID-kort eller körkort).");
    else if (/id_number|personal_id/i.test(key)) out.add("Fyll i ditt personnummer.");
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
  // VE-36: 18+ only, unless the youth tier is open and a guardian has approved (16-17).
  const ageBand = assertPayoutAge(person.dob, profile, now);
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
        // VE-36: only that a personnummer was sent to Stripe, never the number itself.
        ...(person.idNumber ? { idNumberProvided: true } : {}),
        ageBand,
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
    ...verificationSummary(status.account),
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
    ...verificationSummary(status.account),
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
    // VE-36: whether Stripe has the personnummer and the ID photos (booleans only, never the values).
    id_number_provided: v1?.individual?.id_number_provided ?? null,
    identity_verification: v1?.individual?.verification
      ? {
          status: v1.individual.verification.status || null,
          document_front: Boolean(v1.individual.verification.document?.front),
          document_back: Boolean(v1.individual.verification.document?.back),
          details_code: v1.individual.verification.details_code || null,
        }
      : null,
    errors: (req.errors || []).map((item) => ({ code: item.code, requirement: item.requirement })),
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
export async function hiddenRequirementsReport({ db, stripe, stripeV2, user, probe = false, probeMinor = false, livemode }) {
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
  if (probeMinor) out.minor = await probeMinorAccounts({ stripe, stripeV2, user });
  return out;
}

/**
 * Test mode only (youth helpers, lib/youth.js): what Stripe asks for when a Swedish individual is 16.
 * Creates sandbox accounts only (hiddenRequirementsReport refuses in live mode).
 */
async function probeMinorAccounts({ stripe, stripeV2, user }) {
  const year = new Date().getUTCFullYear() - 16;
  const dob = { day: 15, month: 3, year };
  const individual = {
    given_name: "Testa",
    surname: "Ungsson",
    date_of_birth: dob,
    nationalities: ["se"],
    address: { line1: "Storgatan 1", postal_code: "11432", city: "Stockholm", country: "se" },
    phone: "+46701234567",
  };
  const result = {};
  const attempt = async (name, fn) => {
    try {
      result[name] = await fn();
    } catch (error) {
      result[name] = { error: String(error?.message || error).slice(0, 400), code: error?.code || error?.raw?.code || null, param: error?.param || error?.raw?.param || null };
    }
  };
  const base = (dashboard) => ({
    contact_email: user.email || "probe@velio.nu",
    dashboard,
    identity: { country: "se", entity_type: "individual", individual },
    configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
    defaults: { currency: "sek", locales: ["sv-SE"], responsibilities: { fees_collector: "application", losses_collector: "application" } },
    metadata: { velioProbe: "youth-minor", velioUid: user.uid },
    include: ["requirements", "configuration.recipient", "identity"],
  });
  const full = async (created) => {
    const v1 = await stripe.accounts.retrieve(created.id);
    return {
      ...summarize(v1, created),
      v1_errors: (v1.requirements?.errors || []).map((e) => ({ requirement: e.requirement, code: e.code, reason: String(e.reason || "").slice(0, 200) })),
      v2_requirement_entries: (created.requirements?.entries || []).map((e) => ({ description: e.description, awaiting: e.awaiting_action_from || null, reference: e.reference || null, errors: e.errors || [] })),
    };
  };
  await attempt("v2_none", async () => {
    const created = await stripeV2("POST", "/v2/core/accounts", base("none"));
    const first = await full(created);
    // Finish everything an adult would give (terms, business URL, bank) and see what Stripe still wants for a 16-year-old.
    const attestation = { date: new Date().toISOString(), ip: "81.224.0.1", user_agent: "velio-probe" };
    await stripeV2("POST", "/v2/core/accounts/" + created.id, {
      identity: { attestations: { terms_of_service: { account: attestation } } },
      defaults: { profile: { business_url: "https://velio.nu" } },
    });
    await stripe.accounts.createExternalAccount(created.id, { external_account: { object: "bank_account", country: "SE", currency: "sek", account_number: "SE3550000000054910000003", account_holder_name: "Testa Ungsson", account_holder_type: "individual" } });
    await new Promise((resolve) => setTimeout(resolve, 6000));
    const again = await stripeV2("GET", "/v2/core/accounts/" + created.id + "?include=requirements&include=configuration.recipient&include=identity", undefined);
    const v1 = await stripe.accounts.retrieve(created.id);
    let persons = null;
    try {
      persons = (await stripe.accounts.listPersons(created.id, { limit: 5 })).data.map((p) => ({ id: p.id, relationship: p.relationship, requirements: p.requirements, dob: p.dob }));
    } catch (error) {
      persons = { error: String(error?.message || error).slice(0, 300) };
    }
    return { first, completed: { ...summarize(v1, again), v1_errors: (v1.requirements?.errors || []).map((e) => ({ requirement: e.requirement, code: e.code, reason: String(e.reason || "").slice(0, 200) })), v1_individual_requirements: v1.individual?.requirements || null, persons } };
  });
  await attempt("v2_express", async () => full(await stripeV2("POST", "/v2/core/accounts", base("express"))));
  await attempt("v1_custom", async () => {
    const account = await stripe.accounts.create({
      type: "custom",
      country: "SE",
      business_type: "individual",
      email: user.email || "probe@velio.nu",
      capabilities: { transfers: { requested: true } },
      tos_acceptance: { service_agreement: "full", date: Math.floor(Date.now() / 1000), ip: "81.224.0.1" },
      business_profile: { url: "https://velio.nu", mcc: "7349" },
      external_account: { object: "bank_account", country: "SE", currency: "sek", account_number: "SE3550000000054910000003" },
      individual: { first_name: "Testa", last_name: "Ungsson", dob, address: { line1: "Storgatan 1", postal_code: "11432", city: "Stockholm", country: "SE" } },
      metadata: { velioProbe: "youth-minor", velioUid: user.uid },
    });
    const out = {
      accountId: account.id,
      currently_due: account.requirements?.currently_due || [],
      eventually_due: account.requirements?.eventually_due || [],
      errors: (account.requirements?.errors || []).map((e) => ({ requirement: e.requirement, code: e.code, reason: String(e.reason || "").slice(0, 200) })),
      disabled_reason: account.requirements?.disabled_reason || null,
    };
    try {
      const guardian = await stripe.accounts.createPerson(account.id, {
        first_name: "Vera",
        last_name: "Ungsson",
        dob: { day: 1, month: 1, year: 1980 },
        address: { line1: "Storgatan 1", postal_code: "11432", city: "Stockholm", country: "SE" },
        relationship: { legal_guardian: true },
      });
      out.guardianPerson = { id: guardian.id, relationship: guardian.relationship || null, requirements: guardian.requirements || null };
    } catch (error) {
      out.guardianPerson = { error: String(error?.message || error).slice(0, 400), code: error?.code || null, param: error?.param || null };
    }
    const after = await stripe.accounts.retrieve(account.id);
    out.after = {
      currently_due: after.requirements?.currently_due || [],
      eventually_due: after.requirements?.eventually_due || [],
      errors: (after.requirements?.errors || []).map((e) => ({ requirement: e.requirement, code: e.code, reason: String(e.reason || "").slice(0, 200) })),
      disabled_reason: after.requirements?.disabled_reason || null,
      transfers: after.capabilities?.transfers || null,
    };
    return out;
  });
  return result;
}

export { connectStatusFromAccount };


/* ------------------------------------------------------------------------------------------------
 * VE-36: ID document upload and the helper-facing verification status.
 * ---------------------------------------------------------------------------------------------- */

/** Accepted ID documents (Stripe, Sweden): passport, national ID card, driving licence. */
export const ID_DOCUMENT_TYPES = {
  passport: { label: "Pass", back: false },
  id_card: { label: "Nationellt ID-kort", back: true },
  driving_license: { label: "Körkort", back: true },
};

const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
const MIN_DOCUMENT_BYTES = 2 * 1024;

/** "data:image/jpeg;base64,..." -> { buffer, mime }. Only JPG, PNG or PDF (Stripe's identity_document formats). */
export function decodeDocumentImage(dataUrl, side = "front") {
  const field = side === "back" ? "documentBack" : "documentFront";
  const match = /^data:(image\/jpeg|image\/jpg|image\/png|application\/pdf);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ""));
  if (!match) throw fail(side === "back" ? "Ta en bild på legitimationens baksida." : "Ta en bild på legitimationens framsida.", 400, field);
  const buffer = Buffer.from(match[2].replace(/\s/g, ""), "base64");
  if (buffer.length < MIN_DOCUMENT_BYTES) throw fail("Bilden är för liten. Ta en ny, skarp bild.", 400, field);
  if (buffer.length > MAX_DOCUMENT_BYTES) throw fail("Bilden är för stor (max 8 MB). Ta en ny bild.", 400, field);
  const head = buffer.subarray(0, 4).toString("hex");
  const mime = match[1] === "image/jpg" ? "image/jpeg" : match[1];
  const okMagic =
    (mime === "image/jpeg" && head.startsWith("ffd8ff")) ||
    (mime === "image/png" && head === "89504e47") ||
    (mime === "application/pdf" && head === "25504446");
  if (!okMagic) throw fail("Filen kunde inte läsas. Ta en ny bild med kameran.", 400, field);
  return { buffer, mime };
}

const TEST_FILE_TOKEN = /^file_identity_document_[a-z_]+$/;

async function uploadDocumentSide({ stripe, accountId, dataUrl, token, side, livemode }) {
  // Stripe sandbox only: Stripe's magic test files (file_identity_document_success, ...). Refused in live mode.
  if (token) {
    if (livemode || !TEST_FILE_TOKEN.test(String(token))) throw fail("Ogiltig bild.", 400, side === "back" ? "documentBack" : "documentFront");
    return String(token);
  }
  const { buffer, mime } = decodeDocumentImage(dataUrl, side);
  const extension = mime === "image/png" ? "png" : mime === "application/pdf" ? "pdf" : "jpg";
  // Uploaded straight to Stripe on the helper's own connected account. Velio never stores the image.
  const file = await stripe.files.create(
    { purpose: "identity_document", file: { data: buffer, name: "id-" + side + "." + extension, type: mime } },
    { stripeAccount: accountId },
  );
  return file.id;
}

/**
 * The helper uploaded their ID (front, and back for ID card / driving licence). Sends the images to Stripe
 * (Files API, purpose identity_document) and attaches them to the account. Only the document type and the
 * time are saved in Firestore. Returns the same shape as submitHiddenOnboarding.
 */
export async function submitHiddenDocument({ db, stripe, stripeV2, user, body = {}, livemode = true }) {
  const { profile, payout } = await ownerOf({ db, uid: user.uid });
  const accountId = String(profile.stripeAccountId || "").trim();
  if (!hiddenAvailableFor(profile) || !accountId || payout.onboardingMode !== "hidden" || payout.stripeAccountId !== accountId) {
    throw fail("Fyll i dina uppgifter för utbetalning först.", 409);
  }
  const type = String(body.documentType || "");
  const spec = ID_DOCUMENT_TYPES[type];
  if (!spec) throw fail("Välj vilken legitimation du har: pass, ID-kort eller körkort.", 400, "documentType");
  const hasBack = Boolean(body.documentBack || body.backToken);
  if (spec.back && !hasBack) throw fail("Ta en bild på legitimationens baksida också.", 400, "documentBack");
  try {
    const front = await uploadDocumentSide({ stripe, accountId, dataUrl: body.documentFront, token: body.frontToken, side: "front", livemode });
    const back = spec.back
      ? await uploadDocumentSide({ stripe, accountId, dataUrl: body.documentBack, token: body.backToken, side: "back", livemode })
      : "";
    await stripeV2("POST", "/v2/core/accounts/" + accountId, {
      identity: {
        individual: {
          documents: { primary_verification: { type: "front_back", front_back: { front, ...(back ? { back } : {}) } } },
        },
      },
      include: ["identity", "requirements"],
    });
  } catch (error) {
    throw friendlyHiddenError(error);
  }
  await db.collection("payoutAccounts").doc(user.uid).set(
    { idDocumentType: type, idDocumentSubmittedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  const status = await refreshConnectStatus({ db, stripe, uid: user.uid });
  return {
    accountId,
    onboardingStatus: status.stripeOnboardingStatus,
    accountState: status.stripeAccountState,
    requirements: status.stripeRequirements,
    messages: requirementMessages(status.stripeRequirements),
    bankLast4: String(payout.bankLast4 || ""),
    ...verificationSummary(status.account),
  };
}

/** Stripe requirements.errors codes -> what the helper should do, in Swedish. */
const VERIFICATION_ERROR_TEXT = [
  [/document_expired/, "Legitimationen har gått ut. Ladda upp en giltig legitimation."],
  [/too_blurry|not_readable|incomplete|failed_greyscale|failed_copy|issue_or_expiry_date_missing/, "Bilden på legitimationen gick inte att läsa. Ta en ny, skarp bild i färg där hela kortet syns."],
  [/document_type_not_supported|country_not_supported|not_uploaded|document_not_signed/, "Den legitimationen kan inte användas. Ladda upp pass, nationellt ID-kort eller körkort."],
  [/name_mismatch|failed_name_match/, "Namnet på legitimationen stämmer inte med namnet du angav. Kontrollera namnet och ladda upp legitimationen igen."],
  [/dob_mismatch|id_number_mismatch|failed_id_number_match|failed_keyed_identity/, "Personnumret eller födelsedatumet stämmer inte med legitimationen. Kontrollera personnumret."],
  [/address|postal/, "Adressen kunde inte bekräftas. Kontrollera gatuadress, postnummer och ort."],
  [/manipulated|fraudulent|photo_mismatch/, "Legitimationen kunde inte godkännas. Kontakta supporten så hjälper vi dig."],
  [/bank|external_account/, "Bankkontot godkändes inte. Kontrollera kontonumret."],
];

function errorText(error) {
  const code = String(error?.code || "") + " " + String(error?.requirement || "");
  for (const [pattern, text] of VERIFICATION_ERROR_TEXT) if (pattern.test(code)) return text;
  return "Några uppgifter kunde inte bekräftas. Kontrollera dem och skicka igen.";
}

/** What the helper needs to send again: document | id_number | bank | details | terms | support. */
function needFor(requirement) {
  const key = String(requirement || "");
  if (/additional_document/.test(key)) return "support";
  if (/verification\.document|proof_of_liveness/.test(key)) return "document";
  if (/id_number/.test(key)) return "id_number";
  if (/external_account/.test(key)) return "bank";
  if (/tos_acceptance/.test(key)) return "terms";
  if (/individual\.|business_profile/.test(key)) return "details";
  return "support";
}

/**
 * The helper-facing status of a hidden account (v1-shaped Account from Stripe):
 *   verification: "none" | "verifying" ("Verifieras") | "ready" ("Klar för utbetalning")
 *                 | "needs_info" ("Behöver komplettering") | "rejected"
 *   needs: what to send again, verificationErrors: Swedish reasons from requirements.errors.
 */
export function verificationSummary(account) {
  if (!account || !account.id) return { verification: "none", needs: [], verificationErrors: [], payoutsEnabled: false };
  const req = account.requirements || {};
  const due = [...new Set([...(req.currently_due || []), ...(req.past_due || [])])];
  const errors = Array.isArray(req.errors) ? req.errors : [];
  const disabled = String(req.disabled_reason || "");
  const transfers =
    account.capabilities?.transfers === "active" ||
    account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status === "active";
  const payoutsEnabled = account.payouts_enabled === true;
  const needs = [...new Set([...due, ...errors.map((item) => item?.requirement)].filter(Boolean).map(needFor))];
  const verificationErrors = [...new Set(errors.map(errorText))];
  let verification;
  if (disabled.startsWith("rejected")) verification = "rejected";
  else if (due.length || errors.length) verification = "needs_info";
  else if (transfers && payoutsEnabled) verification = "ready";
  else verification = "verifying";
  return { verification, needs, verificationErrors, payoutsEnabled };
}
